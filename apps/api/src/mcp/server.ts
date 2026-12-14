// The Coach MCP surface, v1 (master spec §6 + card deliverables).
//
// Craft notes adopted from the Almanac audit (§6):
//   • initialize returns an instructions block (<2,000 chars, unit-tested):
//     timezone + day-start conventions, the idempotency/retry list, and the
//     refusal boundaries.
//   • get_day_status nudge codes with severities (low_intake_today,
//     stale_weight_log) for mid-week check-ins.
//   • get_next_best_action reports the next unmet setup step so the bot
//     never infers onboarding state.
//
// A fresh server is created per request (stateless streamable-http); every
// handler is a thin wrapper over the same service functions the tRPC routes
// call — one implementation, two surfaces.

import type {
  LogFoodInput,
  LogMealforgeRecipeInput,
  WeightLogInput,
} from '@healthforge/shared/schemas';
import {
  BandAttachmentSchema,
  BandOrientationSchema,
  BRIDGE_TOOL_CONTRACTS,
  CadenceSchema,
  CoachNoteSchema,
  ComparableSetsQuerySchema,
  CustomFoodInputSchema,
  DateKeySchema,
  ExerciseSelectorSchema,
  FastProtocolSchema,
  GetExerciseSchema,
  LocalIsoSchema,
  LogMealforgeRecipeSchema,
  LogWorkoutSessionSchema,
  MEAL_TYPES,
  type MealType,
  MealTypeSchema,
  MuscleFamilySchema,
  MuscleTagSchema,
  PushNutritionPlanSchema,
  PushWorkoutPlanSchema,
  SetIfThenPlanSchema,
  SetupSchema,
  TOOL_CONTRACTS,
  type ToolContractRow,
  UpdateCustomFoodSchema,
  WeekdaySchema,
} from '@healthforge/shared/schemas';
import { addDays, dailyTargetsFor, planSessionDate, todayKey } from '@healthforge/shared/utils';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import type { Db } from '../db/client';
import { appendCoachNote, setIfThenPlan } from '../features/coach/service';
import {
  deleteEntry as diaryDeleteEntry,
  getDay as diaryGetDay,
  logFood as diaryLogFood,
  logQuickAdd,
} from '../features/diary/service';
import { bandLadder } from '../features/equipment/ladder';
import { bandForceRead, listEquipment, listEquipmentForce } from '../features/equipment/service';
import { getExerciseDetail, listExercises } from '../features/exercises/service';
import type { FoodApi } from '../features/foodapi/types';
import type { BundledPacks } from '../features/foods/bundled-loader';
import { BARCODE_RE } from '../features/foods/fts';
import {
  createCustomFood,
  favorites,
  foodPortions,
  getFoodRow,
  recents,
  resolveBarcode,
  rowToCard,
  searchLive,
  searchLocal,
  selectFood,
  setFavorite,
  updateCustomFood,
} from '../features/foods/service';
import { defaultMealforgeClient, type MealforgeClient } from '../features/mealforge/client';
import {
  completeNutritionPlan,
  getActiveNutritionPlan,
  getNutritionPlans,
  planWeekAdherence,
  pushNutritionPlan,
} from '../features/plans/service';
import { importRecipe, logRecipe } from '../features/recipes/service';
import { listTimeOffWindows } from '../features/timeoff/service';
import { endFast, logWater, startFast } from '../features/trackers/service';
import { dayStatus, nextBestAction, weeklySummary } from '../features/weekly/service';
import { logWeight, weightSeries } from '../features/weight/service';
import {
  activeWorkoutView,
  assertPlanReferences,
  comparableSets,
  comparableSetsForLog,
  completeWorkoutPlan,
  findSessionLogView,
  getActiveWorkoutPlan,
  lastExercisePerformance,
  logWorkoutSession,
  pushWorkoutPlan,
  requirePlannedSession,
} from '../features/workouts/service';

function appUrl(): string {
  return process.env.APP_URL ?? 'http://localhost:3000';
}

function contractInstructions(rows: readonly ToolContractRow[]): string {
  const groups = new Map<string, string[]>();
  for (const { tool, effectClass, confirmation, retry } of rows) {
    const approval =
      confirmation === 'confirm'
        ? 'require confirm: true; '
        : confirmation === 'dry_run'
          ? 'accept dry_run: true; '
          : '';
    const effect =
      effectClass === 'read' ? 'read-only; ' : effectClass === 'destructive' ? 'destructive; ' : '';
    const guidance = `${effect}${approval}${retry}`;
    const tools = groups.get(guidance);
    if (tools) tools.push(tool);
    else groups.set(guidance, [tool]);
  }
  return [...groups].map(([guidance, tools]) => `${tools.join(', ')}: ${guidance}.`).join(' ');
}

const COACH_INSTRUCTIONS_BASE = `HealthForge coach loop.

DATES: local YYYY-MM-DD; trust today/nowLocal. Never log an unmentioned date.

${contractInstructions(TOOL_CONTRACTS)}

REFUSALS: never invent kcal or macros; search first. Writes are per-100g; labels need sourceUrl. Never edit history without confirmation. No medical advice. Photos: unreachable over MCP.

BARCODES: cache→pack→FatSecret→OFF. Pack hit: kcal-only quick entry. Miss: custom food or quick entry; never guess.

REVIEW: get_weekly_summary: adherence, trend/rate, targets, workout completion, water + fasting roll-ups. Thin data: ask.`;

const COACH_INSTRUCTIONS_BRIDGE = `${COACH_INSTRUCTIONS_BASE}

RECIPES: map in web Recipes; never guess. ${contractInstructions(BRIDGE_TOOL_CONTRACTS)}`;

export function coachInstructions(opts: { mealforge: boolean }): string {
  return opts.mealforge ? COACH_INSTRUCTIONS_BRIDGE : COACH_INSTRUCTIONS_BASE;
}

/** The base (bridge-disabled) block — the variant tests pin against. */
export const COACH_INSTRUCTIONS = coachInstructions({ mealforge: false });

type ToolResult = {
  [x: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

function ok(payload: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

function fail(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/** Run a tool body: JSON out, thrown errors as isError text results. */
async function toolCall(body: () => unknown): Promise<ToolResult> {
  try {
    return ok(await body());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(`healthforge: ${message}`);
  }
}

/** Read AUTOINCREMENT's high-water mark, including when the last row was deleted. */
function nextPlanSequence(db: Db, table: 'nutrition_plans' | 'workout_plans'): number {
  const row = db.$client
    .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM sqlite_sequence WHERE name = ?')
    .get(table) as { next: number };
  return row.next;
}

// Keep confirm optional in the schema so omission gets an effect-specific MCP
// isError from the handler. Only literal true reaches either service.
const CompletePlanShape = {
  id: z.number().int().positive().optional(),
  confirm: z
    .boolean()
    .optional()
    .describe('Must be true: completing archives the selected active plan and preserves history.'),
};

// The coach's two guarded writes share one fence: omission or false is an
// effect-specific error naming what the write would do, and nothing is written.
const ConfirmShape = {
  confirm: z.boolean().optional().describe('Must be true: the owner agreed to this write in chat.'),
};

function requireWriteConfirmation(
  confirm: boolean | undefined,
  tool: string,
  effect: string,
): void {
  if (confirm !== true) {
    throw new Error(`${tool} requires confirm: true — ${effect}`);
  }
}

function requireCompletionConfirmation(confirm: boolean | undefined, tool: string): void {
  if (confirm !== true) {
    throw new Error(
      `${tool} requires confirm: true — completing archives the active plan (history preserved)`,
    );
  }
}

const DryRun = z.boolean().optional().describe('Validate and preview the plan without writing.');

/** One decimal place: enough to judge a diary row, not enough to fake precision. */
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function roundTotals(totals: { kcal: number; proteinG: number; carbsG: number; fatG: number }): {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
} {
  return {
    kcal: round1(totals.kcal),
    proteinG: round1(totals.proteinG),
    carbsG: round1(totals.carbsG),
    fatG: round1(totals.fatG),
  };
}

/** Net carbs for one row: the app's own figure when it resolved one, else carbs − fiber. */
function entryNetCarbs(entry: {
  carbDetails: { netCarbsG: number | null };
  carbsG: number;
  fiberG: number;
}): number {
  return entry.carbDetails.netCarbsG ?? Math.max(0, entry.carbsG - entry.fiberG);
}

const MacroTargetsShape = {
  kcal: z.number().finite().positive().max(20_000),
  proteinG: z.number().finite().nonnegative().max(1_000),
  carbsG: z.number().finite().nonnegative().max(2_000),
  fatG: z.number().finite().nonnegative().max(1_000),
};

const Kgs = z.number().finite().positive().min(20).max(400);

// The workout-log payload shapes: plain Zod for the MCP JSON schema, then a
// re-parse through LogWorkoutSessionSchema (the shared load-kind fence and
// duplicate-band refusal) before the one service write path runs.
const BandStackItemShape = z.object({
  equipmentId: z.number().int().positive(),
  doubled: z.boolean().describe('false = single band, true = band doubled over'),
  orientation: BandOrientationSchema.optional(),
  attachment: BandAttachmentSchema.optional(),
  spacers: z.number().int().min(0).max(8).optional(),
});

const BandStackShape = z.object({
  stack: z.array(BandStackItemShape).min(1).max(8),
  romMm: z
    .number()
    .finite()
    .positive()
    .max(5_000)
    .optional()
    .describe('rep sweep in mm — omit to record the setup without a force estimate'),
});

const LoggedSetShape = z.object({
  setIndex: z.number().int().nonnegative().optional(),
  reps: z.number().int().min(0).max(500),
  kg: z
    .number()
    .finite()
    .min(0)
    .max(600)
    .describe('kg; a band set logs 0 (a stack plus a nonzero kg is refused)'),
  rpe: z.number().finite().min(1).max(10).optional(),
  rir: z.number().finite().min(0).max(10).optional(),
  // The shared schema's field, not a re-typed copy: zod strips an undeclared
  // key without a word, so a coach sending tempo used to get a stored set with
  // cadence null and no complaint while the same payload over tRPC stored it.
  cadence: CadenceSchema,
  equipment: BandStackShape.optional(),
});

const LoggedExerciseShape = z.object({
  exerciseIndex: z.number().int().nonnegative().optional(),
  name: z.string().trim().min(1).max(120),
  exerciseId: z.number().int().positive().optional(),
  sets: z.array(LoggedSetShape).min(1).max(30),
});

const LogWorkoutShape = {
  date: DateKeySchema,
  planId: z.number().int().positive().optional(),
  weekIndex: z.number().int().min(0).max(11).optional(),
  sessionIndex: z.number().int().min(0).max(9).optional(),
  sessionTitle: z.string().trim().min(1).max(120),
  exercises: z.array(LoggedExerciseShape).min(1).max(20),
  durationMin: z.number().finite().positive().max(600).optional(),
  notes: z.string().max(2_000).optional(),
  dry_run: z
    .boolean()
    .optional()
    .describe('Preview the exact sets and the existing log a real write would replace.'),
  confirm: z
    .boolean()
    .optional()
    .describe('Must be true to replace a log already occupying the plan slot.'),
};

const ComparableSetsShape = {
  exerciseId: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  setIndex: z.number().int().nonnegative(),
  equipment: BandStackShape.optional(),
  excludeLogId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Drop this log from the answer — pass the logId log_workout just returned.'),
};

export interface CreateMcpServerOptions {
  /**
   * The mealforge bridge client (FR-11): defaults to MEALFORGE_URL's client,
   * null when unset — and null hides the bridge tools entirely. Injectable
   * like foodApi so the test suite never touches the network.
   */
  mealforge?: MealforgeClient | null;
  /** P14: the verified on-device packs, or null when the layer is absent */
  packs?: BundledPacks | null;
}

export function createMcpServer(
  db: Db,
  foodApi: FoodApi,
  opts: CreateMcpServerOptions = {},
): McpServer {
  const mealforge = opts.mealforge !== undefined ? opts.mealforge : defaultMealforgeClient();
  const packs = opts.packs ?? null;
  const server = new McpServer(
    { name: 'healthforge', version: '0.7.0' },
    {
      instructions: coachInstructions({ mealforge: mealforge !== null }),
    },
  );

  // ---- app info (kept from P0: the model shares this URL with the user) ----
  server.registerTool(
    'get_app_info',
    {
      title: 'Get app info',
      description:
        'App name, phase, and the APP_URL to share with the user when they want to see the dashboard.',
      inputSchema: {},
    },
    // the phase label says "trackers" — no photo vocabulary anywhere near
    // the MCP surface (the P4 fence), and the instructions block's refusal
    // sentence stays the one allowed mention
    () => toolCall(() => ({ name: 'healthforge', phase: 'P6 trackers', appUrl: appUrl() })),
  );

  // ---- plan lifecycle (FR-8) ----
  server.registerTool(
    'push_nutrition_plan',
    {
      title: 'Push a weekly nutrition plan',
      description:
        'Preview weekly targets with dry_run: true. After the user confirms in chat, push daily kcal and macros, optional per-day overrides, protein floor, signed rate goal (kg/week), and a rationale stored verbatim. A real push archives the previous active plan and preserves it in history.',
      inputSchema: {
        name: z.string().trim().min(1).max(120).optional(),
        weekStart: DateKeySchema,
        targets: z.object(MacroTargetsShape),
        perDay: z.record(z.string(), z.object(MacroTargetsShape).partial()).optional(),
        proteinFloorG: z.number().finite().nonnegative().max(1_000).optional(),
        rateGoalKgPerWeek: z.number().finite().min(-2).max(2).optional(),
        rationale: z.string().trim().min(1).max(2_000),
        dry_run: DryRun,
      },
    },
    (args) =>
      toolCall(async () => {
        // re-parse through the shared schema for the perDay-in-week refinement
        const input = PushNutritionPlanSchema.parse(args);
        if (args.dry_run === true) {
          const prior = getActiveNutritionPlan(db);
          const weekDates = Array.from({ length: 7 }, (_, i) => addDays(input.weekStart, i));
          return {
            dryRun: true,
            wouldArchive:
              prior === null
                ? null
                : { planId: prior.id, name: prior.name, weekStart: prior.weekStart },
            incomingSummary: {
              name: input.name ?? null,
              weekStart: input.weekStart,
              weekDates,
              days: weekDates.map((date) => ({ date, targets: dailyTargetsFor(input, date) })),
              proteinFloorG: input.proteinFloorG ?? null,
              rateGoalKgPerWeek: input.rateGoalKgPerWeek ?? null,
              rationale: input.rationale,
            },
            nextSequence: nextPlanSequence(db, 'nutrition_plans'),
          };
        }
        const { plan, archived } = await pushNutritionPlan(db, input, 'coach');
        return {
          plan,
          archivedPlanId: archived?.id ?? null,
          note:
            archived !== null
              ? `previous plan ${archived.id} archived and preserved in history`
              : 'no prior plan — this is the first',
        };
      }),
  );

  server.registerTool(
    'get_active_nutrition_plan',
    {
      title: 'Get the active nutrition plan',
      description:
        "The one active plan (null when none) with its targets, rationale, and the plan week's per-day planned-vs-actual adherence.",
      inputSchema: {},
    },
    () =>
      toolCall(async () => {
        const plan = getActiveNutritionPlan(db);
        if (plan === null) return { plan: null, adherence: [], note: 'no active plan' };
        const windows = await listTimeOffWindows(db);
        return { plan, adherence: planWeekAdherence(db, plan, windows) };
      }),
  );

  server.registerTool(
    'get_nutrition_plans',
    {
      title: 'List nutrition plan history',
      description:
        'Plans newest first with status, week start, targets, and rationale. The web UI renders the per-day adherence overlay for history rows.',
      inputSchema: { limit: z.number().int().positive().max(50).optional() },
    },
    (args) =>
      toolCall(async () => {
        const plans = await getNutritionPlans(db, args.limit ?? 20);
        return { plans };
      }),
  );

  server.registerTool(
    'complete_nutrition_plan',
    {
      title: 'Complete a nutrition plan',
      description:
        'Archive the active nutrition plan and preserve its history. Omit id to select the active plan; requires confirm: true.',
      inputSchema: CompletePlanShape,
    },
    (args) =>
      toolCall(() => {
        requireCompletionConfirmation(args.confirm, 'complete_nutrition_plan');
        // 'mcp' keeps Coach's close-outs distinguishable from the web's
        return completeNutritionPlan(db, args.id, 'mcp');
      }),
  );

  // ---- workout plan lifecycle (FR-10) ----
  server.registerTool(
    'push_workout_plan',
    {
      title: 'Push a structured workout plan',
      description:
        'Preview a structured workout block with dry_run: true. After the user confirms in chat, push its name, week-one start date, dated exercise sessions, and rationale. Mark a session’s finisher with role: "finisher" (absent means main) so the web offers the plan-plus-finisher door. A real push archives the previous block and preserves its history. The user logs actual sets in the web app.',
      inputSchema: {
        name: z.string().trim().min(1).max(120).optional(),
        startDate: DateKeySchema,
        weeks: z
          .array(
            z.object({
              label: z.string().trim().min(1).max(80).optional(),
              sessions: z
                .array(
                  z.object({
                    title: z.string().trim().min(1).max(120),
                    dayOffset: z.number().int().min(0).max(6),
                    exercises: z
                      .array(
                        z.object({
                          name: z.string().trim().min(1).max(120),
                          exerciseId: z.number().int().positive().optional(),
                          sets: z.number().int().min(1).max(20),
                          repTarget: z.string().trim().min(1).max(40),
                          loadScheme: z.string().trim().min(1).max(200).optional(),
                          rpeTarget: z.number().finite().min(1).max(10).optional(),
                          notes: z.string().trim().max(1_000).optional(),
                          role: z.enum(['main', 'finisher']).optional(),
                          ladderStepId: z.number().int().min(1).max(127).optional(),
                        }),
                      )
                      .min(1)
                      .max(12),
                  }),
                )
                .min(1)
                .max(10),
            }),
          )
          .min(1)
          .max(12),
        rationale: z.string().trim().min(1).max(2_000),
        dry_run: DryRun,
      },
    },
    (args) =>
      toolCall(async () => {
        const input = PushWorkoutPlanSchema.parse(args);
        if (args.dry_run === true) {
          assertPlanReferences(db, input);
          const prior = getActiveWorkoutPlan(db);
          return {
            dryRun: true,
            wouldArchive:
              prior === null
                ? null
                : { planId: prior.id, name: prior.name, startDate: prior.startDate },
            incomingSummary: {
              name: input.name ?? null,
              startDate: input.startDate,
              weeks: input.weeks.length,
              weekDates: input.weeks.map((_, i) => planSessionDate(input.startDate, i, 0)),
              sessions: input.weeks.flatMap((week, weekIndex) =>
                week.sessions.map((session, sessionIndex) => ({
                  weekIndex,
                  sessionIndex,
                  date: planSessionDate(input.startDate, weekIndex, session.dayOffset),
                  title: session.title,
                  exercises: session.exercises,
                })),
              ),
              rationale: input.rationale,
            },
            nextSequence: nextPlanSequence(db, 'workout_plans'),
          };
        }
        const { plan, archived } = pushWorkoutPlan(db, input, 'coach');
        return {
          plan,
          archivedPlanId: archived?.id ?? null,
          note:
            archived !== null
              ? `previous block ${archived.id} archived and preserved in history`
              : 'no prior block — this is the first',
        };
      }),
  );

  server.registerTool(
    'get_active_workout_plan',
    {
      title: 'Get the active workout plan',
      description:
        "The one active block (null when none) with the current plan week's sessions — each with its computed date, title, planned exercises, and whether it's logged — plus this week's completion (done vs planned, date <= today). Use it to ask about today's session or to see where the block stands.",
      inputSchema: {},
    },
    () =>
      toolCall(() => {
        const view = activeWorkoutView(db);
        if (view.plan === null) {
          return {
            plan: null,
            sessions: [],
            completion: view.completion,
            note: 'no active workout plan',
          };
        }
        return {
          plan: view.plan,
          today: view.today,
          weekIndex: view.completion.weekIndex,
          completion: view.completion,
          sessions: view.sessions.map((s) => ({
            weekIndex: s.weekIndex,
            sessionIndex: s.sessionIndex,
            date: s.date,
            title: s.title,
            isToday: s.isToday,
            due: s.due,
            done: s.done,
            exercises: s.exercises.map((e) => ({
              name: e.name,
              exerciseId: e.exerciseId ?? null,
              sets: e.sets,
              repTarget: e.repTarget,
              loadScheme: e.loadScheme ?? null,
              rpeTarget: e.rpeTarget ?? null,
              notes: e.notes ?? null,
              ladderStepId: e.ladderStepId ?? null,
            })),
          })),
        };
      }),
  );

  server.registerTool(
    'get_last_exercise',
    {
      title: 'Get the last performance of an exercise',
      description:
        "The most recent logged performance of one movement: date, the recalled top set's reps, RIR/RPE when recorded, a band set's setup in words, and the weight in kg when it was a free-weight set. Pass exerciseId from the plan/library or the exercise's name. Returns null when the exercise has never been logged — never a zero.",
      inputSchema: {
        exerciseId: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Id into the exercise library.'),
        name: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe('The exercise name when no library id is known.'),
      },
    },
    (args) => toolCall(() => lastExercisePerformance(db, ExerciseSelectorSchema.parse(args))),
  );

  server.registerTool(
    'complete_workout_plan',
    {
      title: 'Complete a workout plan',
      description:
        'Archive the active workout block and preserve its history. Omit id to select the active block; requires confirm: true.',
      inputSchema: CompletePlanShape,
    },
    (args) =>
      toolCall(() => {
        requireCompletionConfirmation(args.confirm, 'complete_workout_plan');
        return completeWorkoutPlan(db, args.id);
      }),
  );

  // ---- per-set actuals + exact-setup readback (per-set capture) ----
  server.registerTool(
    'log_workout',
    {
      title: 'Log a workout session',
      description:
        "Write actual sets through the same service the web logger uses: a date, an optional plan triple (planId/weekIndex/sessionIndex), a session title, and exercises whose sets carry reps, kg (0 for band sets), optional rpe/rir, an optional cadence tempo ({downS, pauseS, upS} in seconds — each phase independently optional, an absent phase stores null), and an optional per-set band stack. With the triple it replaces that slot's log; without it the session is unplanned and appends. A preview with dry_run: true returns the sets and which existing log would be replaced, writing nothing. An occupied slot needs confirm: true; a first write does not. A stack plus a nonzero kg is refused. The write returns the stored log plus `comparable`: exact-setup history for each set it wrote, with this log already excluded — read it instead of asking for history that includes today's own set.",
      inputSchema: LogWorkoutShape,
    },
    (args) =>
      toolCall(() => {
        const input = LogWorkoutSessionSchema.parse({
          date: args.date,
          planId: args.planId ?? null,
          weekIndex: args.weekIndex ?? null,
          sessionIndex: args.sessionIndex ?? null,
          sessionTitle: args.sessionTitle,
          exercises: args.exercises,
          durationMin: args.durationMin ?? null,
          notes: args.notes ?? null,
        });
        const slot =
          input.planId != null && input.weekIndex != null && input.sessionIndex != null
            ? {
                planId: input.planId,
                weekIndex: input.weekIndex,
                sessionIndex: input.sessionIndex,
              }
            : null;
        if (slot !== null) {
          // the preview validates the slot too — no phantom previews
          requirePlannedSession(db, slot.planId, slot.weekIndex, slot.sessionIndex);
        }
        const existing =
          slot === null
            ? null
            : findSessionLogView(db, slot.planId, slot.weekIndex, slot.sessionIndex);
        const wouldWrite = {
          date: input.date,
          plan: slot,
          sessionTitle: input.sessionTitle,
          exercises: input.exercises,
        };
        if (args.dry_run === true) {
          return {
            dryRun: true,
            wouldWrite,
            wouldReplace:
              existing === null
                ? null
                : { logId: existing.id, date: existing.date, sessionTitle: existing.sessionTitle },
          };
        }
        if (existing !== null && args.confirm !== true) {
          throw new Error(
            `log_workout would replace existing log ${existing.id} (${existing.date}, "${existing.sessionTitle}") — pass confirm: true after the owner agrees, or dry_run: true to preview`,
          );
        }
        const log = logWorkoutSession(db, input);
        // the write answers its own comparison question: history for each set
        // it just stored, with its own log id excluded (today is not history)
        return {
          log,
          replacedLogId: existing?.id ?? null,
          comparable: comparableSetsForLog(db, log),
        };
      }),
  );

  server.registerTool(
    'get_comparable_sets',
    {
      title: 'Read exact-setup comparable sets',
      description:
        "Read-only history for one exercise and one literal set index: returns only sets whose full recorded setup matches (band multiset, doubled, orientation, attachment, spacers, ROM), newest first, with date, reps, RIR/RPE, log id, set index, and equipment. Pass excludeLogId with the log_workout log id you just wrote — today's own set is not history. When none match it names the differing setup field(s) of the most recent same-index attempt — never a looser setup, another index, or exercise-wide history.",
      inputSchema: ComparableSetsShape,
    },
    (args) =>
      toolCall(() =>
        comparableSets(
          db,
          ComparableSetsQuerySchema.parse({
            exerciseId: args.exerciseId ?? null,
            name: args.name ?? null,
            setIndex: args.setIndex,
            equipment: args.equipment ?? null,
            excludeLogId: args.excludeLogId ?? null,
          }),
        ),
      ),
  );

  server.registerTool(
    'get_band_ladder',
    {
      title: 'Read the band ladder',
      description:
        "The owner's usable band ladder from their equipment labels: the published rungs ordered by minimum, the rung the newest logged band set sits on, the next and previous rungs (null at either end), the spacer and rope sub-step facts, and how many rungs the owner's unowned bands exclude. Read-only; pass fromStepId to anchor a what-if rung.",
      inputSchema: {
        fromStepId: z.number().int().min(1).max(127).optional(),
      },
    },
    (args) => toolCall(() => bandLadder(db, args.fromStepId)),
  );

  server.registerTool(
    'list_exercises',
    {
      title: 'List the exercise library',
      description:
        'The seeded exercise library: each movement name with its per-movement setup (singled, doubled, or null for the two no-setup bodyweight movements), its fine muscle tags and their families, and its equipment tokens. Filter by a fine tag or family and by setup; name-ordered. This is the library — it does not log, edit or invent a movement.',
      inputSchema: {
        muscleGroup: z.union([MuscleTagSchema, MuscleFamilySchema]).optional(),
        setup: SetupSchema.optional(),
      },
    },
    (args) =>
      toolCall(() => {
        const rows = listExercises(db, {
          ...(args.muscleGroup !== undefined ? { muscleGroup: args.muscleGroup } : {}),
          ...(args.setup !== undefined ? { setup: args.setup } : {}),
        });
        return {
          count: rows.length,
          exercises: rows.map((exercise) => ({
            name: exercise.name,
            setup: exercise.setup,
            muscleGroups: exercise.muscleGroups,
            families: exercise.families,
            equipment: exercise.equipment,
          })),
        };
      }),
  );

  // ---- the band force model (v2): what the bands are actually pulling ----
  server.registerTool(
    'list_equipment',
    {
      title: 'List equipment with its band force model',
      description:
        'Every equipment row — bands first, picker order — with its published rating, the force model calibrated from that rating (stiffnessLbf C, lambdaHi, lambdaLo, the lambda_lo_basis, the method tag), its modelled band range in lbf (est. min–max), and its notes line. A band with no published rating reports null model fields and null forceRangeLbf: that is a gap, not a zero — say so rather than inventing a number. Imperial only: lbf and in·lbf, never kg or mm.',
      inputSchema: {},
    },
    () =>
      toolCall(() => {
        const rows = listEquipmentForce(db);
        return {
          count: rows.length,
          bands: rows.filter((row) => row.forceRangeLbf !== null).length,
          equipment: rows,
        };
      }),
  );

  server.registerTool(
    'band_force',
    {
      title: 'Model-derived band force at a range of motion',
      description:
        "What a band or a stack is pulling, from the neo-Hookean model calibrated to the published Harambe rating. Pass a stack (each entry one band, by equipmentId or by label, with its doubled flag), romIn (inches of band travel in one rep) and optionally reps; topLambda overrides the stretch ratio the rep tops out at (default: the band's 3× ceiling). Returns force at the bottom and top of the stroke, the stroke's mean force, and work per set in in·lbf — per band and for the stack. Every number is an ESTIMATE derived from a rating, not a measured trace: quote it as such (\"est. 36 lbf\"), and never restate it as a measured load. Refuses a stretch past 3× rest length with the band manual's own limit. Imperial only: lbf, in, in·lbf — never kg or mm.",
      inputSchema: {
        stack: z
          .array(
            z.object({
              equipmentId: z.number().int().positive().optional(),
              label: z.string().trim().min(1).max(80).optional(),
              doubled: z.boolean(),
            }),
          )
          .min(1)
          .max(8),
        romIn: z.number().finite().positive().max(120),
        reps: z.number().int().min(0).max(1_000).optional(),
        topLambda: z.number().finite().gt(1).max(10).optional(),
      },
    },
    (args) =>
      toolCall(() => {
        // a coach knows colours, not row ids: resolve a label the same way a
        // picker does, and refuse an ambiguous or unknown name by name
        const rows = listEquipment(db);
        const stack = args.stack.map((entry) => {
          if (entry.equipmentId !== undefined) {
            return { equipmentId: entry.equipmentId, doubled: entry.doubled };
          }
          const wanted = entry.label?.toLowerCase() ?? '';
          const exact = rows.filter((row) => row.label.toLowerCase() === wanted);
          const loose = exact.length
            ? exact
            : rows.filter(
                (row) =>
                  row.kind === 'band' &&
                  wanted.length > 0 &&
                  row.label.toLowerCase().startsWith(wanted),
              );
          if (loose.length !== 1) {
            throw new Error(
              loose.length === 0
                ? `no equipment matches "${entry.label}" — call list_equipment for the exact labels`
                : `"${entry.label}" matches ${loose.length} equipment rows (${loose
                    .map((row) => row.label)
                    .join(', ')}) — pass the full label or an equipmentId`,
            );
          }
          return { equipmentId: loose[0]?.id as number, doubled: entry.doubled };
        });
        return bandForceRead(db, {
          stack,
          romIn: args.romIn,
          ...(args.reps !== undefined ? { reps: args.reps } : {}),
          ...(args.topLambda !== undefined ? { topLambda: args.topLambda } : {}),
        });
      }),
  );

  // ---- the coach's guide read and its two guarded writes (card t_9692af91) ----
  server.registerTool(
    'get_exercise',
    {
      title: 'Get one exercise with its how-to and last performance',
      description:
        "One library row, in full: the movement's per-movement setup authority (singled, doubled, or null), its fine muscle tags with their families and its equipment tokens, the authored how-to (numbered steps in our own words, then 2–4 short cues), the demo link (demoUrl plus demoSource, and demoMedia telling you whether the owner's media pack holds the clip), and the last logged performance with its sets verbatim. Pass exactly one of exerciseId or name (the name is matched case-insensitively). A field the row does not carry comes back null and is named in guide.gaps — say what is missing rather than inventing instructions, a demo link or a set. lastPerformance null means the movement has never been logged.",
      inputSchema: {
        exerciseId: z.number().int().positive().optional(),
        name: z.string().trim().min(1).max(120).optional(),
      },
    },
    (args) => toolCall(() => getExerciseDetail(db, GetExerciseSchema.parse(args))),
  );

  server.registerTool(
    'set_if_then_plan',
    {
      title: 'Set the weekly if-then plan',
      description:
        'The adherence ritual: one row per training day — "if Tuesday after work → Push session". `days` writes or replaces those days (a re-set replaces the day; it never stacks a second intention on it) and `clear` removes them, in one call. Pass at least one of them. Requires confirm: true after the owner agrees. Returns the whole week Monday-first plus the rows this call replaced and cleared, which is exactly what to write back to undo it. It never touches a logged session, its sets, or the workout plan.',
      inputSchema: {
        days: z
          .array(
            z.object({
              day: WeekdaySchema,
              cue: z.string().trim().min(1).max(200),
              action: z.string().trim().min(1).max(200),
            }),
          )
          .min(1)
          .max(7)
          .optional(),
        clear: z.array(WeekdaySchema).min(1).max(7).optional(),
        confirm: ConfirmShape.confirm,
      },
    },
    (args) => {
      requireWriteConfirmation(
        args.confirm,
        'set_if_then_plan',
        'setting the weekly if-then plan replaces the named training days',
      );
      const input = SetIfThenPlanSchema.parse({ days: args.days, clear: args.clear });
      return toolCall(() => setIfThenPlan(db, input));
    },
  );

  server.registerTool(
    'coach_note',
    {
      title: 'Leave a note on a session',
      description:
        "Append a note about a logged session, one movement inside it, or a day with no session. name the session with workoutLogId — the note then borrows that log's date and title — or pass a date for a free-standing note (omit both and it lands on the server's today). Notes are append-only: this never edits a logged set, and a repeated call adds a second note rather than changing the first. Requires confirm: true after the owner agrees. It returns the stored note.",
      inputSchema: {
        date: DateKeySchema.optional(),
        workoutLogId: z.number().int().positive().optional(),
        exerciseName: z.string().trim().min(1).max(120).optional(),
        note: z.string().trim().min(1).max(2_000),
        confirm: ConfirmShape.confirm,
      },
    },
    (args) => {
      requireWriteConfirmation(
        args.confirm,
        'coach_note',
        'a note is appended beside the logged set',
      );
      const input = CoachNoteSchema.parse({
        date: args.date,
        workoutLogId: args.workoutLogId,
        exerciseName: args.exerciseName,
        note: args.note,
      });
      return toolCall(() => appendCoachNote(db, input));
    },
  );

  // ---- the review surface (FR-9) ----
  server.registerTool(
    'get_weekly_summary',
    {
      title: 'Read the weekly summary',
      description:
        "The Sunday review in one call: 7-day planned-vs-actual adherence, weight trend + kg/week rate, the expenditure estimate with confidence (logging completeness, trend span, tissue blend), suggested next-week targets with guardrail flags, and time-off days excluded from the math. 'insufficient data' means do not push a number — ask for logging instead. rateGoalKgPerWeek (signed) overrides the active plan's goal for this read.",
      inputSchema: {
        rateGoalKgPerWeek: z.number().finite().min(-2).max(2).optional(),
        windowDays: z.number().int().positive().max(60).optional(),
      },
    },
    (args) =>
      toolCall(() =>
        weeklySummary(db, {
          ...(args.rateGoalKgPerWeek !== undefined
            ? { rateGoalKgPerWeek: args.rateGoalKgPerWeek }
            : {}),
          ...(args.windowDays !== undefined ? { windowDays: args.windowDays } : {}),
        }),
      ),
  );

  // ---- mid-week nudges + onboarding (§6 craft notes) ----
  server.registerTool(
    'get_day_status',
    {
      title: 'Get a day status with nudge codes',
      description:
        "Light mid-week check-in: the day's totals vs the plan's targets plus nudge codes with severities — low_intake_today (weigh against the time of day in nowLocal), stale_weight_log, no_active_plan. Defaults to today.",
      inputSchema: { date: DateKeySchema.optional() },
    },
    (args) => toolCall(() => dayStatus(db, args.date)),
  );

  server.registerTool(
    'get_next_best_action',
    {
      title: 'Get the next best onboarding action',
      description:
        'Reports the next unmet setup step (baseline weight → first logged meals → first pushed plan → weekly review) so onboarding state is never inferred. ready=true means the Sunday loop has everything it needs.',
      inputSchema: {},
    },
    () => toolCall(() => nextBestAction(db)),
  );

  // ---- weight (FR-4 surface for chat) ----
  server.registerTool(
    'get_weight_trend',
    {
      title: 'Get the weight trend series',
      description:
        'Raw weigh-ins plus the interpolated-EWMA trend and the kg/week rate for a trailing window (default 90 days). The trend, not the scale, is the canonical weight.',
      inputSchema: { days: z.number().int().positive().max(1095).optional() },
    },
    (args) => toolCall(() => weightSeries(db, args.days ?? 90)),
  );

  server.registerTool(
    'log_weight',
    {
      title: 'Log a weigh-in',
      description:
        'Log a weigh-in in kg (storage is metric — convert lb before calling). One per day: a repeat for the same date replaces it, so retries are safe. Defaults to today; only pass a date the user actually mentioned.',
      inputSchema: {
        kg: Kgs,
        date: DateKeySchema.optional(),
        notes: z.string().max(500).optional(),
      },
    },
    (args) =>
      toolCall(() => {
        const input: WeightLogInput = {
          date: args.date ?? todayKey(),
          kg: Kgs.parse(args.kg),
          notes: args.notes ?? null,
        };
        return logWeight(db, input);
      }),
  );

  // ---- foods (FR-2 surface for chat) ----
  server.registerTool(
    'search_foods',
    {
      title: 'Search foods',
      description:
        "Cache-first food search — the single nutrition surface: local FTS results (instant, loggable by foodId) plus rows from the bundled on-device USDA catalog (`bundled`, offline, zero network; select by sourceRef to cache) plus optional live FatSecret/USDA/Open-Food-Facts results (live: true by default; set false for an offline-safe read). FatSecret is the first source of truth; USDA and OFF are backups. Local rows carry per-100g values; live and bundled rows carry source + sourceRef for log_food's select-then-log. Never invent a food that isn't here.",
      inputSchema: {
        query: z.string().trim().min(1).max(200),
        live: z.boolean().optional(),
      },
    },
    (args) =>
      toolCall(async () => {
        const local = await searchLocal(db, args.query, 20, packs);
        const live = args.live !== false ? await searchLive(db, foodApi, args.query, packs) : null;
        // P14: a code the GTIN pack answers is a product lookup, not a text
        // search — no search procedure returns pack rows (the pack is reachable
        // only through the barcode chain), so point at lookup_barcode instead
        // of spending live calls on a code the pack already holds.
        const barcodeHint =
          BARCODE_RE.test(args.query) && packs?.gtins?.lookup(args.query) != null
            ? {
                barcode: args.query,
                note: 'the offline USDA GTIN pack answers this code (kcal-only) — call lookup_barcode for it; continue with skipPack: true for full macros',
              }
            : null;
        return {
          query: args.query,
          today: todayKey(),
          local: local.results,
          // P14: verified on-device rows, offline and zero-network; a live row
          // with the same source+sourceRef collapses into these (marked bundled)
          bundled: local.bundled,
          ...(barcodeHint !== null ? { barcodeHint } : {}),
          ...(live !== null ? { live } : { note: 'live search skipped (live: false)' }),
        };
      }),
  );

  server.registerTool(
    'get_food',
    {
      title: 'Get one food',
      description:
        'Full detail for a cached food by id: per-100g values, named portions, micronutrients.',
      inputSchema: { id: z.number().int().positive() },
    },
    (args) =>
      toolCall(() => {
        const row = getFoodRow(db, args.id);
        return { ...rowToCard(row), micros: row.micros };
      }),
  );

  server.registerTool(
    'lookup_barcode',
    {
      title: 'Look up a product by barcode',
      description:
        'Resolve ONE product from a barcode (8–14 digits; UPC-A and EAN-13 both work). Chain: local cache (zero network) → bundled USDA GTIN pack (offline) → FatSecret GTIN-13 (UPC-A padded) → Open Food Facts only when FatSecret has no answer. FatSecret is the first source of truth; the others are backups. A pack answer (via: "pack") is kcal-only — name, brand, kcal per serving, serving description; packOnly: true means no macro vector exists, so use a quick entry and offer to continue the live chain for full macros (call again with skipPack: true). Any other hit returns the same food shape get_food does — id, per-100g values, named portions, source, sourceRef, provenance, micros — plus which hop answered (via) and any source that could not answer. found: false is an answer, not an error: no source knows that product, so offer a custom food (web: Add food → custom food) or a quick entry instead of guessing. For name searches use search_foods.',
      inputSchema: {
        barcode: z.string().trim().min(8).max(14).regex(/^\d+$/, 'barcode is 8–14 digits'),
        /** continue past the kcal-only pack rung to the live sources */
        skipPack: z.boolean().optional(),
      },
    },
    (args) =>
      toolCall(async () => {
        const resolved = await resolveBarcode(db, foodApi, args.barcode, {
          packs,
          ...(args.skipPack ? { skipPack: true } : {}),
        });
        if (resolved.via === 'pack') {
          return {
            found: true,
            barcode: resolved.barcode,
            gtin13: resolved.gtin13,
            via: 'pack',
            packOnly: true,
            pack: resolved.pack,
            note: resolved.note,
          };
        }
        if (!resolved.found || resolved.food === null) {
          return {
            found: false,
            barcode: resolved.barcode,
            gtin13: resolved.gtin13,
            attempts: resolved.attempts,
            note: resolved.note,
          };
        }
        // exactly get_food's payload under `food`, so the two tools are
        // interchangeable for anything that logs by id
        const row = getFoodRow(db, resolved.food.id);
        return {
          found: true,
          barcode: resolved.barcode,
          gtin13: resolved.gtin13,
          via: resolved.via,
          packOnly: false,
          attempts: resolved.attempts,
          food: { ...rowToCard(row), micros: row.micros },
        };
      }),
  );

  server.registerTool(
    'create_custom_food',
    {
      title: 'Create a custom food (alias of create_food)',
      description:
        'Alias of create_food; prefer create_food. Records a food the owner is reading off a label: per-100g values they supply, never invented. micros are optional and stored verbatim — units included. NOT retry-safe without a clientRef: a repeat creates a second custom food.',
      inputSchema: CustomFoodInputSchema,
    },
    (args) => toolCall(() => createCustomFood(db, args)),
  );

  server.registerTool(
    'create_food',
    {
      title: 'Create a food in the library',
      description:
        "Create a library food from a label or a vendor's nutrition page. per100g is the storage basis — every core value is per 100 g, not per serving. portions are {name, grams}; micros are canonical keys carrying {name, unit, value}, stored verbatim with their units, and an omitted vector stores empty. provenance 'label' is a vendor-published panel and requires sourceUrl (http/https). With a clientRef (a vendor slug such as 'mobettahs:pulehu-chicken-4oz') a retry updates the same row and returns the same foodId; the retry's payload replaces the whole row, so send the full food rather than a patch (use update_food to change one field). Without a clientRef, a repeat creates a second food. Returns the stored card plus created: true on insert, false when a clientRef updated an existing row.",
      inputSchema: CustomFoodInputSchema,
    },
    (args) => toolCall(() => createCustomFood(db, args)),
  );

  server.registerTool(
    'update_food',
    {
      title: 'Update a custom food',
      description:
        'Update a custom (user-source) food by id. Omitted optional fields (portions, provenance, sourceUrl, micros) keep their stored values; a payload may repeat clientRef but never change it — clientRef is immutable. A label-tier row still needs a sourceUrl after the merge. Returns the updated card.',
      inputSchema: UpdateCustomFoodSchema,
    },
    (args) => toolCall(() => updateCustomFood(db, args)),
  );

  server.registerTool(
    'list_foods',
    {
      title: 'List the food library',
      description:
        "List the food library without a live search. view: 'recent' (newest use first, default limit 12), 'favorite' (default 24), or 'query' (text search over the local cache; requires query, default limit 20). Returns {view, today, foods} — the same cards the web library shows.",
      inputSchema: {
        view: z.enum(['recent', 'favorite', 'query']),
        query: z.string().trim().min(1).max(200).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    (args) =>
      toolCall(async () => {
        if (args.view === 'query') {
          if (args.query === undefined) {
            throw new Error("list_foods view 'query' requires a query");
          }
          const found = await searchLocal(db, args.query, args.limit ?? 20, packs);
          return { view: args.view, today: todayKey(), foods: found.results };
        }
        const limit = args.limit ?? (args.view === 'recent' ? 12 : 24);
        const foods =
          args.view === 'recent' ? await recents(db, limit) : await favorites(db, limit);
        return { view: args.view, today: todayKey(), foods };
      }),
  );

  server.registerTool(
    'set_food_favorite',
    {
      title: 'Star or unstar a food',
      description:
        'Set a food favorite flag. Retry-safe: repeating the same id and favorite leaves the same state, and nutrition is untouched. Returns the updated card.',
      inputSchema: {
        id: z.number().int().positive(),
        favorite: z.boolean(),
      },
    },
    (args) => toolCall(() => setFavorite(db, args.id, args.favorite)),
  );

  server.registerTool(
    'get_food_portions',
    {
      title: 'Get a food’s named portions',
      description:
        'Grams per named portion. Exactly one of: foodId (the stored portions of a cached or custom food; cached: true, no network), or source + sourceRef (cache-first, one detail call when uncached — the same path foods.portions takes). An empty portions list is honest: the source offers none, so take grams rather than guessing a size.',
      inputSchema: {
        foodId: z.number().int().positive().optional(),
        source: z.enum(['usda', 'off', 'fatsecret']).optional(),
        sourceRef: z.string().trim().min(1).max(64).optional(),
      },
    },
    (args) =>
      toolCall(async () => {
        const hasId = args.foodId !== undefined;
        const hasLive = args.source !== undefined && args.sourceRef !== undefined;
        if (Number(hasId) + Number(hasLive) !== 1) {
          throw new Error('get_food_portions needs exactly one of foodId or source+sourceRef');
        }
        if (hasId) {
          const row = getFoodRow(db, args.foodId ?? 0);
          return {
            foodId: row.id,
            source: row.source,
            sourceRef: row.source_ref,
            portions: row.portions,
            cached: true,
          };
        }
        return foodPortions(
          db,
          foodApi,
          { source: args.source as 'usda' | 'off' | 'fatsecret', sourceRef: args.sourceRef ?? '' },
          packs,
        );
      }),
  );

  server.registerTool(
    'log_food',
    {
      title: 'Log a food to the diary',
      description:
        'Log what the user actually ate to a meal occasion (breakfast/lunch/dinner/snack), in grams by default. Three ways, exactly one: (1) foodId from search/get_food + grams or portionName; (2) source+sourceRef from a live search result — the food is fetched and cached first, then logged; (3) quick: name + kcal (+ optional macros) for a restaurant meal the user knows the numbers for. Quantity is required — never guess grams. NOT retry-safe: a repeated call double-logs.',
      inputSchema: {
        date: DateKeySchema.optional(),
        mealType: MealTypeSchema,
        foodId: z.number().int().positive().optional(),
        source: z.enum(['usda', 'off', 'fatsecret']).optional(),
        sourceRef: z.string().trim().min(1).max(64).optional(),
        grams: z.number().finite().positive().max(100_000).optional(),
        portionName: z.string().trim().min(1).max(64).optional(),
        name: z.string().trim().min(1).max(120).optional(),
        kcal: z.number().finite().nonnegative().max(20_000).optional(),
        proteinG: z.number().finite().nonnegative().max(1_000).optional(),
        carbsG: z.number().finite().nonnegative().max(2_000).optional(),
        fatG: z.number().finite().nonnegative().max(1_000).optional(),
        fiberG: z.number().finite().nonnegative().max(2_000).optional(),
        sugarG: z.number().finite().nonnegative().max(2_000).optional(),
        sodiumMg: z.number().finite().nonnegative().max(100_000).optional(),
      },
    },
    (args) =>
      toolCall(async () => {
        const date = args.date ?? todayKey();
        const mealType = args.mealType;
        const hasCached = args.foodId !== undefined;
        const hasLive = args.source !== undefined && args.sourceRef !== undefined;
        const hasQuick = args.kcal !== undefined;

        if (Number(hasCached) + Number(hasLive) + Number(hasQuick) !== 1) {
          throw new Error(
            'log_food needs exactly one of: foodId, source+sourceRef, or a quick kcal entry',
          );
        }
        if (args.grams === undefined && args.portionName === undefined && !hasQuick) {
          throw new Error(
            'log_food needs an explicit quantity — grams or portionName (never guess)',
          );
        }
        if (args.grams !== undefined && args.portionName !== undefined) {
          throw new Error('pass either grams or portionName, not both');
        }

        if (hasQuick) {
          return logQuickAdd(db, {
            date,
            mealType,
            name: args.name ?? 'Quick add',
            kcal: args.kcal ?? 0,
            proteinG: args.proteinG,
            carbsG: args.carbsG,
            fatG: args.fatG,
            fiberG: args.fiberG,
            sugarG: args.sugarG ?? 0,
            sodiumMg: args.sodiumMg,
          });
        }

        // resolve the cached food — selecting a live result caches it first
        // (cache-on-selection, FR-2), then log against it
        let foodId: number;
        if (args.foodId !== undefined) {
          foodId = args.foodId;
        } else {
          const selected = await selectFood(
            db,
            foodApi,
            {
              source: args.source as 'usda' | 'off' | 'fatsecret',
              sourceRef: args.sourceRef ?? '',
            },
            packs,
          );
          foodId = selected.id;
        }

        const quantity: LogFoodInput['quantity'] =
          args.grams !== undefined
            ? { kind: 'grams', grams: args.grams }
            : { kind: 'portion', portionName: args.portionName ?? '' };
        return diaryLogFood(db, { date, mealType, foodId, quantity });
      }),
  );

  // ---- diary read + repair: see a day as rows, delete the wrong ones ----
  // The surface had no way to read entries or undo a log; the tRPC routes did.
  // Coach repairs its own record with these two instead of asking Gav to delete
  // rows in the web UI by hand.
  server.registerTool(
    'get_diary_day',
    {
      title: 'Read a diary day by entry',
      description:
        'Every logged entry for one local date with its id, meal, name, portion, kcal/macros, net carbs and provenance, plus the day totals. Read this before deleting anything — the ids it returns are the ones actually in the diary, and get_day_status carries totals only.',
      inputSchema: { date: DateKeySchema },
    },
    (args) =>
      toolCall(async () => {
        const day = await diaryGetDay(db, args.date);
        const entries = MEAL_TYPES.flatMap((meal) =>
          day.meals[meal].map((entry) => ({
            id: entry.id,
            mealType: meal,
            name: entry.name,
            brand: entry.brand,
            provenance: entry.provenance,
            quantityKind: entry.quantityKind,
            grams: entry.grams,
            portionName: entry.portionName,
            kcal: round1(entry.kcal),
            proteinG: round1(entry.proteinG),
            carbsG: round1(entry.carbsG),
            fatG: round1(entry.fatG),
            fiberG: round1(entry.fiberG),
            netCarbsG: round1(entryNetCarbs(entry)),
            sodiumMg: round1(entry.sodiumMg),
          })),
        );
        return {
          date: day.date,
          entryCount: day.entryCount,
          goalSource: day.goalSource,
          planName: day.planName,
          totals: roundTotals(day.totals),
          netCarbsG: round1(day.carbDetails.netCarbsG ?? 0),
          entries,
        };
      }),
  );

  server.registerTool(
    'delete_diary_entry',
    {
      title: 'Delete diary entries',
      description:
        'Delete one or more diary entries by id, by passing the date they live on. Requires confirm: true after the user has seen the rows. Every id is checked against that date first, so a mistake deletes nothing. Each deleted row leaves a Lightfare tombstone, so a synced phone drops its copy on its next pull. Returns the removed rows and the day totals after.',
      inputSchema: {
        date: DateKeySchema,
        ids: z
          .array(z.number().int().positive())
          .min(1)
          .max(100)
          .describe('Entry ids exactly as get_diary_day returns them.'),
        confirm: z.boolean().optional(),
      },
    },
    (args) =>
      toolCall(async () => {
        if (args.confirm !== true) {
          throw new Error(
            'delete_diary_entry requires confirm: true — it deletes diary rows for good (the phone drops its copy too)',
          );
        }
        const before = await diaryGetDay(db, args.date);
        const known = new Map(
          MEAL_TYPES.flatMap((meal) =>
            before.meals[meal].map((entry) => [entry.id, { meal, entry }] as const),
          ),
        );
        const missing = args.ids.filter((id) => !known.has(id));
        if (missing.length > 0) {
          throw new Error(
            `nothing deleted — ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not on ${args.date}`,
          );
        }
        const deleted: Array<{
          id: number;
          mealType: MealType;
          name: string;
          grams: number | null;
          kcal: number;
          netCarbsG: number;
        }> = [];
        for (const id of args.ids) {
          const row = known.get(id);
          if (row === undefined) continue; // unreachable: checked above
          deleted.push({
            id,
            mealType: row.meal,
            name: row.entry.name,
            grams: row.entry.grams,
            kcal: round1(row.entry.kcal),
            netCarbsG: round1(entryNetCarbs(row.entry)),
          });
        }
        for (const id of args.ids) await diaryDeleteEntry(db, id);
        const after = await diaryGetDay(db, args.date);
        return {
          deleted,
          deletedCount: deleted.length,
          day: {
            date: after.date,
            entryCount: after.entryCount,
            totals: roundTotals(after.totals),
            netCarbsG: round1(after.carbDetails.netCarbsG ?? 0),
          },
          note: 'each deleted row left a tombstone, so a synced phone drops its copy on the next pull',
        };
      }),
  );

  // ---- the small trackers (FR-6/FR-7, §6) — the same services tRPC calls ----
  server.registerTool(
    'log_water',
    {
      title: 'Log water',
      description:
        "Log the water the user just drank, in ml (defaults to today; pass a date only when the user named one). NOT retry-safe: a repeat adds another glass — confirm the amount before repeating. The daily goal comes from settings; get_day_status carries today's total against it.",
      inputSchema: {
        ml: z.number().finite().positive().max(10_000),
        date: DateKeySchema.optional(),
      },
    },
    (args) => toolCall(() => logWater(db, args)),
  );

  server.registerTool(
    'log_fast',
    {
      title: 'Start or end a fast',
      description:
        "action 'start' opens a fast — protocol optional (16-8, 18-6, 20-4, circadian, 36h, or custom; 'custom' when the user didn't name one), startedAt optional (naked local time = server-local; Z/±HH:MM honored). Idempotent per open fast: a repeat returns the running fast unchanged. action 'end' closes the open fast (endedAt optional); with none open it errors instead of inventing one.",
      inputSchema: {
        action: z.enum(['start', 'end']),
        protocol: FastProtocolSchema.optional(),
        startedAt: LocalIsoSchema.optional(),
        endedAt: LocalIsoSchema.optional(),
        notes: z.string().max(500).optional(),
      },
    },
    (args) =>
      toolCall(() => {
        if (args.action === 'start') {
          return startFast(db, {
            ...(args.protocol !== undefined ? { protocol: args.protocol } : {}),
            ...(args.notes !== undefined ? { notes: args.notes } : {}),
            ...(args.startedAt !== undefined ? { startedAt: args.startedAt } : {}),
          });
        }
        return endFast(db, {
          ...(args.endedAt !== undefined ? { endedAt: args.endedAt } : {}),
          ...(args.notes !== undefined ? { notes: args.notes } : {}),
        });
      }),
  );

  // ---- the mealforge bridge (FR-11) — registered only when MEALFORGE_URL
  // is configured; unset, the entire bridge is hidden and the surface stays
  // exactly the 27-tool base. Neither tool can touch photos, plans, or the
  // engine — mapping is a human-in-the-loop web job by design (§8).
  if (mealforge !== null) {
    server.registerTool(
      'import_mealforge_recipe',
      {
        title: 'Import a mealforge recipe',
        description:
          "Mirror a chef recipe from mealforge (read-only) so it becomes trackable: it lands needs-mapping with every ingredient line, and the owner maps the lines to foods + grams once in the web app's Recipes section. Retry-safe: a repeat re-syncs the same mirror in place — his mapping and every logged entry stay untouched; a changed ingredient line alone returns to needs-mapping. Returns the mirror, the lines, and the match state.",
        inputSchema: {
          mealforgeRecipeId: z.number().int().positive(),
        },
      },
      (args) =>
        toolCall(async () => {
          const result = await importRecipe(db, mealforge, {
            mealforgeRecipeId: args.mealforgeRecipeId,
          });
          return {
            recipe: result.recipe,
            resynced: result.resynced,
            ingredients: result.rows.map((r) => ({
              line: r.ingredientText,
              mappedFood: r.mappedFood?.name ?? null,
              grams: r.grams,
            })),
            note:
              result.recipe.matchState === 'mapped'
                ? "already mapped — this re-sync preserved the owner's mapping (any changed ingredient line is needs-mapping again)"
                : 'needs-mapping — the owner maps its ingredients in the web Recipes section once; logging stays closed until then',
          };
        }),
    );

    server.registerTool(
      'log_mealforge_recipe',
      {
        title: 'Log a mapped recipe by grams or portions',
        description:
          'Log what the user actually ate from a mealforge recipe: grams off the kitchen scale or portions, to a meal occasion. recipeId is the mealforge recipe id (the same id import_mealforge_recipe takes). The recipe must be mapped first — an unmapped recipe refuses with a pointer to the web mapping screen. NOT retry-safe: a repeated call double-logs.',
        inputSchema: {
          date: DateKeySchema.optional(),
          mealType: MealTypeSchema,
          recipeId: z.number().int().positive(),
          grams: z.number().finite().positive().max(100_000).optional(),
          portions: z.number().finite().positive().max(100).optional(),
        },
      },
      (args) =>
        toolCall(async () => {
          // re-parse through the shared schema for the grams/portions xor
          const input = LogMealforgeRecipeSchema.parse(args) as LogMealforgeRecipeInput;
          return logRecipe(db, input);
        }),
    );
  }

  return server;
}

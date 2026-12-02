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
  BRIDGE_TOOL_CONTRACTS,
  DateKeySchema,
  FastProtocolSchema,
  LocalIsoSchema,
  LogMealforgeRecipeSchema,
  type MacroTargets,
  MealTypeSchema,
  type NutritionPlanView,
  type PushNutritionPlanInput,
  PushNutritionPlanSchema,
  type PushWorkoutPlanInput,
  PushWorkoutPlanSchema,
  TOOL_CONTRACTS,
  type ToolContractRow,
  type WorkoutPlanView,
} from '@healthforge/shared/schemas';
import { addDays, dailyTargetsFor, todayKey } from '@healthforge/shared/utils';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import type { Db } from '../db/client';
import { logFood as diaryLogFood, logQuickAdd } from '../features/diary/service';
import type { FoodApi } from '../features/foodapi/types';
import type { BundledPacks } from '../features/foods/bundled-loader';
import { BARCODE_RE } from '../features/foods/fts';
import {
  getFoodRow,
  resolveBarcode,
  rowToCard,
  searchLive,
  searchLocal,
  selectFood,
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
  assertExerciseIds,
  completeWorkoutPlan,
  getActiveWorkoutPlan,
  pushWorkoutPlan,
} from '../features/workouts/service';

function appUrl(): string {
  return process.env.APP_URL ?? 'http://localhost:3000';
}

// P15: the instructions block is a projection of the shared contract table
// (@healthforge/shared/schemas TOOL_CONTRACTS) — the block, the contract doc
// and the tests render from the same rows and cannot drift apart. The fixed
// sections carry the date convention and the refusal boundaries; the
// IDEMPOTENCY/CONFIRM paragraph is generated from the table.
const INSTRUCTIONS_HEAD = `HealthForge coach loop — the app records; you decide.

DATES: everything runs on the user's local calendar day ("YYYY-MM-DD"). Every status/summary response carries today/nowLocal — trust them, never compute dates from your clock. Never log a date the user did not mention.`;

const INSTRUCTIONS_TAIL = `

REFUSALS: never invent kcal or macros — search_foods first; if you can't find it, ask. Never edit history without explicit confirmation. Never log an unmentioned date. No medical advice — refer medical questions to a professional. Progress photos are unreachable over MCP.

BARCODES: a code → lookup_barcode (cache → pack → FatSecret → OFF): one product. A pack answer is kcal-only — offer quick entry; skipPack: true continues for macros. A miss: offer a custom food or quick entry, never a guessed label.

REVIEW: get_weekly_summary returns adherence, weight trend + rate, expenditure estimate, suggested targets with flags, workout completion, water + fasting roll-ups. Insufficient data: don't push a number — ask for logging. Engine numbers are suggestions.`;

/**
 * The bridge variant (MEALFORGE_URL set) renders its RECIPES paragraph from
 * the bridge tools' contract rows; unset, the bridge is hidden entirely and
 * the block stays the base text (FR-11).
 */
function bridgeParagraph(rows: readonly ToolContractRow[]): string {
  const retryLine = rows.map((r) => `${r.tool}: ${r.retry}`).join('; ');
  return `\n\nRECIPES: map ingredient lines in the web Recipes section — never guessed. ${retryLine}.`;
}

/**
 * The idempotency/confirmation paragraph, generated from the contract table.
 * Destructive first (the confirm discipline), then the write tools' retry
 * behavior — the order the coach needs when deciding.
 */
function contractParagraph(rows: readonly ToolContractRow[]): string {
  const lines: string[] = [];
  const destructive = rows.filter((r) => r.effectClass === 'destructive');
  if (destructive.length > 0) {
    lines.push(
      `CONFIRM: ${destructive.map((r) => r.tool).join(' and ')} require confirm: true — a bare call refuses (it archives the active plan; history preserved).`,
    );
  }
  const dryRun = rows.filter((r) => r.confirmation === 'dry_run');
  if (dryRun.length > 0) {
    lines.push(
      `DRY RUN: ${dryRun.map((r) => r.tool).join(' and ')} accept dry_run: true — validate the payload and preview without writing; push only on explicit confirmation.`,
    );
  }
  for (const r of rows.filter((r) => r.effectClass === 'write' && r.confirmation === 'none')) {
    lines.push(`${r.tool}: ${r.retry}.`);
  }
  lines.push('get_* tools are read-only.');
  return lines.join(' ');
}

export function coachInstructions(opts: { mealforge: boolean }): string {
  const base = `${INSTRUCTIONS_HEAD}\n\n${contractParagraph(TOOL_CONTRACTS)}${INSTRUCTIONS_TAIL}`;
  return opts.mealforge ? `${base}${bridgeParagraph(BRIDGE_TOOL_CONTRACTS)}` : base;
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

/**
 * P15 dry_run (D-v2-5): what a real push would do, computed without writing —
 * the plan that would be archived (identity or "none active"), and the row
 * the push would insert (computed week dates + resolved per-day targets, and
 * the id the new row will get). `nextSequence` is max(id)+1: SQLite reuses a
 * deleted top id, but plans are never deleted, so this is the coming row.
 */
function nutritionDryRun(
  db: Db,
  prior: NutritionPlanView | null,
  input: PushNutritionPlanInput,
): {
  dryRun: true;
  wouldArchive: { planId: number; name: string | null; weekStart: string } | null;
  incomingSummary: {
    weekStart: string;
    weekDates: string[];
    days: Array<{ date: string; targets: MacroTargets | null }>;
    proteinFloorG: number | null;
    rateGoalKgPerWeek: number | null;
  };
  nextSequence: number;
} {
  // sqlite_sequence is AUTOINCREMENT's monotonic high-water mark — unlike
  // MAX(id) it survives deleted top rows, so the prediction holds across any
  // future delete path. The MAX() aggregate always returns one row (no
  // sqlite_sequence row yet on a fresh DB → next = 1).
  const nextIdRow = db.$client
    .prepare(
      "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM sqlite_sequence WHERE name = 'nutrition_plans'",
    )
    .get() as { next: number };
  return {
    dryRun: true,
    wouldArchive:
      prior === null ? null : { planId: prior.id, name: prior.name, weekStart: prior.weekStart },
    incomingSummary: {
      weekStart: input.weekStart,
      weekDates: Array.from({ length: 7 }, (_, i) => addDays(input.weekStart, i)),
      days: Array.from({ length: 7 }, (_, i) => {
        const date = addDays(input.weekStart, i);
        return { date, targets: dailyTargetsFor(input, date) };
      }),
      proteinFloorG: input.proteinFloorG ?? null,
      rateGoalKgPerWeek: input.rateGoalKgPerWeek ?? null,
    },
    nextSequence: nextIdRow.next,
  };
}

/** The workout twin: the block that would be archived + the incoming session grid, dated. */
function workoutDryRun(
  db: Db,
  prior: WorkoutPlanView | null,
  input: PushWorkoutPlanInput,
): {
  dryRun: true;
  wouldArchive: { planId: number; name: string | null; startDate: string } | null;
  incomingSummary: {
    startDate: string;
    weeks: number;
    sessions: Array<{ weekIndex: number; sessionIndex: number; date: string; title: string }>;
  };
  nextSequence: number;
} {
  assertExerciseIds(db, input);
  // sqlite_sequence: AUTOINCREMENT's monotonic high-water mark, see nutritionDryRun
  const nextIdRow = db.$client
    .prepare(
      "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM sqlite_sequence WHERE name = 'workout_plans'",
    )
    .get() as { next: number };
  const sessions: Array<{ weekIndex: number; sessionIndex: number; date: string; title: string }> =
    [];
  for (const [weekIndex, week] of input.weeks.entries()) {
    for (const [sessionIndex, session] of week.sessions.entries()) {
      sessions.push({
        weekIndex,
        sessionIndex,
        date: addDays(input.startDate, weekIndex * 7 + session.dayOffset),
        title: session.title,
      });
    }
  }
  return {
    dryRun: true,
    wouldArchive:
      prior === null ? null : { planId: prior.id, name: prior.name, startDate: prior.startDate },
    incomingSummary: {
      startDate: input.startDate,
      weeks: input.weeks.length,
      sessions,
    },
    nextSequence: nextIdRow.next,
  };
}

const MacroTargetsShape = {
  kcal: z.number().finite().positive().max(20_000),
  proteinG: z.number().finite().nonnegative().max(1_000),
  carbsG: z.number().finite().nonnegative().max(2_000),
  fatG: z.number().finite().nonnegative().max(1_000),
};

const Kgs = z.number().finite().positive().min(20).max(400);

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
    { name: 'healthforge', version: '0.6.0' },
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
        'Push the week the user just confirmed: daily kcal + protein/carb/fat targets, a plain-language rationale (stored verbatim), optional per-day overrides (date → partial targets inside the plan week), a protein floor, and the signed rate goal (kg/week) the engine should suggest around. The previously active plan is archived and preserved in history. Two-step rule: only call this after the user confirms the targets in chat; dry_run: true previews what would be archived and the incoming week without writing.',
      inputSchema: {
        name: z.string().trim().min(1).max(120).optional(),
        weekStart: DateKeySchema,
        targets: z.object(MacroTargetsShape),
        perDay: z.record(z.string(), z.object(MacroTargetsShape).partial()).optional(),
        proteinFloorG: z.number().finite().nonnegative().max(1_000).optional(),
        rateGoalKgPerWeek: z.number().finite().min(-2).max(2).optional(),
        rationale: z.string().trim().min(1).max(2_000),
        /** P15: validate + preview the archive diff without writing */
        dry_run: z.boolean().optional(),
      },
    },
    (args) =>
      toolCall(async () => {
        // re-parse through the shared schema for the perDay-in-week refinement —
        // the same parse dry and wet, so an invalid payload fails identically
        const input = PushNutritionPlanSchema.parse(args) as PushNutritionPlanInput;
        const prior = getActiveNutritionPlan(db);
        if (args.dry_run === true) {
          return nutritionDryRun(db, prior, input);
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
        'Close out a plan week (omitted id = the active plan). Completing archives the active plan — history is preserved, but no plan stays active — so it demands confirm: true; a bare call refuses. Push the next week when the user is ready.',
      inputSchema: {
        id: z.number().int().positive().optional(),
        /** P15: the destructive-confirmation parameter (D-v2-5) — refusing in-handler
         * keeps the refusal an isError result the model can self-correct from */
        confirm: z
          .boolean()
          .optional()
          .describe('must be true: completing archives the active plan'),
      },
    },
    (args) =>
      toolCall(() => {
        if (args.confirm !== true) {
          throw new Error(
            'complete_nutrition_plan requires confirm: true — completing archives the active plan (history preserved), leaving no active plan',
          );
        }
        return completeNutritionPlan(db, typeof args.id === 'number' ? args.id : undefined);
      }),
  );

  // ---- workout plan lifecycle (FR-10) ----
  server.registerTool(
    'push_workout_plan',
    {
      title: 'Push a structured workout plan',
      description:
        'Push the block the user confirmed: name, the date week 1 starts, weeks of sessions — each session a title, a day offset (0–6) inside its week, and exercises with set count, rep targets, a load scheme or RPE target, and progression notes in your own words (stored verbatim), plus a one-paragraph rationale. The previously active plan is archived and preserved in history. Two-step rule: only call this after the user confirms the block in chat. The user logs the actual sets in the web app.',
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
        /** P15: validate + preview the archive diff without writing */
        dry_run: z.boolean().optional(),
      },
    },
    (args) =>
      toolCall(async () => {
        const input = PushWorkoutPlanSchema.parse(args) as PushWorkoutPlanInput;
        const prior = getActiveWorkoutPlan(db);
        if (args.dry_run === true) {
          return workoutDryRun(db, prior, input);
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
            })),
          })),
        };
      }),
  );

  server.registerTool(
    'complete_workout_plan',
    {
      title: 'Complete a workout plan',
      description:
        'Archive a block (omitted id = the active plan). Completing archives the active block — history is preserved, but no block stays active — so it demands confirm: true; a bare call refuses. Push the next one when the user is ready.',
      inputSchema: {
        id: z.number().int().positive().optional(),
        /** P15: the destructive-confirmation parameter (D-v2-5) — refusing in-handler
         * keeps the refusal an isError result the model can self-correct from */
        confirm: z
          .boolean()
          .optional()
          .describe('must be true: completing archives the active block'),
      },
    },
    (args) =>
      toolCall(() => {
        if (args.confirm !== true) {
          throw new Error(
            'complete_workout_plan requires confirm: true — completing archives the active workout block (history preserved), leaving no active block',
          );
        }
        return completeWorkoutPlan(db, typeof args.id === 'number' ? args.id : undefined);
      }),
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
            proteinG: args.proteinG ?? 0,
            carbsG: args.carbsG ?? 0,
            fatG: args.fatG ?? 0,
            fiberG: args.fiberG ?? 0,
            sugarG: args.sugarG ?? 0,
            sodiumMg: args.sodiumMg ?? 0,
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
  // exactly the 18-tool base. Neither tool can touch photos, plans, or the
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

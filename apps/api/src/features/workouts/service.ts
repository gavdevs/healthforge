// Workout plan lifecycle (FR-10): one active block, its push/complete writes, the
// week's completion and the summary block the check-in and Coach read.
//
// W12 retired the JSON archive's surface. `workouts.log`, `logs`, `stats`,
// `comparable`, `lastExercise` and `exerciseHistory` are gone, and with them every
// read of `workout_logs` from this module: the session tree (0017/0018) is the only
// source for sets, receipts, recalls and trends — see `sessions.ts`,
// `session-reads.ts`, `comparables.ts` and `bulk-log.ts`.
//
// What is left of `workout_logs` is the archive, and it is read-only: the boot
// backfill (`db/migrate-workout-logs.ts`) reads it once, and `archivedDoneKeys`
// below reads its slot columns so a slot logged before the rebuild keeps reading
// done. Nothing here writes it.

import type {
  ActiveWorkoutView,
  PlannedSession,
  PushWorkoutPlanInput,
  WorkoutCompletionView,
  WorkoutPlanView,
  WorkoutPushSource,
  WorkoutsSummaryBlock,
} from '@healthforge/shared/schemas';
import {
  addDays,
  bandIdForLabel,
  flattenWeek,
  LADDER_BANDS,
  LADDER_RUNGS,
  type LadderBandId,
  ownerLadder,
  planWeekIndex,
  sessionKey,
  todayKey,
  weekCompletion,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { workoutPlans } from '../../db/schema';
import { listEquipment } from '../equipment/service';
import { completedSessionKeys, planWeekWork } from './session-summary';

interface PlanRow {
  id: number;
  name: string | null;
  status: string;
  start_date: string;
  weeks: unknown;
  rationale: string;
  pushed_by: string;
  // raw better-sqlite3 reads return epoch ms; drizzle's typed selects give
  // Dates — rowToView accepts both (the plans service's convention)
  completed_at: number | Date | null;
  created_at: number | Date;
}

function parseJson<T>(value: unknown, fallback: T, context: string): T {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      console.warn(`[workouts] ${context} has an unparseable JSON column — using defaults`);
      return fallback;
    }
  }
  return (value ?? fallback) as T;
}

function asMs(value: number | Date | null): number | null {
  return value === null ? null : typeof value === 'number' ? value : value.getTime();
}

function rowToPlan(row: PlanRow): WorkoutPlanView {
  const weeks = parseJson<WorkoutPlanView['weeks']>(row.weeks, [], `plan ${row.id}`);
  return {
    id: row.id,
    name: row.name,
    status: row.status === 'active' ? 'active' : 'completed',
    startDate: row.start_date,
    weeks,
    rationale: row.rationale,
    pushedBy: row.pushed_by as WorkoutPushSource,
    createdAt: asMs(row.created_at) ?? 0,
    completedAt: asMs(row.completed_at),
  };
}

const PLAN_COLUMNS =
  'id, name, status, start_date, weeks, rationale, pushed_by, completed_at, created_at';

function planRows(
  db: Db,
  where: string,
  params: unknown[],
  order: string,
  limit: number,
): PlanRow[] {
  return db.$client
    .prepare(`SELECT ${PLAN_COLUMNS} FROM workout_plans WHERE ${where} ORDER BY ${order} LIMIT ?`)
    .all(...params, limit) as PlanRow[];
}

export function getActiveWorkoutPlan(db: Db): WorkoutPlanView | null {
  const row = planRows(db, `status = 'active'`, [], 'created_at DESC', 1)[0];
  return row !== undefined ? rowToPlan(row) : null;
}

export function getWorkoutPlanById(db: Db, id: number): WorkoutPlanView | null {
  const row = planRows(db, 'id = ?', [id], 'created_at DESC', 1)[0];
  return row !== undefined ? rowToPlan(row) : null;
}

/** Every exercise id the input references must exist in the library. */
export function assertExerciseIds(db: Db, input: PushWorkoutPlanInput): void {
  const ids = new Set<number>();
  for (const week of input.weeks) {
    for (const session of week.sessions) {
      for (const exercise of session.exercises) {
        if (exercise.exerciseId !== null && exercise.exerciseId !== undefined) {
          ids.add(exercise.exerciseId);
        }
      }
    }
  }
  if (ids.size === 0) return;
  const rows = db.$client
    .prepare(
      `SELECT id FROM exercises WHERE id IN (${
        ids.size
          ? Array.from(ids)
              .map(() => '?')
              .join(',')
          : ''
      })`,
    )
    .all(...ids) as Array<{ id: number }>;
  const found = new Set(rows.map((r) => r.id));
  const missing = [...ids].filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `unknown exerciseId(s): ${missing.join(', ')} — reference the seeded library or push by name`,
    });
  }
}

/**
 * A plan's rung ids must be steps of the owner's ladder — the "Black and
 * Blue Kong are never offered" fence enforced on the write path, not only in
 * a picker. A plan with no ladderStepId skips this entirely, so free-text
 * plans take the existing path unchanged.
 */
function assertLadderStepIds(db: Db, input: PushWorkoutPlanInput): void {
  const requested = new Set<number>();
  for (const week of input.weeks) {
    for (const session of week.sessions) {
      for (const exercise of session.exercises) {
        if (exercise.ladderStepId !== null && exercise.ladderStepId !== undefined) {
          requested.add(exercise.ladderStepId);
        }
      }
    }
  }
  if (requested.size === 0) return;

  const owned = new Set<LadderBandId>();
  for (const item of listEquipment(db)) {
    if (item.kind !== 'band') continue;
    const id = bandIdForLabel(item.label);
    if (id !== null) owned.add(id);
  }
  const steps = ownerLadder(owned);
  const onLadder = new Set(steps.map((step) => step.rung.id));
  const refused = [...requested].filter((id) => !onLadder.has(id));
  if (refused.length === 0) return;

  const detail = refused.map((id) => {
    const rung = LADDER_RUNGS.find((candidate) => candidate.id === id);
    if (rung === undefined) return `step ${id} does not exist`;
    const unowned = rung.bands
      .filter((band) => !owned.has(band))
      .map((band) => LADDER_BANDS.find((candidate) => candidate.id === band)?.label ?? band);
    return unowned.length > 0
      ? `step ${id} (${rung.label}) needs ${unowned.join(', ')}`
      : `step ${id} (${rung.label}) is not on the owner ladder`;
  });
  throw new TRPCError({
    code: 'BAD_REQUEST',
    message: `ladderStepId not on the owner ladder: ${detail.join('; ')} — that rung needs bands the owner does not own`,
  });
}

/** Every plan reference the write path can resolve: exercises and ladder rungs. */
export function assertPlanReferences(db: Db, input: PushWorkoutPlanInput): void {
  assertExerciseIds(db, input);
  assertLadderStepIds(db, input);
}

/**
 * Push a workout block (FR-10). Archives the currently-active plan (preserved
 * in history) and inserts the new one, in one better-sqlite3 transaction —
 * the partial unique index is the hard one-active guarantee.
 */
export function pushWorkoutPlan(
  db: Db,
  input: PushWorkoutPlanInput,
  pushedBy: WorkoutPushSource,
): { plan: WorkoutPlanView; archived: WorkoutPlanView | null } {
  assertPlanReferences(db, input);
  const prior = getActiveWorkoutPlan(db);

  const now = new Date();
  const newId = db.transaction((tx) => {
    if (prior !== null) {
      tx.update(workoutPlans)
        .set({ status: 'completed', completedAt: now, updatedAt: now })
        .where(and(eq(workoutPlans.id, prior.id), eq(workoutPlans.status, 'active')))
        .run();
    }
    const rows = tx
      .insert(workoutPlans)
      .values({
        name: input.name ?? null,
        status: 'active',
        startDate: input.startDate,
        weeks: input.weeks,
        rationale: input.rationale,
        pushedBy,
      })
      .returning({ id: workoutPlans.id })
      .all();
    return rows[0]?.id;
  });
  if (newId === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'workout plan insert returned no row',
    });
  }
  const plan = getWorkoutPlanById(db, newId);
  if (plan === null) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'workout plan vanished after insert',
    });
  }
  return { plan, archived: prior };
}

/**
 * Close out a block (FR-10). Omitted id resolves to the active plan;
 * completing an already-completed plan is an explicit error, not a no-op —
 * Coach pushes the next block instead.
 */
export function completeWorkoutPlan(db: Db, id: number | null | undefined): WorkoutPlanView {
  const plan =
    id !== null && id !== undefined ? getWorkoutPlanById(db, id) : getActiveWorkoutPlan(db);
  if (plan === null) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message:
        id !== null && id !== undefined
          ? `workout plan ${id} not found`
          : 'no active workout plan to complete',
    });
  }
  if (plan.status !== 'active') {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `workout plan ${plan.id} is already completed — push the next block instead`,
    });
  }
  const now = new Date();
  db.update(workoutPlans)
    .set({ status: 'completed', completedAt: now, updatedAt: now })
    .where(eq(workoutPlans.id, plan.id))
    .run();
  const completed = getWorkoutPlanById(db, plan.id);
  if (completed === null) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'workout plan vanished after update',
    });
  }
  return completed;
}

/**
 * The plan slots the ARCHIVE holds a row for, keyed `plan:week:session`.
 *
 * This is the one read of `workout_logs` this module keeps, and it reads slot
 * columns only — never the JSON. A slot logged before the rebuild was migrated
 * into a `complete` session (`legacy_log_id` links the two), so this union is
 * normally empty of *new* information; it is here so completion still answers
 * honestly on a database whose backfill could not run (`src/index.ts` keeps the
 * API up in that case rather than taking it down).
 */
function archivedDoneKeys(db: Db, planId: number): Set<string> {
  const rows = db.$client
    .prepare(
      `SELECT week_index, session_index FROM workout_logs
       WHERE plan_id = ? AND week_index IS NOT NULL AND session_index IS NOT NULL`,
    )
    .all(planId) as Array<{ week_index: number; session_index: number }>;
  return new Set(rows.map((row) => sessionKey(planId, row.week_index, row.session_index)));
}

/**
 * The plan slots that are done — a `complete` session in the tree, unioned with
 * the archive's slot columns so a slot logged before the rebuild still reads done.
 * A paused session is not done and an abandoned one frees its slot.
 */
function doneSessionKeys(db: Db, planId: number): Set<string> {
  const keys = completedSessionKeys(db, planId);
  for (const key of archivedDoneKeys(db, planId)) keys.add(key);
  return keys;
}

/** Dated sessions and current-week completion, even when returning the whole plan. */
export function activeWorkoutView(
  db: Db,
  today: string = todayKey(),
  allSessions = false,
): ActiveWorkoutView {
  const plan = getActiveWorkoutPlan(db);
  const weekIndex = plan === null ? null : planWeekIndex(plan.startDate, plan.weeks.length, today);
  if (plan === null || (weekIndex === null && !allSessions)) {
    return {
      plan,
      today,
      completion: { weekIndex: null, planned: 0, done: 0, pct: null },
      sessions: [],
    };
  }
  const doneKeys = doneSessionKeys(db, plan.id);
  const currentWeek = weekIndex === null ? [] : flattenWeek(plan, weekIndex, today, doneKeys);
  const completion: WorkoutCompletionView = { weekIndex, ...weekCompletion(currentWeek) };
  const sessions = allSessions
    ? plan.weeks.flatMap((_, index) =>
        index === weekIndex ? currentWeek : flattenWeek(plan, index, today, doneKeys),
      )
    : currentWeek;
  return { plan, today, completion, sessions };
}

/** The planned session a write targets — throws when the slot does not exist. */
export function requirePlannedSession(
  db: Db,
  planId: number,
  weekIndex: number,
  sessionIndex: number,
): PlannedSession {
  const plan = getWorkoutPlanById(db, planId);
  if (plan === null) {
    throw new TRPCError({ code: 'NOT_FOUND', message: `workout plan ${planId} not found` });
  }
  const session = plan.weeks[weekIndex]?.sessions[sessionIndex];
  if (session === undefined) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `plan ${plan.id} has no session at week ${weekIndex} index ${sessionIndex} — a session only fulfils a real planned slot`,
    });
  }
  return session;
}

// ---- the weekly summary's workouts block (FR-9 + FR-10) ----

/**
 * Completion for the plan week containing today — the same numbers the web
 * check-in and the MCP summary report. Summary-surface assembly only; nothing
 * here touches the engine's intake/weight inputs.
 *
 * Both halves read the session tree, never `workout_logs`: completion is a plan
 * fact (a `complete` session on the slot) and the work is a date fact (logged sets
 * of non-abandoned sessions dated inside the plan week). The archive still counts
 * for completion so a slot logged before the rebuild keeps reading done.
 */
export function workoutsSummaryBlock(db: Db, today: string = todayKey()): WorkoutsSummaryBlock {
  const plan = getActiveWorkoutPlan(db);
  if (plan === null) {
    return {
      planId: null,
      planName: null,
      weekIndex: null,
      sessionsPlanned: 0,
      sessionsDone: 0,
      completionPct: null,
      setsDone: 0,
      tonnageKg: null,
      bandWorkJ: null,
      note: 'no active workout plan',
    };
  }
  const planName = plan.name ?? `Block ${plan.id}`;
  const weekIndex = planWeekIndex(plan.startDate, plan.weeks.length, today);
  if (weekIndex === null) {
    const notStarted = today < plan.startDate;
    return {
      planId: plan.id,
      planName,
      weekIndex: null,
      sessionsPlanned: 0,
      sessionsDone: 0,
      completionPct: null,
      setsDone: 0,
      tonnageKg: null,
      bandWorkJ: null,
      note: notStarted
        ? `plan starts ${plan.startDate} — nothing due yet`
        : `plan ended (started ${plan.startDate}) — push the next block`,
    };
  }
  const sessions = flattenWeek(plan, weekIndex, today, doneSessionKeys(db, plan.id));
  const { planned, done, pct } = weekCompletion(sessions);
  // the plan week's own seven days: work is dated, so a one-set session that no
  // slot owns still lands in the week it happened in
  const weekStart = addDays(plan.startDate, weekIndex * 7);
  const work = planWeekWork(db, weekStart, addDays(weekStart, 6));
  const setsLine =
    work.setsDone === 0
      ? 'no sets logged'
      : `${work.setsDone} ${work.setsDone === 1 ? 'set' : 'sets'} logged`;
  return {
    planId: plan.id,
    planName,
    weekIndex,
    sessionsPlanned: planned,
    sessionsDone: done,
    completionPct: pct,
    setsDone: work.setsDone,
    tonnageKg: work.tonnageKg,
    bandWorkJ: work.bandWorkJ,
    note:
      planned === 0
        ? `no sessions due yet in week ${weekIndex + 1} of ${plan.weeks.length}${
            work.setsDone > 0 ? ` — ${setsLine}` : ''
          }`
        : `${done} of ${planned} sessions done in week ${weekIndex + 1} of ${plan.weeks.length}${
            pct !== null ? ` — ${pct}%` : ''
          } · ${setsLine}`,
  };
}

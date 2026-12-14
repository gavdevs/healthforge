// Workout plan lifecycle + guided session logging + history stats (FR-10).
// Same shape as the plans service: exactly one active plan (partial unique
// index), a push archives the prior active block in one transaction, and the
// log upserts per planned session (plan + week + session indices). The
// weekly summary reads weekCompletion; it does not change the engine's
// intake/weight math (P3 non-goal).

import {
  type ActiveWorkoutView,
  type BandStack,
  type ComparableSetsQuery,
  type ComparableSetsView,
  EXERCISE_HISTORY_UNITS,
  type ExerciseHistoryKind,
  type ExerciseHistoryPoint,
  type ExerciseHistoryView,
  type ExerciseSelector,
  type LastPerformanceView,
  type LoggedExercise,
  type LoggedSet,
  type LogWorkoutRepsInput,
  type LogWorkoutSessionInput,
  type PlannedExercise,
  type PlannedSession,
  type PushWorkoutPlanInput,
  type WorkoutCompletionView,
  type WorkoutLogView,
  type WorkoutPlanView,
  type WorkoutPushSource,
  type WorkoutStatsView,
  type WorkoutsSummaryBlock,
} from '@healthforge/shared/schemas';
import {
  addDays,
  bandIdForLabel,
  bandMeanForce,
  bandSetVolume,
  bestSetByEpley,
  bestSetByReps,
  epley1RM,
  familyOfTag,
  flattenWeek,
  LADDER_BANDS,
  LADDER_RUNGS,
  type LadderBandId,
  type MuscleFamily,
  ownerLadder,
  planWeekIndex,
  rollUpFamilies,
  sameExerciseIdentity,
  sessionKey,
  setsComparable,
  setupDifferences,
  todayKey,
  tonnage,
  weekCompletion,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { workoutLogs, workoutPlans } from '../../db/schema';
import { listEquipment, resolveStack } from '../equipment/service';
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

interface LogRow {
  id: number;
  date: string;
  plan_id: number | null;
  week_index: number | null;
  session_index: number | null;
  session_title: string;
  exercises: unknown;
  duration_min: number | null;
  notes: string | null;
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

function rowToLog(row: LogRow): WorkoutLogView {
  const logged = parseJson<LoggedExercise[]>(row.exercises, [], `log ${row.id}`);
  return {
    id: row.id,
    date: row.date,
    planId: row.plan_id,
    weekIndex: row.week_index,
    sessionIndex: row.session_index,
    sessionTitle: row.session_title,
    exercises: logged,
    durationMin: row.duration_min,
    notes: row.notes,
    createdAt: asMs(row.created_at) ?? 0,
  };
}

const PLAN_COLUMNS =
  'id, name, status, start_date, weeks, rationale, pushed_by, completed_at, created_at';

const LOG_COLUMNS =
  'id, date, plan_id, week_index, session_index, session_title, exercises, duration_min, notes, created_at';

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

function logRows(db: Db, where: string, params: unknown[], order: string, limit: number): LogRow[] {
  return db.$client
    .prepare(`SELECT ${LOG_COLUMNS} FROM workout_logs WHERE ${where} ORDER BY ${order} LIMIT ?`)
    .all(...params, limit) as LogRow[];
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
 * Every log row keyed by its planned-session identity, newest first.
 *
 * The archive is read-only since W10: nothing writes `workout_logs` any more, so
 * completion can never be answered from it alone. Keep this for the receipt the
 * legacy surfaces still show, and take the done-keys from the session tree (see
 * `doneSessionKeys`).
 */
function logsBySessionKey(db: Db, planId: number): Map<string, WorkoutLogView> {
  const rows = logRows(db, 'plan_id = ?', [planId], 'created_at DESC', 500);
  const map = new Map<string, WorkoutLogView>();
  for (const row of rows) {
    if (row.week_index === null || row.session_index === null) continue;
    const key = sessionKey(row.plan_id ?? 0, row.week_index, row.session_index);
    // newest first ordering — keep the first (latest) row per key
    if (!map.has(key)) map.set(key, rowToLog(row));
  }
  return map;
}

/**
 * The plan slots that are done — a `complete` session in the tree, unioned with
 * the migrated archive so a slot logged before the rebuild still reads done.
 * A paused session is not done and an abandoned one frees its slot.
 */
function doneSessionKeys(
  db: Db,
  planId: number,
  archive: Map<string, WorkoutLogView>,
): Set<string> {
  const keys = completedSessionKeys(db, planId);
  for (const key of archive.keys()) keys.add(key);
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
  const logByKey = logsBySessionKey(db, plan.id);
  const doneKeys = doneSessionKeys(db, plan.id, logByKey);
  const currentWeek =
    weekIndex === null ? [] : flattenWeek(plan, weekIndex, today, doneKeys, logByKey);
  const completion: WorkoutCompletionView = { weekIndex, ...weekCompletion(currentWeek) };
  const sessions = allSessions
    ? plan.weeks.flatMap((_, index) =>
        index === weekIndex ? currentWeek : flattenWeek(plan, index, today, doneKeys, logByKey),
      )
    : currentWeek;
  return { plan, today, completion, sessions };
}

/**
 * Compute each band set's volume snapshot at log time (P18): the stack's
 * composite force curve against the equipment rows *as they are now*,
 * mean force and ∫F dx by Simpson stored on the set. Later equipment
 * edits never touch these — the same snapshot rule as food entries.
 * Underspecified stacks (unknown id, non-band, or spec-less band) store
 * no volume at all — null, not zero — with the basis-gap recorded on the
 * set so the UI can say what is missing.
 */
function snapshotSet(db: Db, set: LoggedSet): LoggedSet {
  // An absent cadence is stored null — never inferred from a plan, a
  // neighbour, or the session's duration.
  const withCadence: LoggedSet = { ...set, cadence: set.cadence ?? null };
  // Snapshot fields are server-owned; weight sets never carry them.
  if (withCadence.equipment == null) {
    const { meanForceN: _meanForceN, volumeJ: _volumeJ, ...stripped } = withCadence;
    return stripped;
  }
  const romMm = withCadence.equipment.romMm;
  // Setup recorded without a trustworthy sweep: the full stack and any
  // categorical fields persist, the estimate stays null (never 0).
  if (romMm == null) {
    return { ...withCadence, meanForceN: null, volumeJ: null };
  }
  const { bands, missingIds, unknownIds } = resolveStack(db, withCadence.equipment.stack);
  if (missingIds.length > 0 || unknownIds.length > 0 || bands.length === 0) {
    return { ...withCadence, meanForceN: null, volumeJ: null };
  }
  return {
    ...withCadence,
    meanForceN: bandMeanForce(bands, romMm),
    volumeJ: bandSetVolume(bands, romMm, withCadence.reps),
  };
}

/** Every stored per-band field, order-independent, with null distinguished
 * from an explicit `unknown` (normalisation is for comparability only). */
function equipmentBasisKey(equipment: BandStack): string {
  return [...equipment.stack]
    .map((band) =>
      JSON.stringify([
        band.equipmentId,
        band.doubled,
        band.orientation ?? null,
        band.attachment ?? null,
        band.spacers ?? null,
      ]),
    )
    .sort()
    .join('|');
}

/** The part of a set the snapshot is a function of: every per-band field, the
 * sweep range (null included), and the rep count. True = the incoming set is
 * the same measurement as the stored one, so its snapshot carries over. */
function sameSnapshotBasis(
  stored: LoggedSet | undefined,
  incoming: LoggedSet,
): stored is LoggedSet {
  if (stored === undefined) return false;
  if (stored.equipment == null || incoming.equipment == null) return false;
  return (
    stored.reps === incoming.reps &&
    stored.kg === incoming.kg &&
    (stored.equipment.romMm ?? null) === (incoming.equipment.romMm ?? null) &&
    equipmentBasisKey(stored.equipment) === equipmentBasisKey(incoming.equipment)
  );
}

/** Assign explicit identities before filling remaining slots with compact legacy rows. */
function locateRows<Row>(
  rows: readonly Row[],
  length: number,
  slotOf: (row: Row) => number | undefined,
  legacyChoices: (row: Row) => Iterable<number>,
) {
  const slots = new Map<number, Row>();
  const claimed = new Set<number>();
  for (const [position, row] of rows.entries()) {
    const index = slotOf(row);
    if (
      index !== undefined &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < length &&
      !slots.has(index)
    ) {
      slots.set(index, row);
      claimed.add(position);
    }
  }
  const unmatched: Row[] = [];
  for (const [position, row] of rows.entries()) {
    if (claimed.has(position)) continue;
    if (slotOf(row) === undefined) {
      for (const index of legacyChoices(row)) {
        if (slots.has(index)) continue;
        slots.set(index, row);
        claimed.add(position);
        break;
      }
    }
    if (!claimed.has(position)) unmatched.push(row);
  }
  return { slots, unmatched };
}

function exerciseSlots(rows: readonly LoggedExercise[], targets: readonly PlannedExercise[]) {
  return locateRows(
    rows,
    targets.length,
    (row) => row.exerciseIndex,
    function* (row) {
      if (row.exerciseId != null) {
        for (const [index, target] of targets.entries()) {
          if (target.exerciseId === row.exerciseId) yield index;
        }
      }
      const name = row.name.trim().toLowerCase();
      for (const [index, target] of targets.entries()) {
        if (
          (row.exerciseId == null || target.exerciseId == null) &&
          target.name.trim().toLowerCase() === name
        ) {
          yield index;
        }
      }
    },
  );
}

function setSlots(rows: readonly LoggedSet[], count: number) {
  let nextIndex = 0;
  return locateRows(
    rows,
    count,
    (row) => row.setIndex,
    function* () {
      while (nextIndex < count) yield nextIndex++;
    },
  );
}

function orderedRows<Row>(slots: Map<number, Row>, unmatched: Row[]): Row[] {
  return [...slots.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, row]) => row)
    .concat(unmatched);
}

/** Full replacements keep prior snapshots only for unchanged band measurements. */
function snapshotReplacement(
  db: Db,
  incoming: LoggedExercise[],
  existing: LoggedExercise[],
  session: PlannedSession | null,
): LoggedExercise[] {
  const hasIndices = (rows: LoggedExercise[]) =>
    rows.some(
      (row) =>
        row.exerciseIndex !== undefined || row.sets.some((set) => set.setIndex !== undefined),
    );
  const targets =
    session !== null && existing.length > 0 && (hasIndices(incoming) || hasIndices(existing))
      ? session.exercises
      : null;
  const priorSlots = targets === null ? null : exerciseSlots(existing, targets).slots;
  const incomingIndices =
    targets === null
      ? null
      : new Map(Array.from(exerciseSlots(incoming, targets).slots, ([index, row]) => [row, index]));
  return incoming.map((exercise, ei) => {
    const slot = incomingIndices?.get(exercise);
    const prior =
      priorSlots === null
        ? existing[ei]?.name === exercise.name
          ? existing[ei]
          : undefined
        : slot === undefined
          ? undefined
          : priorSlots.get(slot);
    const target = slot === undefined ? undefined : targets?.[slot];
    const priorSets = target && prior ? setSlots(prior.sets, target.sets).slots : null;
    const newSetIndices =
      target && priorSets
        ? new Map(
            Array.from(setSlots(exercise.sets, target.sets).slots, ([index, row]) => [row, index]),
          )
        : null;
    return {
      ...exercise,
      sets: exercise.sets.map((set, si) => {
        const setIndex = newSetIndices?.get(set);
        const stored =
          priorSets === null
            ? prior?.sets[si]
            : setIndex === undefined
              ? undefined
              : priorSets.get(setIndex);
        return sameSnapshotBasis(stored, set)
          ? {
              ...set,
              // an omitted cadence stores null, like a first write
              cadence: set.cadence ?? null,
              meanForceN: stored.meanForceN,
              volumeJ: stored.volumeJ,
            }
          : snapshotSet(db, set);
      }),
    };
  });
}

/** The planned session a log targets — throws when the slot does not exist. */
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
      message: `plan ${plan.id} has no session at week ${weekIndex} index ${sessionIndex} — the guided log only logs real planned sessions`,
    });
  }
  return session;
}

function findSessionLog(db: Db, planId: number, weekIndex: number, sessionIndex: number) {
  return logRows(
    db,
    'plan_id = ? AND week_index = ? AND session_index = ?',
    [planId, weekIndex, sessionIndex],
    'created_at DESC',
    1,
  )[0];
}

/** The log occupying a planned slot, if any — the MCP preview/confirm check. */
export function findSessionLogView(
  db: Db,
  planId: number,
  weekIndex: number,
  sessionIndex: number,
): WorkoutLogView | null {
  const row = findSessionLog(db, planId, weekIndex, sessionIndex);
  return row === undefined ? null : rowToLog(row);
}

/** Compare and merge against the latest row while holding SQLite's write lock. */
export function logWorkoutReps(db: Db, input: LogWorkoutRepsInput): WorkoutLogView {
  const { planId, weekIndex, sessionIndex, date } = input;
  return db.transaction(
    (tx) => {
      const session = requirePlannedSession(db, planId, weekIndex, sessionIndex);
      const existingRow = findSessionLog(db, planId, weekIndex, sessionIndex);
      const existing = existingRow === undefined ? null : rowToLog(existingRow);
      const { slots: exercises, unmatched } = exerciseSlots(
        existing?.exercises ?? [],
        session.exercises,
      );
      const editsByExercise = new Map<
        number,
        Map<number, LogWorkoutRepsInput['repsEdits'][number]>
      >();
      for (const edit of input.repsEdits) {
        const target = session.exercises[edit.exerciseIndex];
        if (target === undefined || edit.setIndex >= target.sets) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'reps edit is outside the prescription',
          });
        }
        let edits = editsByExercise.get(edit.exerciseIndex);
        if (edits === undefined) {
          edits = new Map();
          editsByExercise.set(edit.exerciseIndex, edits);
        }
        if (edits.has(edit.setIndex)) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'duplicate reps edit for one set' });
        }
        edits.set(edit.setIndex, edit);
      }

      let changed = false;
      for (const [exerciseIndex, target] of session.exercises.entries()) {
        const edits = editsByExercise.get(exerciseIndex);
        if (edits === undefined) continue;
        const prior = exercises.get(exerciseIndex);
        const { slots: sets, unmatched: extraSets } = setSlots(prior?.sets ?? [], target.sets);
        let exerciseChanged = false;
        for (const [setIndex, { reps, expectedReps }] of edits) {
          const stored = sets.get(setIndex);
          const currentReps = stored?.reps ?? null;
          if (currentReps === reps) continue;
          if (currentReps !== expectedReps) {
            throw new TRPCError({
              code: 'CONFLICT',
              message: `reps changed for exercise ${exerciseIndex + 1}, set ${setIndex + 1}; reload before saving`,
            });
          }
          const updated: LoggedSet =
            stored === undefined
              ? { kg: 0, reps, setIndex, cadence: null }
              : { ...stored, reps, setIndex };
          // Mean force is the stored work-per-distance basis for this set.
          // A reps correction changes total work, not the historical band spec.
          // A setup-only set (no ROM) keeps its null estimate.
          const romMm = updated.equipment?.romMm;
          if (updated.equipment != null && updated.meanForceN != null && romMm != null) {
            updated.volumeJ = updated.meanForceN * (romMm / 1000) * reps;
          }
          sets.set(setIndex, updated);
          exerciseChanged = true;
        }
        if (exerciseChanged) {
          exercises.set(exerciseIndex, {
            ...(prior ?? { name: target.name, exerciseId: target.exerciseId }),
            exerciseIndex,
            sets: orderedRows(sets, extraSets),
          });
          changed = true;
        }
      }

      if (existing !== null) {
        if (!changed) return existing;
        const merged = orderedRows(exercises, unmatched);
        tx.update(workoutLogs)
          .set({ exercises: merged, updatedAt: new Date() })
          .where(eq(workoutLogs.id, existing.id))
          .run();
        return { ...existing, exercises: merged };
      }
      const inserted = tx
        .insert(workoutLogs)
        .values({
          planId,
          weekIndex,
          sessionIndex,
          date,
          sessionTitle: session.title,
          exercises: orderedRows(exercises, unmatched),
        })
        .returning({ id: workoutLogs.id })
        .get();
      return requireWorkoutLog(db, inserted.id);
    },
    { behavior: 'immediate' },
  );
}

function requireWorkoutLog(db: Db, id: number): WorkoutLogView {
  const row = logRows(db, 'id = ?', [id], 'created_at DESC', 1)[0];
  if (row === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'workout log vanished after write',
    });
  }
  return rowToLog(row);
}

/**
 * Log a session (the guided log's write path). Rows against a planned session
 * upsert on (planId, weekIndex, sessionIndex) — a re-log replaces, so the
 * flow is retry-safe; free rows (no plan ref) always append.
 */
export function logWorkoutSession(db: Db, input: LogWorkoutSessionInput): WorkoutLogView {
  const { planId, weekIndex, sessionIndex } = input;
  const hasPlanRef = planId != null && weekIndex != null && sessionIndex != null;
  const session = hasPlanRef ? requirePlannedSession(db, planId, weekIndex, sessionIndex) : null;

  if (hasPlanRef) {
    const existing = findSessionLog(db, planId, weekIndex, sessionIndex);
    if (existing !== undefined) {
      // retry-safe replace — the upsert key keeps one row per planned
      // session. Unchanged band sets keep their stored snapshots: the
      // spec's snapshot rule holds on re-saves too (review F2).
      const existingSets = parseJson<LoggedExercise[]>(
        existing.exercises,
        [],
        `log ${existing.id}`,
      );
      db.update(workoutLogs)
        .set({
          date: input.date,
          sessionTitle: input.sessionTitle,
          exercises: snapshotReplacement(db, input.exercises, existingSets, session),
          durationMin: input.durationMin ?? null,
          notes: input.notes ?? null,
          updatedAt: new Date(),
        })
        .where(eq(workoutLogs.id, existing.id))
        .run();
      return requireWorkoutLog(db, existing.id);
    }
  }

  const inserted = db
    .insert(workoutLogs)
    .values({
      date: input.date,
      planId: hasPlanRef ? planId : null,
      weekIndex: hasPlanRef ? weekIndex : null,
      sessionIndex: hasPlanRef ? sessionIndex : null,
      sessionTitle: input.sessionTitle,
      exercises: snapshotReplacement(db, input.exercises, [], session),
      durationMin: input.durationMin ?? null,
      notes: input.notes ?? null,
    })
    .returning({ id: workoutLogs.id })
    .get();
  return requireWorkoutLog(db, inserted.id);
}

/** Recent logs, newest first — the history list under the charts. */
export function recentWorkoutLogs(db: Db, limit: number): WorkoutLogView[] {
  return logRows(db, '1=1', [], 'date DESC, created_at DESC', limit).map(rowToLog);
}

/**
 * Exact-setup history for one exercise and literal set index (the comparable
 * rule). Returns only matches, newest first; when none exist, names the setup
 * difference(s) against the most recent same-exercise/same-index attempt —
 * never a looser fallback, another index, or exercise-wide history.
 *
 * `excludeLogId` drops one log from both the matches and the mismatch
 * candidate. Coach's question after `log_workout` is "how does this compare to
 * past work?", and the set just written is not history: the writer passes its
 * own id (see `comparableSetsForLog`).
 */
export function comparableSets(db: Db, query: ComparableSetsQuery, limit = 10): ComparableSetsView {
  return comparableFromLogs(historyLogs(db), query, limit);
}

/**
 * The comparable readback for the sets a log just wrote — one scan, one entry
 * per stored set, every one of them already excluding `log.id` so today's own
 * set can never masquerade as history. Empty when the log carries no set with
 * a literal index (nothing comparable can be asked about it).
 */
export function comparableSetsForLog(
  db: Db,
  log: WorkoutLogView,
  limit = 3,
): ComparableSetsForLogEntry[] {
  const history = historyLogs(db, log.id);
  const entries: ComparableSetsForLogEntry[] = [];
  for (const exercise of log.exercises) {
    for (const set of exercise.sets) {
      if (set.setIndex == null) continue;
      const query = {
        exerciseId: exercise.exerciseId ?? null,
        name: exercise.name,
        setIndex: set.setIndex,
        equipment: set.equipment ?? null,
      };
      entries.push({
        exerciseName: exercise.name,
        setIndex: set.setIndex,
        reps: set.reps,
        comparable: comparableFromLogs(history, query, limit),
      });
    }
  }
  return entries;
}

/** One stored set of a written log plus its own history (itself excluded). */
export interface ComparableSetsForLogEntry {
  exerciseName: string;
  setIndex: number;
  reps: number;
  comparable: ComparableSetsView;
}

/** Every stored log, newest first, optionally skipping one id — parsed once. */
function historyLogs(db: Db, excludeLogId?: number): WorkoutLogView[] {
  const rows =
    excludeLogId === undefined
      ? logRows(db, '1=1', [], 'date DESC, created_at DESC', 2_000)
      : logRows(db, 'id != ?', [excludeLogId], 'date DESC, created_at DESC', 2_000);
  return rows.map(rowToLog);
}

function comparableFromLogs(
  logs: WorkoutLogView[],
  query: ComparableSetsQuery,
  limit: number,
): ComparableSetsView {
  const requested = {
    exerciseId: query.exerciseId ?? null,
    name: query.name ?? null,
    setIndex: query.setIndex,
    equipment: query.equipment ?? null,
  };
  const matches: ComparableSetsView['matches'] = [];
  let candidate: NonNullable<ComparableSetsView['none']>['candidate'] = null;
  let differingFields: string[] = [];

  for (const log of logs) {
    // the excluded log is not history — not a match and not a candidate
    if (query.excludeLogId != null && log.id === query.excludeLogId) continue;
    for (const exercise of log.exercises) {
      for (const set of exercise.sets) {
        if (set.setIndex == null) continue;
        if (set.setIndex !== query.setIndex) continue;
        const ref = {
          exerciseId: exercise.exerciseId ?? null,
          name: exercise.name,
          setIndex: set.setIndex,
          equipment: set.equipment ?? null,
        };
        if (!sameExerciseIdentity(ref, requested)) continue;
        if (setsComparable(ref, requested)) {
          if (matches.length >= limit) continue;
          matches.push({
            date: log.date,
            reps: set.reps,
            rir: set.rir ?? null,
            rpe: set.rpe ?? null,
            logId: log.id,
            setIndex: set.setIndex,
            equipment: set.equipment ?? null,
          });
        } else if (candidate === null) {
          candidate = {
            logId: log.id,
            date: log.date,
            setIndex: set.setIndex,
            equipment: set.equipment ?? null,
          };
          differingFields = setupDifferences(ref.equipment, requested.equipment);
        }
      }
    }
  }

  if (matches.length > 0) return { matches, none: null };

  const message =
    candidate === null
      ? `no logged set for this exercise at setIndex ${query.setIndex} — nothing to compare yet`
      : `no comparable set — the most recent same-index log (${candidate.date}, log ${candidate.logId}) differs on: ${
          differingFields.length > 0 ? differingFields.join(', ') : 'setup'
        }`;
  return {
    matches: [],
    none: {
      message,
      differingFields,
      candidate,
    },
  };
}

// ---- the stats assembly (volume per muscle group, e1RM per exercise) ----

interface ExerciseRow {
  id: number;
  name: string;
  muscle_groups: unknown;
  muscle_group_shares: unknown;
}

function exerciseIndex(db: Db): {
  byId: Map<number, ExerciseRow>;
  byName: Map<string, ExerciseRow>;
} {
  const rows = db.$client
    .prepare('SELECT id, name, muscle_groups, muscle_group_shares FROM exercises')
    .all() as ExerciseRow[];
  const byId = new Map<number, ExerciseRow>();
  const byName = new Map<string, ExerciseRow>();
  for (const row of rows) {
    byId.set(row.id, row);
    byName.set(row.name.toLowerCase(), row);
  }
  return { byId, byName };
}

interface WeightedMuscleTag {
  tag: string;
  /** the share this tag counts for; 1 unless a coarse legacy tag was collapsed */
  weight: number;
}

function weightedTags(row: ExerciseRow): WeightedMuscleTag[] {
  const context = `exercise ${row.id}`;
  const tags = parseJson<string[]>(row.muscle_groups, [], context);
  const shares = parseJson<number[] | null>(row.muscle_group_shares, null, context);
  if (shares === null) return tags.map((tag) => ({ tag, weight: 1 }));
  if (shares.length !== tags.length) {
    throw new Error(
      `${context}: muscle_group_shares has ${shares.length} weights for ${tags.length} tags`,
    );
  }
  return tags.map((tag, index) => {
    const weight = shares[index];
    if (weight === undefined) {
      throw new Error(`${context}: muscle_group_shares is missing index ${index}`);
    }
    return { tag, weight };
  });
}

function muscleGroupsOf(
  exercise: { name: string; exerciseId?: number | null | undefined },
  index: { byId: Map<number, ExerciseRow>; byName: Map<string, ExerciseRow> },
): WeightedMuscleTag[] {
  if (exercise.exerciseId !== null && exercise.exerciseId !== undefined) {
    const row = index.byId.get(exercise.exerciseId);
    if (row !== undefined) return weightedTags(row);
  }
  const named = index.byName.get(exercise.name.toLowerCase());
  if (named !== undefined) return weightedTags(named);
  // a free log that matches no library row stays visible, not silently dropped
  return [{ tag: 'other', weight: 1 }];
}

/**
 * History stats over a trailing window (FR-10): tonnage per muscle group (a
 * set's volume counts for every group its exercise lists — the inclusive,
 * hand-checkable view) and a per-exercise Epley e1RM series over log dates.
 *
 * P18 honest fence: band sets never enter the weight math — no tonnage,
 * no e1RM, no best-set — they get their own band-volume series instead
 * (spec: comparability is the point, keep them separate). An exercise
 * whose log mixes barbell and band sets shows up in both halves.
 */
export function workoutStats(db: Db, days: number, today: string = todayKey()): WorkoutStatsView {
  const end = today;
  const start = addDays(today, -(days - 1));
  const rows = logRows(
    db,
    'date >= ? AND date <= ?',
    [start, end],
    'date ASC, created_at ASC',
    2_000,
  );

  const index = exerciseIndex(db);
  const volume = new Map<
    string,
    { family: 'other' | MuscleFamily; volumeKg: number; setCount: number }
  >();
  const repMaxes = new Map<
    string,
    {
      tonnage: number;
      bestE1rm: number | null;
      bestKg: number | null;
      points: WorkoutStatsView['repMaxes'][number]['points'];
    }
  >();

  const bandVolume = new Map<string, Map<string, { totalJ: number | null; anyBasis: boolean }>>();

  for (const log of rows.map(rowToLog)) {
    for (const exercise of log.exercises) {
      const groups = muscleGroupsOf(exercise, index);
      // P18 fence: band sets are excluded from every weight number below
      const weightSets = exercise.sets.filter((s) => s.equipment == null);
      const bandSets = exercise.sets.filter((s) => s.equipment != null);
      const exerciseTonnage = tonnage(weightSets);
      for (const { tag, weight } of groups) {
        // a coarse legacy tag was migrated to even shares: 1/3 per delt head
        // keeps this family total identical to the pre-migration number
        const family = tag === 'other' ? 'other' : familyOfTag(tag);
        const bucket = volume.get(tag) ?? { family, volumeKg: 0, setCount: 0 };
        bucket.volumeKg += exerciseTonnage * weight;
        bucket.setCount += weightSets.length * weight;
        volume.set(tag, bucket);
      }

      // resolve the display name: the library's spelling when it matched
      const libraryRow =
        (exercise.exerciseId !== null && exercise.exerciseId !== undefined
          ? index.byId.get(exercise.exerciseId)
          : undefined) ?? index.byName.get(exercise.name.toLowerCase());
      const displayName = libraryRow?.name ?? exercise.name;

      if (weightSets.length > 0) {
        const best = bestSetByEpley(weightSets);
        // bodyweight-only logs have no e1RM to rank by — the best-rep set
        // still shows on the chart (kg 0, e1RM null, reps real)
        const displaySet = best ?? bestSetByReps(weightSets);
        const series = repMaxes.get(displayName) ?? {
          tonnage: 0,
          bestE1rm: null as number | null,
          bestKg: null as number | null,
          points: [],
        };
        series.tonnage += exerciseTonnage;
        const point = {
          date: log.date,
          e1rm: best !== null ? epley1RM(best.kg, best.reps) : null,
          kg: displaySet?.kg ?? 0,
          reps: displaySet?.reps ?? 0,
        };
        if (point.e1rm !== null) {
          if (series.bestE1rm === null || point.e1rm > series.bestE1rm)
            series.bestE1rm = point.e1rm;
        }
        if (best !== null && (series.bestKg === null || best.kg > series.bestKg))
          series.bestKg = best.kg;
        series.points.push(point);
        repMaxes.set(displayName, series);
      }

      if (bandSets.length > 0) {
        // the band series: Σ stored volumeJ per log date; null when every
        // band set that day stored no volume (missing force basis)
        const day = bandVolume.get(displayName) ?? new Map();
        const point = day.get(log.date) ?? { totalJ: null, anyBasis: false };
        for (const set of bandSets) {
          if (set.volumeJ != null) {
            point.totalJ = (point.totalJ ?? 0) + set.volumeJ;
            point.anyBasis = true;
          }
        }
        day.set(log.date, point);
        bandVolume.set(displayName, day);
      }
    }
  }

  const volumeByMuscleGroup = [...volume.entries()]
    .map(([group, v]) => ({
      group,
      family: v.family,
      volumeKg: v.volumeKg,
      setCount: v.setCount,
    }))
    .sort((a, b) => b.volumeKg - a.volumeKg || a.group.localeCompare(b.group));
  // the family table is the fine table's own sum — one definition, no second
  // hand-rolled loop. The unmatched `other` bucket stays outside the six.
  const volumeByFamily = rollUpFamilies(
    volumeByMuscleGroup.filter((row) => row.family !== 'other'),
  );

  const series = [...repMaxes.entries()]
    .map(([exercise, s]) => ({
      exercise,
      bestE1rm: s.bestE1rm,
      bestKg: s.bestKg,
      points: s.points.sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .sort((a, b) => b.points.length - a.points.length || (b.bestE1rm ?? 0) - (a.bestE1rm ?? 0));
  const bandVolumeSeries = [...bandVolume.entries()]
    .map(([exercise, days]) => ({
      exercise,
      points: [...days.entries()]
        .map(([date, p]) => ({ date, volumeJ: p.anyBasis ? p.totalJ : null }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .sort((a, b) => b.points.length - a.points.length);

  return {
    window: { start, end, days },
    logCount: rows.length,
    volumeByMuscleGroup,
    volumeByFamily,
    repMaxes: series,
    bandVolume: bandVolumeSeries,
  };
}

// ---- recall and history reads (Helios §5.1/§5.3) ----

/** Page size for the log walks: bounded reads, never a whole-table slurp. */
const LOG_PAGE = 200;

const NEWEST_FIRST = 'date DESC, created_at DESC, id DESC';
const OLDEST_FIRST = 'date ASC, created_at ASC, id ASC';

/**
 * The logs in the given order, page by page. A page is materialised before it
 * is yielded, so the caller never holds an open cursor across a write.
 */
function* walkLogs(db: Db, order: string, pageSize: number = LOG_PAGE): Generator<WorkoutLogView> {
  for (let offset = 0; ; offset += pageSize) {
    const rows = db.$client
      .prepare(`SELECT ${LOG_COLUMNS} FROM workout_logs ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(pageSize, offset) as LogRow[];
    for (const row of rows) yield rowToLog(row);
    if (rows.length < pageSize) return;
  }
}

/** The movement a read is about, resolved against the library. */
interface ExerciseTarget {
  exerciseId: number | null;
  name: string;
}

/**
 * Resolve a selector the way the stats resolve a logged row: the library id is
 * authoritative and its spelling is the display name; a name-only selector uses
 * the library row when the name matches one, else the logged spelling. An
 * unknown id is an error rather than "never logged" — a typo must not read as
 * an absence of data.
 */
function resolveExerciseTarget(db: Db, selector: ExerciseSelector): ExerciseTarget {
  const index = exerciseIndex(db);
  if (selector.exerciseId != null) {
    const row = index.byId.get(selector.exerciseId);
    if (row === undefined) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: `exercise ${selector.exerciseId} not found in the exercise library — pass its name instead`,
      });
    }
    return { exerciseId: row.id, name: row.name };
  }
  if (selector.name == null) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'pass exerciseId or name — a read with no exercise identity has no answer',
    });
  }
  const named = index.byName.get(selector.name.trim().toLowerCase());
  return named !== undefined
    ? { exerciseId: named.id, name: named.name }
    : { exerciseId: null, name: selector.name.trim() };
}

/**
 * Is this logged row the selected movement? When both sides carry an id the ids
 * decide — a name is never a fallback for a mismatched id — otherwise the
 * trimmed, case-folded names must agree (the legacy id-less rows).
 */
function sameExercise(row: LoggedExercise, target: ExerciseTarget): boolean {
  if (target.exerciseId !== null && row.exerciseId != null) {
    return row.exerciseId === target.exerciseId;
  }
  return row.name.trim().toLowerCase() === target.name.trim().toLowerCase();
}

/**
 * The set a "last time" read recalls: the highest-index set that actually
 * happened. A failed 0-rep top set is not the performance to autofill, so the
 * walk falls back to the last set with reps on it — and only when every set was
 * 0 reps does the highest-index (missed) set stand.
 */
function recalledSet(sets: readonly LoggedSet[]): LoggedSet | undefined {
  const performed = sets.filter((set) => set.reps > 0);
  const pool = performed.length > 0 ? performed : sets;
  let best: LoggedSet | undefined;
  for (const set of pool) {
    // a legacy row carries no setIndex: the array order stands in for it
    if (best === undefined || (set.setIndex ?? -1) >= (best.setIndex ?? -1)) best = set;
  }
  return best;
}

/** The stored set carries `rir` once the per-set capture path writes it. */
type SetWithRir = LoggedSet & { rir?: number | null };

/** Band labels for the setup summary, keyed by equipment id. */
function equipmentLabels(db: Db): Map<number, string> {
  const rows = db.$client.prepare('SELECT id, label FROM equipment').all() as Array<{
    id: number;
    label: string;
  }>;
  return new Map(rows.map((row) => [row.id, row.label]));
}

/** "heavy band doubled + light band single" — a band set's load, in words. */
function stackSummary(
  stack: ReadonlyArray<{ equipmentId: number; doubled: boolean }>,
  labels: ReadonlyMap<number, string>,
): string {
  return stack
    .map(
      (item) =>
        `${labels.get(item.equipmentId) ?? `equipment ${item.equipmentId}`}${
          item.doubled ? ' doubled' : ' single'
        }`,
    )
    .join(' + ');
}

/**
 * The most recent performance of one movement (§5.1) — the "Last: 12 Dec · …"
 * strip and the autofill source. Walks logs newest-first and returns that log's
 * recalled set. An exercise with no log returns null: a fabricated zero would
 * read as "you did nothing", which is a different fact from "no data".
 */
export function lastExercisePerformance(
  db: Db,
  selector: ExerciseSelector,
): LastPerformanceView | null {
  const target = resolveExerciseTarget(db, selector);
  const labels = equipmentLabels(db);
  for (const log of walkLogs(db, NEWEST_FIRST)) {
    const exercise = log.exercises.find((row) => sameExercise(row, target));
    const set = exercise === undefined ? undefined : recalledSet(exercise.sets);
    if (set === undefined) continue;
    return {
      date: log.date,
      logId: log.id,
      setIndex: set.setIndex ?? null,
      reps: set.reps,
      rir: (set as SetWithRir).rir ?? null,
      rpe: set.rpe ?? null,
      equipmentSummary: set.equipment == null ? null : stackSummary(set.equipment.stack, labels),
      // a band set's load is not a mass — kg stays null, never 0
      kg: set.equipment == null ? set.kg : null,
    };
  }
  return null;
}

/** Date-keyed values as typed trend points; the unit comes from the kind. */
function historyPoints(
  byDate: ReadonlyMap<string, number>,
  kind: ExerciseHistoryKind,
): ExerciseHistoryPoint[] {
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, kind, value, unit: EXERCISE_HISTORY_UNITS[kind] }));
}

/**
 * One exercise's trend series (§5.3), split by load kind so a chart can never
 * plot a joule on a kilogram axis:
 *   • mass — that day's best Epley e1RM in kg, from loaded weight sets only;
 *   • band — Σ stored volumeJ of that day's band sets (the P18 snapshot).
 * Both fences refuse to invent a number: a bodyweight set has no e1RM to plot,
 * a band set with no force basis stored no volume, and an exercise never logged
 * comes back with empty series rather than null.
 */
export function exerciseHistory(db: Db, selector: ExerciseSelector): ExerciseHistoryView {
  const target = resolveExerciseTarget(db, selector);
  const massByDate = new Map<string, number>();
  const bandByDate = new Map<string, number>();
  for (const log of walkLogs(db, OLDEST_FIRST)) {
    for (const exercise of log.exercises) {
      if (!sameExercise(exercise, target)) continue;
      for (const set of exercise.sets) {
        if (set.equipment == null) {
          if (set.kg <= 0 || set.reps <= 0) continue;
          const e1rm = epley1RM(set.kg, set.reps);
          const prior = massByDate.get(log.date);
          if (prior === undefined || e1rm > prior) massByDate.set(log.date, e1rm);
          continue;
        }
        if (set.volumeJ == null) continue;
        bandByDate.set(log.date, (bandByDate.get(log.date) ?? 0) + set.volumeJ);
      }
    }
  }
  const series = {
    mass: historyPoints(massByDate, 'mass'),
    band: historyPoints(bandByDate, 'band'),
  };
  const points = [...series.mass, ...series.band].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === 'mass' ? -1 : 1),
  );
  return { exercise: target, points, series };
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
  const logByKey = logsBySessionKey(db, plan.id);
  const sessions = flattenWeek(
    plan,
    weekIndex,
    today,
    doneSessionKeys(db, plan.id, logByKey),
    logByKey,
  );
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

// Workout plan lifecycle + guided session logging + history stats (FR-10).
// Same shape as the plans service: exactly one active plan (partial unique
// index), a push archives the prior active block in one transaction, and the
// log upserts per planned session (plan + week + session indices) so a
// re-log replaces instead of duplicating. The weekly summary reads
// weekCompletion — summary surface only; the engine's intake/weight math is
// untouched by anything here (P3 non-goal).

import type {
  ActiveWorkoutView,
  LoggedExercise,
  LoggedSet,
  LogWorkoutSessionInput,
  PushWorkoutPlanInput,
  WorkoutCompletionView,
  WorkoutLogView,
  WorkoutPlanView,
  WorkoutPushSource,
  WorkoutStatsView,
  WorkoutsSummaryBlock,
} from '@healthforge/shared/schemas';
import {
  addDays,
  bandMeanForce,
  bandSetVolume,
  bestSetByEpley,
  bestSetByReps,
  epley1RM,
  flattenWeek,
  planWeekIndex,
  sessionKey,
  todayKey,
  tonnage,
  weekCompletion,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { workoutLogs, workoutPlans } from '../../db/schema';
import { resolveStack } from '../equipment/service';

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
 * Push a workout block (FR-10). Archives the currently-active plan (preserved
 * in history) and inserts the new one, in one better-sqlite3 transaction —
 * the partial unique index is the hard one-active guarantee.
 */
export function pushWorkoutPlan(
  db: Db,
  input: PushWorkoutPlanInput,
  pushedBy: WorkoutPushSource,
): { plan: WorkoutPlanView; archived: WorkoutPlanView | null } {
  assertExerciseIds(db, input);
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

/** Every log row keyed by its planned-session identity, newest first. */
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

/** The current week's dated, done-flagged sessions + completion (the web view). */
export function activeWorkoutView(db: Db, today: string = todayKey()): ActiveWorkoutView {
  const plan = getActiveWorkoutPlan(db);
  if (plan === null) {
    return {
      plan: null,
      today,
      completion: { weekIndex: null, planned: 0, done: 0, pct: null },
      sessions: [],
    };
  }
  const weekIndex = planWeekIndex(plan.startDate, plan.weeks.length, today);
  if (weekIndex === null) {
    // before the first week or after the last — nothing is "current"
    return {
      plan,
      today,
      completion: { weekIndex: null, planned: 0, done: 0, pct: null },
      sessions: [],
    };
  }
  const logByKey = logsBySessionKey(db, plan.id);
  const doneKeys = new Set(logByKey.keys());
  const sessions = flattenWeek(plan, weekIndex, today, doneKeys, logByKey);
  const { planned, done, pct } = weekCompletion(sessions);
  const completion: WorkoutCompletionView = { weekIndex, planned, done, pct };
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
function snapshotBandSets(db: Db, exercises: LoggedExercise[]): LoggedExercise[] {
  return exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.map((set) => {
      // weight sets never carry snapshot fields — the server owns them,
      // so a client-sent value is dead data and is stripped (review F7)
      if (set.equipment == null) {
        const stripped = { ...set };
        delete (stripped as Partial<LoggedSet>).meanForceN;
        delete (stripped as Partial<LoggedSet>).volumeJ;
        return stripped;
      }
      const { bands, missingIds, unknownIds } = resolveStack(db, set.equipment.stack);
      const romMm = set.equipment.romMm;
      if (missingIds.length > 0 || unknownIds.length > 0 || bands.length === 0) {
        return { ...set, meanForceN: null, volumeJ: null };
      }
      return {
        ...set,
        meanForceN: bandMeanForce(bands, romMm),
        volumeJ: bandSetVolume(bands, romMm, set.reps),
      };
    }),
  }));
}

/** The part of a set the snapshot is a function of: the stack (which bands,
 * doubled or not), the sweep range, and the rep count. True = the incoming
 * set is the same measurement as the stored one, so its snapshot carries
 * over unchanged. */
function sameSnapshotBasis(
  stored: LoggedSet | undefined,
  incoming: LoggedSet,
): stored is LoggedSet {
  if (stored === undefined) return false;
  if (stored.equipment == null || incoming.equipment == null) return false;
  return (
    stored.reps === incoming.reps &&
    stored.kg === incoming.kg &&
    stored.equipment.romMm === incoming.equipment.romMm &&
    stored.equipment.stack.length === incoming.equipment.stack.length &&
    stored.equipment.stack.every(
      (item, i) =>
        incoming.equipment?.stack[i]?.equipmentId === item.equipmentId &&
        incoming.equipment?.stack[i]?.doubled === item.doubled,
    )
  );
}

/**
 * The replace path's half of the snapshot rule (review F2): a re-save of an
 * already-logged session — a note fix, a one-rep correction, the web happily
 * re-posting the whole session — must not re-derive band volumes against the
 * band's *current* spec. Sets whose stack/ROM/reps are unchanged keep their
 * stored meanForceN/volumeJ; only new or changed band sets re-snapshot.
 */
function preserveSnapshots(
  computed: LoggedExercise[],
  existing: LoggedExercise[],
): LoggedExercise[] {
  return computed.map((exercise, ei) => {
    // positions align only while the exercise list itself is unchanged —
    // a renamed/reordered exercise re-snapshots rather than borrowing
    const prior = existing[ei];
    if (prior?.name !== exercise.name) return exercise;
    return {
      ...exercise,
      sets: exercise.sets.map((set, si) => {
        const stored = prior.sets[si];
        if (sameSnapshotBasis(stored, set)) {
          return { ...set, meanForceN: stored.meanForceN, volumeJ: stored.volumeJ };
        }
        return set;
      }),
    };
  });
}
/**
 * Log a session (the guided log's write path). Rows against a planned session
 * upsert on (planId, weekIndex, sessionIndex) — a re-log replaces, so the
 * flow is retry-safe; free rows (no plan ref) always append.
 */
export function logWorkoutSession(db: Db, input: LogWorkoutSessionInput): WorkoutLogView {
  // band sets get their volume snapshots computed here, once — later
  // equipment edits never rewrite them (P18 snapshot rule)
  const exercises = snapshotBandSets(db, input.exercises);
  const hasPlanRef =
    input.planId !== null &&
    input.planId !== undefined &&
    input.weekIndex !== null &&
    input.sessionIndex !== null;

  if (hasPlanRef) {
    const plan = getWorkoutPlanById(db, input.planId as number);
    if (plan === null) {
      throw new TRPCError({ code: 'NOT_FOUND', message: `workout plan ${input.planId} not found` });
    }
    const session = plan.weeks[input.weekIndex as number]?.sessions[input.sessionIndex as number];
    if (session === undefined) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `plan ${plan.id} has no session at week ${input.weekIndex} index ${input.sessionIndex} — the guided log only logs real planned sessions`,
      });
    }
  }

  const now = new Date();
  if (hasPlanRef) {
    const existing = logRows(
      db,
      'plan_id = ? AND week_index = ? AND session_index = ?',
      [input.planId, input.weekIndex, input.sessionIndex],
      'created_at DESC',
      1,
    )[0];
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
          exercises: preserveSnapshots(exercises, existingSets),
          durationMin: input.durationMin ?? null,
          notes: input.notes ?? null,
          updatedAt: now,
        })
        .where(eq(workoutLogs.id, existing.id))
        .run();
      const replaced = logRows(db, 'id = ?', [existing.id], 'created_at DESC', 1)[0];
      if (replaced === undefined) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'workout log vanished after update',
        });
      }
      return rowToLog(replaced);
    }
  }

  const inserted = db
    .insert(workoutLogs)
    .values({
      date: input.date,
      planId: hasPlanRef ? (input.planId as number) : null,
      weekIndex: hasPlanRef ? (input.weekIndex as number) : null,
      sessionIndex: hasPlanRef ? (input.sessionIndex as number) : null,
      sessionTitle: input.sessionTitle,
      exercises,
      durationMin: input.durationMin ?? null,
      notes: input.notes ?? null,
    })
    .returning({ id: workoutLogs.id })
    .all();
  const newId = inserted[0]?.id;
  if (newId === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'workout log insert returned no row',
    });
  }
  const created = logRows(db, 'id = ?', [newId], 'created_at DESC', 1)[0];
  if (created === undefined) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'workout log vanished after insert',
    });
  }
  return rowToLog(created);
}

/** Recent logs, newest first — the history list under the charts. */
export function recentWorkoutLogs(db: Db, limit: number): WorkoutLogView[] {
  return logRows(db, '1=1', [], 'date DESC, created_at DESC', limit).map(rowToLog);
}

// ---- the stats assembly (volume per muscle group, e1RM per exercise) ----

interface ExerciseRow {
  id: number;
  name: string;
  muscle_groups: unknown;
}

function exerciseIndex(db: Db): {
  byId: Map<number, ExerciseRow>;
  byName: Map<string, ExerciseRow>;
} {
  const rows = db.$client
    .prepare('SELECT id, name, muscle_groups FROM exercises')
    .all() as ExerciseRow[];
  const byId = new Map<number, ExerciseRow>();
  const byName = new Map<string, ExerciseRow>();
  for (const row of rows) {
    byId.set(row.id, row);
    byName.set(row.name.toLowerCase(), row);
  }
  return { byId, byName };
}

function muscleGroupsOf(
  exercise: { name: string; exerciseId?: number | null | undefined },
  index: { byId: Map<number, ExerciseRow>; byName: Map<string, ExerciseRow> },
): string[] {
  if (exercise.exerciseId !== null && exercise.exerciseId !== undefined) {
    const row = index.byId.get(exercise.exerciseId);
    if (row !== undefined) {
      return parseJson<string[]>(row.muscle_groups, [], `exercise ${row.id}`);
    }
  }
  const named = index.byName.get(exercise.name.toLowerCase());
  if (named !== undefined) {
    return parseJson<string[]>(named.muscle_groups, [], `exercise ${named.id}`);
  }
  return ['other'];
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
  const volume = new Map<string, { volumeKg: number; setCount: number }>();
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
      for (const group of groups) {
        const bucket = volume.get(group) ?? { volumeKg: 0, setCount: 0 };
        bucket.volumeKg += exerciseTonnage;
        bucket.setCount += weightSets.length;
        volume.set(group, bucket);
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
    .map(([group, v]) => ({ group, volumeKg: v.volumeKg, setCount: v.setCount }))
    .sort((a, b) => b.volumeKg - a.volumeKg);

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
    repMaxes: series,
    bandVolume: bandVolumeSeries,
  };
}

// ---- the weekly summary's workouts block (FR-9 + FR-10) ----

/**
 * Completion for the plan week containing today — the same numbers the web
 * view and the MCP summary report. Summary-surface assembly only; nothing
 * here touches the engine's intake/weight inputs.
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
      note: notStarted
        ? `plan starts ${plan.startDate} — nothing due yet`
        : `plan ended (started ${plan.startDate}) — push the next block`,
    };
  }
  const logByKey = logsBySessionKey(db, plan.id);
  const sessions = flattenWeek(plan, weekIndex, today, new Set(logByKey.keys()), logByKey);
  const { planned, done, pct } = weekCompletion(sessions);
  return {
    planId: plan.id,
    planName,
    weekIndex,
    sessionsPlanned: planned,
    sessionsDone: done,
    completionPct: pct,
    note:
      planned === 0
        ? `no sessions due yet in week ${weekIndex + 1} of ${plan.weeks.length}`
        : `${done} of ${planned} sessions done in week ${weekIndex + 1} of ${plan.weeks.length}${
            pct !== null ? ` — ${pct}%` : ''
          }`,
  };
}

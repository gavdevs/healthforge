// The read side of the session tree (rebuild §5, §8.4; migration 0017/0018).
//
// Five questions, one module, all answered from the normalized tables and none
// of them from the JSON archive:
//
//   todayView()               what am I starting?      (Today, §5.1)
//   sessionByRef()            what is next?            (Session, §5.2)
//   sessionHistory()          what did I do?           (History receipts, §5.4)
//   lastPerformance()         last time I did this     (Set autofill / Exercise, §5.3)
//   exerciseHistoryFromSessions()  how is it trending  (Exercise chart, §5)
//
// The one rule every function here keeps, and the acceptance line for this
// card: a read returns null where the data is missing, never 0. A duration that
// was never recorded is null; a band set with no range of motion has no force
// and no work (null, with `forceBasis` naming what is missing); a session of
// bodyweight sets has no tonnage total rather than a confident 0 kg; a movement
// that was never performed has no last performance. Zero stays available for the
// things where zero is the measurement — a logged bodyweight set, a 0-rep
// attempt, a count of sets.
//
// Reads are bounded and grouped: one query per level of the tree for a batch of
// sessions, never a query per set.
//
// The legacy JSON reads (`service.ts`: lastExercisePerformance, exerciseHistory)
// keep working unchanged until W12 retires that path; these are their
// session-tree twins, and the shapes say so (`WorkoutLastPerformanceView` vs
// `LastPerformanceView`).

import {
  type BandAttachment,
  type BandOrientation,
  type DurationBasis,
  EXERCISE_HISTORY_UNITS,
  type ExerciseHistoryKind,
  type ExerciseHistoryPoint,
  type ExerciseHistoryView,
  type ExerciseSelector,
  type ForceBasis,
  type PlannedExercise,
  RECENT_PERFORMANCES_LIMIT,
  type WorkoutDoorView,
  type WorkoutExerciseView,
  type WorkoutHistoryFilter,
  type WorkoutHistoryInput,
  type WorkoutHistoryView,
  type WorkoutLastPerformanceView,
  type WorkoutNextSetView,
  type WorkoutPlanView,
  type WorkoutRecentPerformancesView,
  type WorkoutResumeView,
  type WorkoutSessionStatus,
  type WorkoutSessionTreeView,
  type WorkoutSetAttachmentView,
  type WorkoutSetBandView,
  type WorkoutSetForceView,
  type WorkoutSetState,
  type WorkoutSetView,
  type WorkoutTodayFirstView,
  type WorkoutTodayRecallView,
  type WorkoutTodaySetView,
  type WorkoutTodayView,
  type WorkoutTodayWorkView,
  type WorkoutWeekCellView,
} from '@healthforge/shared/schemas';
import {
  addDays,
  dateKeyToUtcMs,
  diffDays,
  epley1RM,
  estimatedDurationMin,
  MEASURED_DURATION_WINDOW,
  medianDurationMin,
  NEWTONS_PER_LBF,
  planSessionDate,
  planWeekIndex,
  todayKey,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';

import type { Db } from '../../db/client';
import { getActiveWorkoutPlan } from './service';

/** Row shape as better-sqlite3 hands it back: timestamps are epoch ms, not Dates. */
interface SessionRow {
  id: number;
  ref: string;
  date: string;
  plan_id: number | null;
  week_index: number | null;
  session_index: number | null;
  title: string;
  status: string;
  version: number;
  started_at: number | null;
  ended_at: number | null;
  duration_min: number | null;
  felt_rpe: number | null;
  notes: string | null;
  legacy_log_id: number | null;
  created_at: number;
}

interface ExerciseRow {
  id: number;
  session_id: number;
  position: number;
  exercise_id: number | null;
  name: string;
  target_sets: number | null;
  target_reps: string | null;
  target_load: string | null;
  target_rpe: number | null;
  notes: string | null;
}

interface SetRow {
  id: number;
  session_exercise_id: number;
  position: number;
  state: string;
  reps: number | null;
  kg: number | null;
  rir: number | null;
  rpe: number | null;
  doubled: number;
  orientation: string | null;
  spacers: number | null;
  platform_id: number | null;
  rope_loops: number | null;
  setup_variance: number;
  legacy_band_setup: string | null;
  cadence_down_s: number | null;
  cadence_pause_s: number | null;
  cadence_up_s: number | null;
  rom_mm: number | null;
  force_lo_n: number | null;
  force_hi_n: number | null;
  work_j: number | null;
  lambda_lo: number | null;
  lambda_hi: number | null;
  force_method: string | null;
  force_basis: string | null;
  computed_at: number | null;
}

interface BandRow {
  set_id: number;
  equipment_id: number;
  position: number;
}

interface AttachmentRow {
  set_id: number;
  position: number;
  attachment: string;
  equipment_id: number | null;
  label: string | null;
}

const SESSION_COLUMNS =
  'id, ref, date, plan_id, week_index, session_index, title, status, version, started_at, ended_at, ' +
  'duration_min, felt_rpe, notes, legacy_log_id, created_at';

const EXERCISE_COLUMNS =
  'id, session_id, position, exercise_id, name, target_sets, target_reps, target_load, target_rpe, notes';

const SET_COLUMNS =
  'id, session_exercise_id, position, state, reps, kg, rir, rpe, doubled, orientation, spacers, ' +
  'platform_id, rope_loops, setup_variance, legacy_band_setup, cadence_down_s, cadence_pause_s, ' +
  'cadence_up_s, rom_mm, force_lo_n, force_hi_n, work_j, lambda_lo, lambda_hi, force_method, ' +
  'force_basis, computed_at';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Page size for a History read when the caller names none. */
const HISTORY_PAGE = 20;

const OPEN_STATUSES = new Set(['active', 'paused']);
const STATUSES = new Set<WorkoutSessionStatus>(['active', 'paused', 'complete', 'abandoned']);
const SET_STATES = new Set<WorkoutSetState>(['pending', 'logged', 'skipped']);

function statusOf(value: string): WorkoutSessionStatus {
  // the column is constrained by the write path; an unknown value is read as
  // abandoned rather than guessed into a live session
  return STATUSES.has(value as WorkoutSessionStatus)
    ? (value as WorkoutSessionStatus)
    : 'abandoned';
}

function stateOf(value: string): WorkoutSetState {
  return SET_STATES.has(value as WorkoutSetState) ? (value as WorkoutSetState) : 'pending';
}

function basisOf(value: string | null): ForceBasis | null {
  if (value === 'complete' || value === 'rom_missing' || value === 'spec_missing') return value;
  if (value === 'model_missing') return value;
  return null;
}

// ---- equipment labels: a stack reads in the owner's words ------------------

function equipmentLabels(db: Db): Map<number, string> {
  const rows = db.$client.prepare('SELECT id, label FROM equipment').all() as Array<{
    id: number;
    label: string;
  }>;
  return new Map(rows.map((row) => [row.id, row.label]));
}

/** `door_anchor` → `door anchor`: the reading form, not the token. */
function attachmentWords(attachment: string): string {
  return attachment.replaceAll('_', ' ');
}

/**
 * A band set's load in words ("White band single", "Yellow + Red doubled"). The
 * doubling is the SET's, not a band's (0018 §13: the setup went up a level), so
 * one suffix describes the whole stack. Null when there is no stack — a mass set
 * has no band summary, and that is not a zero.
 */
function bandSummaryOf(bands: ReadonlyArray<WorkoutSetBandView>, doubled: boolean): string | null {
  if (bands.length === 0) return null;
  const names = bands.map((band) => band.label ?? `equipment ${band.equipmentId}`);
  return `${names.join(' + ')} ${doubled ? 'doubled' : 'single'}`;
}

/** `bar + door anchor` — the plural list, in reading order; null when empty. */
function attachmentSummaryOf(attachments: ReadonlyArray<WorkoutSetAttachmentView>): string | null {
  if (attachments.length === 0) return null;
  return attachments
    .map((row) =>
      row.attachment === 'other' ? (row.label ?? 'other') : attachmentWords(row.attachment),
    )
    .join(' + ');
}

// ---- row mapping -----------------------------------------------------------

function toForce(row: SetRow): WorkoutSetForceView | null {
  // A snapshot, shown only when it is whole: a stored interval with a hole in it
  // is a data fault, and it reads as "no estimate" (basis says the rest).
  if (row.force_lo_n === null || row.force_hi_n === null || row.work_j === null) return null;
  if (basisOf(row.force_basis) !== 'complete') return null;
  return {
    loN: row.force_lo_n,
    hiN: row.force_hi_n,
    workJ: row.work_j,
    lambdaLo: row.lambda_lo,
    lambdaHi: row.lambda_hi,
    method: row.force_method ?? 'unknown',
    computedAt: row.computed_at,
  };
}

function toSetView(
  row: SetRow,
  bands: ReadonlyArray<WorkoutSetBandView>,
  attachments: ReadonlyArray<WorkoutSetAttachmentView>,
): WorkoutSetView {
  const state = stateOf(row.state);
  const logged = state === 'logged';
  const setup = {
    doubled: row.doubled !== 0,
    orientation: row.orientation as WorkoutSetView['setup']['orientation'],
    spacers: row.spacers,
    platformId: row.platform_id,
    ropeLoops: row.rope_loops,
  };
  const cadenceRecorded =
    row.cadence_down_s !== null || row.cadence_pause_s !== null || row.cadence_up_s !== null;
  return {
    position: row.position,
    state,
    // actuals belong to a logged set only: a pending row carries no actuals and a
    // skipped set recorded nothing, so neither invents a reps value or a load
    reps: logged ? row.reps : null,
    kg: logged ? row.kg : null,
    rir: logged ? row.rir : null,
    rpe: logged ? row.rpe : null,
    romMm: row.rom_mm,
    cadence: cadenceRecorded
      ? { downS: row.cadence_down_s, pauseS: row.cadence_pause_s, upS: row.cadence_up_s }
      : null,
    setup,
    attachments: [...attachments],
    bands: [...bands],
    bandSummary: bandSummaryOf(bands, setup.doubled),
    attachmentSummary: attachmentSummaryOf(attachments),
    force: toForce(row),
    forceBasis: basisOf(row.force_basis),
    setupVariance: row.setup_variance !== 0,
    legacyBandSetup: row.legacy_band_setup,
  };
}

// ---- the tree ---------------------------------------------------------------

function inClause(values: ReadonlyArray<number>): { sql: string; params: number[] } {
  return { sql: values.map(() => '?').join(', '), params: [...values] };
}

function groupBy<T>(rows: ReadonlyArray<T>, key: (row: T) => number): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const row of rows) {
    const id = key(row);
    const bucket = map.get(id);
    if (bucket === undefined) map.set(id, [row]);
    else bucket.push(row);
  }
  return map;
}

/** `groupBy`, mapping each row to the value the caller wants to keep. */
function groupInto<TRow, TValue>(
  rows: ReadonlyArray<TRow>,
  key: (row: TRow) => number,
  value: (row: TRow) => TValue,
): Map<number, TValue[]> {
  const map = new Map<number, TValue[]>();
  for (const row of rows) {
    const id = key(row);
    const bucket = map.get(id);
    if (bucket === undefined) map.set(id, [value(row)]);
    else bucket.push(value(row));
  }
  return map;
}

/**
 * Assemble whole session trees for a batch of session rows. One query per level
 * — sessions are already in hand, so: exercises, sets, bands, attachments. A
 * session with no exercises comes back with `exercises: []` and `next: null`:
 * opened and nothing in it yet is a real state, not a fabricated zero.
 */
function loadTrees(db: Db, sessions: ReadonlyArray<SessionRow>): WorkoutSessionTreeView[] {
  if (sessions.length === 0) return [];
  const labels = equipmentLabels(db);
  const sessionIds = sessions.map((row) => row.id);
  const exerciseScope = inClause(sessionIds);
  const exerciseRows = db.$client
    .prepare(
      `SELECT ${EXERCISE_COLUMNS} FROM workout_session_exercises WHERE session_id IN (${exerciseScope.sql}) ORDER BY session_id, position`,
    )
    .all(...exerciseScope.params) as ExerciseRow[];
  const exercisesBySession = groupBy(exerciseRows, (row) => row.session_id);

  const setRows =
    exerciseRows.length === 0
      ? []
      : (db.$client
          .prepare(
            `SELECT ${SET_COLUMNS} FROM workout_sets WHERE session_exercise_id IN (${
              inClause(exerciseRows.map((row) => row.id)).sql
            }) ORDER BY session_exercise_id, position`,
          )
          .all(...exerciseRows.map((row) => row.id)) as SetRow[]);
  const setsByExercise = groupBy(setRows, (row) => row.session_exercise_id);

  const setIds = setRows.map((row) => row.id);
  const bandRows =
    setIds.length === 0
      ? []
      : (db.$client
          .prepare(
            `SELECT set_id, equipment_id, position FROM workout_set_bands WHERE set_id IN (${
              inClause(setIds).sql
            }) ORDER BY set_id, position`,
          )
          .all(...setIds) as BandRow[]);
  const bandsBySet = groupBy(bandRows, (row) => row.set_id);

  const attachmentRows =
    setIds.length === 0
      ? []
      : (db.$client
          .prepare(
            `SELECT set_id, position, attachment, equipment_id, label FROM workout_set_attachments WHERE set_id IN (${
              inClause(setIds).sql
            }) ORDER BY set_id, position`,
          )
          .all(...setIds) as AttachmentRow[]);
  const attachmentsBySet = groupBy(attachmentRows, (row) => row.set_id);

  const now = Date.now();
  return sessions.map((session) => {
    const exercises: WorkoutExerciseView[] = (exercisesBySession.get(session.id) ?? []).map(
      (exercise) => {
        const sets = (setsByExercise.get(exercise.id) ?? []).map((setRow) => {
          const bands = (bandsBySet.get(setRow.id) ?? []).map((band) => ({
            equipmentId: band.equipment_id,
            label: labels.get(band.equipment_id) ?? null,
            position: band.position,
          }));
          const attachments = (attachmentsBySet.get(setRow.id) ?? []).map((row) => ({
            attachment: row.attachment as BandAttachment,
            equipmentId: row.equipment_id,
            label: row.label,
            position: row.position,
          }));
          return toSetView(setRow, bands, attachments);
        });
        return {
          position: exercise.position,
          exerciseId: exercise.exercise_id,
          name: exercise.name,
          targetSets: exercise.target_sets,
          targetReps: exercise.target_reps,
          targetLoad: exercise.target_load,
          targetRpe: exercise.target_rpe,
          notes: exercise.notes,
          sets,
          setsLogged: sets.filter((set) => set.state === 'logged').length,
          setsTotal: sets.length,
        };
      },
    );

    const status = statusOf(session.status);
    const open = OPEN_STATUSES.has(status) && session.started_at !== null;

    // totals: null when nothing qualifies, because a total over no contribution
    // is not "0 work done", it is a number with no basis
    const contributing = exercises.flatMap((exercise) => exercise.sets);
    const logged = contributing.filter((set) => set.state === 'logged');
    const work = logged.reduce<number | null>((sum, set) => {
      if (set.force === null) return sum;
      return (sum ?? 0) + set.force.workJ;
    }, null);
    const tonnage = logged.reduce<number | null>((sum, set) => {
      if (set.kg === null || set.kg <= 0 || set.reps === null) return sum;
      return (sum ?? 0) + set.reps * set.kg;
    }, null);

    return {
      ref: session.ref,
      date: session.date,
      title: session.title,
      status,
      version: session.version,
      planId: session.plan_id,
      weekIndex: session.week_index,
      sessionIndex: session.session_index,
      startedAt: session.started_at,
      endedAt: session.ended_at,
      durationMin: session.duration_min,
      elapsedMin: open
        ? Math.max(0, Math.floor((now - (session.started_at ?? now)) / 60_000))
        : null,
      feltRpe: session.felt_rpe,
      notes: session.notes,
      legacy: session.legacy_log_id !== null,
      exercises,
      setsLogged: logged.length,
      setsTotal: contributing.length,
      next: nextSetOf(exercises),
      workJ: work,
      tonnageKg: tonnage,
    };
  });
}

/** The first set with nothing recorded on it, in exercise-then-set order. */
function nextSetOf(exercises: ReadonlyArray<WorkoutExerciseView>): WorkoutNextSetView | null {
  for (const exercise of exercises) {
    for (const set of exercise.sets) {
      if (set.state === 'pending') {
        return { exercisePosition: exercise.position, setPosition: set.position };
      }
    }
  }
  return null;
}

// ---- one session ------------------------------------------------------------

/**
 * One session by its `ref` — the resume read. Null when no session has that ref:
 * "this address is not a session" is a fact the caller needs, and an empty tree
 * with made-up zeroes would be a lie that looks like a session.
 */
export function sessionByRef(db: Db, ref: string): WorkoutSessionTreeView | null {
  const row = db.$client
    .prepare(`SELECT ${SESSION_COLUMNS} FROM workout_sessions WHERE ref = ?`)
    .get(ref) as SessionRow | undefined;
  if (row === undefined) return null;
  return loadTrees(db, [row])[0] ?? null;
}

// ---- history ----------------------------------------------------------------

/** Abandoned sessions are never History: a discarded session is not what you did. */
function historyWhere(filter: WorkoutHistoryFilter): string {
  if (filter === 'complete') return "status = 'complete'";
  if (filter === 'unfinished') return "status IN ('active', 'paused')";
  return "status <> 'abandoned'";
}

/**
 * The History screen: sessions newest first, each one a whole receipt (its
 * exercises, sets, stack and the stored estimate), plus how many sessions the
 * filter matches in total. `total` is a count, so 0 is the honest empty answer;
 * every measurement inside a row keeps its null.
 */
export function sessionHistory(db: Db, input: WorkoutHistoryInput = {}): WorkoutHistoryView {
  const filter: WorkoutHistoryFilter = input.filter ?? 'all';
  const limit = input.limit ?? HISTORY_PAGE;
  const where = historyWhere(filter);
  const rows = db.$client
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM workout_sessions WHERE ${where} ORDER BY date DESC, COALESCE(started_at, created_at) DESC, id DESC LIMIT ?`,
    )
    .all(limit) as SessionRow[];
  const total = (
    db.$client.prepare(`SELECT COUNT(*) AS n FROM workout_sessions WHERE ${where}`).get() as {
      n: number;
    }
  ).n;
  return { filter, rows: loadTrees(db, rows), total };
}

// ---- last performance -------------------------------------------------------

interface SelectorTarget {
  exerciseId: number | null;
  name: string;
}

/**
 * Resolve a selector against the library the way the legacy recall does: the id
 * is authoritative and the library's spelling is the display name; a name-only
 * selector takes the library row when the name matches one, else the caller's
 * own spelling. An unknown id is an error, not "never performed" — a typo must
 * not read as an absence of data.
 */
function resolveSelector(db: Db, selector: ExerciseSelector): SelectorTarget {
  if (selector.exerciseId != null) {
    const row = db.$client
      .prepare('SELECT id, name FROM exercises WHERE id = ?')
      .get(selector.exerciseId) as { id: number; name: string } | undefined;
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
  const trimmed = selector.name.trim();
  const named = db.$client
    .prepare('SELECT id, name FROM exercises WHERE lower(name) = lower(?) LIMIT 1')
    .get(trimmed) as { id: number; name: string } | undefined;
  return named === undefined
    ? { exerciseId: null, name: trimmed }
    : { exerciseId: named.id, name: named.name };
}

interface PerformanceRow {
  session_id: number;
  ref: string;
  date: string;
  title: string;
  exercise_position: number;
  exercise: string;
  set_id: number;
  set_position: number;
  state: string;
  reps: number;
  rir: number | null;
  rpe: number | null;
  kg: number | null;
  doubled: number;
  orientation: string | null;
  spacers: number | null;
  /** the sweep the set was recorded at, mm — the basis the next set remembers */
  rom_mm: number | null;
  force_lo_n: number | null;
  force_hi_n: number | null;
  work_j: number | null;
  lambda_lo: number | null;
  lambda_hi: number | null;
  force_method: string | null;
  force_basis: string | null;
  computed_at: number | null;
}

/**
 * Every logged set of one movement, newest session first. The id decides when
 * the selector has one (a name is never a fallback for a mismatched id); a
 * name-only selector matches the logged spelling, case-folded — the legacy fence.
 */
function performanceRows(db: Db, target: SelectorTarget): PerformanceRow[] {
  // the legacy fence exactly: when the selector carries an id the ids decide (a
  // name is never a fallback for a mismatched id); a name-only selector is
  // matched against the logged spelling, id-bearing rows included
  const match =
    target.exerciseId !== null
      ? { sql: 'se.exercise_id = ?', params: [target.exerciseId] as unknown[] }
      : {
          sql: 'lower(trim(se.name)) = lower(?)',
          params: [target.name] as unknown[],
        };
  return db.$client
    .prepare(
      `SELECT s.id AS session_id, s.ref AS ref, s.date AS date, s.title AS title,
              se.position AS exercise_position, se.name AS exercise,
              ws.id AS set_id, ws.position AS set_position, ws.state AS state,
              ws.reps AS reps, ws.rir AS rir, ws.rpe AS rpe, ws.kg AS kg, ws.doubled AS doubled,
              ws.orientation AS orientation, ws.spacers AS spacers, ws.rom_mm AS rom_mm,
              ws.force_lo_n AS force_lo_n, ws.force_hi_n AS force_hi_n, ws.work_j AS work_j,
              ws.lambda_lo AS lambda_lo, ws.lambda_hi AS lambda_hi,
              ws.force_method AS force_method, ws.force_basis AS force_basis,
              ws.computed_at AS computed_at
         FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned' AND ${match.sql}
        ORDER BY s.date DESC, COALESCE(s.started_at, s.created_at) DESC, s.id DESC,
                 se.position ASC, ws.position ASC`,
    )
    .all(...match.params) as PerformanceRow[];
}

/**
 * The set a recall takes from one session: the highest position that actually
 * happened, mirroring the legacy rule — a failed 0-rep top set is not the
 * performance to autofill, so it falls back to the last set with reps on it, and
 * only when every set was 0 reps does the top (missed) set stand.
 */
function recalledOf(rows: ReadonlyArray<PerformanceRow>): PerformanceRow | undefined {
  const performed = rows.filter((row) => row.reps > 0);
  const pool = performed.length > 0 ? performed : rows;
  let best: PerformanceRow | undefined;
  for (const row of pool) {
    if (best === undefined || row.set_position >= best.set_position) best = row;
  }
  return best;
}

function toPerformance(
  row: PerformanceRow,
  bands: ReadonlyArray<WorkoutSetBandView>,
): WorkoutLastPerformanceView {
  const doubled = row.doubled !== 0;
  const force =
    basisOf(row.force_basis) === 'complete' &&
    row.force_lo_n !== null &&
    row.force_hi_n !== null &&
    row.work_j !== null
      ? {
          loN: row.force_lo_n,
          hiN: row.force_hi_n,
          workJ: row.work_j,
          lambdaLo: row.lambda_lo,
          lambdaHi: row.lambda_hi,
          method: row.force_method ?? 'unknown',
          computedAt: row.computed_at,
        }
      : null;
  return {
    date: row.date,
    sessionRef: row.ref,
    title: row.title,
    exercisePosition: row.exercise_position,
    setPosition: row.set_position,
    reps: row.reps,
    rir: row.rir,
    rpe: row.rpe,
    // a band set's load is not a mass: kg stays null rather than borrowing one
    kg: bands.length > 0 ? null : row.kg,
    bandSummary: bandSummaryOf(bands, doubled),
    romMm: row.rom_mm,
    force,
    forceBasis: basisOf(row.force_basis),
  };
}

/**
 * The last few performances of one movement, one recalled set per session,
 * newest first — the Exercise screen's "last 5" and the read behind a single
 * "last time". An empty list means never performed; nothing is zero-filled.
 */
export function recentPerformances(
  db: Db,
  selector: ExerciseSelector,
  limit: number = RECENT_PERFORMANCES_LIMIT,
): WorkoutRecentPerformancesView {
  const target = resolveSelector(db, selector);
  const labels = equipmentLabels(db);
  const recalled = recalledRows(db, target, limit);
  const extras = setExtras(
    db,
    recalled.map((row) => row.set_id),
    labels,
  );
  return {
    exercise: { exerciseId: target.exerciseId, name: target.name },
    performances: recalled.map((row) => toPerformance(row, extras.bands.get(row.set_id) ?? [])),
  };
}

/**
 * One recalled set per session, newest session first, capped at `limit` — the
 * rule `recentPerformances`, `lastPerformance` and Today's next-up detail all
 * read through, so "last time" cannot mean two different sets on two screens.
 */
function recalledRows(db: Db, target: SelectorTarget, limit: number): PerformanceRow[] {
  const bySession = new Map<number, PerformanceRow[]>();
  for (const row of performanceRows(db, target)) {
    const bucket = bySession.get(row.session_id);
    if (bucket === undefined) bySession.set(row.session_id, [row]);
    else bucket.push(row);
  }
  const recalled: PerformanceRow[] = [];
  for (const rows of bySession.values()) {
    const pick = recalledOf(rows);
    if (pick !== undefined) recalled.push(pick);
    if (recalled.length >= limit) break;
  }
  return recalled;
}

/**
 * The stack and the attachments of a batch of sets, in reading order — one
 * query per table, never one per set. A set with no rows in either table simply
 * has no entry, which is not an empty stack.
 */
function setExtras(
  db: Db,
  setIds: ReadonlyArray<number>,
  labels: Map<number, string>,
): {
  bands: Map<number, WorkoutSetBandView[]>;
  attachments: Map<number, WorkoutSetAttachmentView[]>;
} {
  if (setIds.length === 0) return { bands: new Map(), attachments: new Map() };
  const scope = inClause(setIds);
  const bandRows = db.$client
    .prepare(
      `SELECT set_id, equipment_id, position FROM workout_set_bands WHERE set_id IN (${scope.sql}) ORDER BY set_id, position`,
    )
    .all(...scope.params) as BandRow[];
  const attachmentRows = db.$client
    .prepare(
      `SELECT set_id, position, attachment, equipment_id, label FROM workout_set_attachments WHERE set_id IN (${scope.sql}) ORDER BY set_id, position`,
    )
    .all(...scope.params) as AttachmentRow[];
  return {
    bands: groupInto(
      bandRows,
      (band) => band.set_id,
      (band) => ({
        equipmentId: band.equipment_id,
        label: labels.get(band.equipment_id) ?? null,
        position: band.position,
      }),
    ),
    attachments: groupInto(
      attachmentRows,
      (row) => row.set_id,
      (row) => ({
        attachment: row.attachment as BandAttachment,
        equipmentId: row.equipment_id,
        label: row.label,
        position: row.position,
      }),
    ),
  };
}

/**
 * The most recent performance of one movement — the "last time" strip and the
 * autofill source. Null means never performed.
 */
export function lastPerformance(
  db: Db,
  selector: ExerciseSelector,
): WorkoutLastPerformanceView | null {
  return recentPerformances(db, selector, 1).performances[0] ?? null;
}

// ---- exercise history -------------------------------------------------------

/** Date-keyed values as typed trend points; the unit comes from the kind. */
function trendPoints(
  byDate: ReadonlyMap<string, number>,
  kind: ExerciseHistoryKind,
): ExerciseHistoryPoint[] {
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, kind, value, unit: EXERCISE_HISTORY_UNITS[kind] }));
}

/**
 * One exercise's trend, read from the session tree and split by load kind so a
 * chart can never plot a joule on a kilogram axis:
 *   • mass — that day's best Epley e1RM, from logged sets with a positive mass;
 *   • band — Σ the stored modelled work of that day's band sets.
 * Neither series invents a number: a bodyweight set has no e1RM, a band set with
 * an incomplete basis stored no work and contributes nothing (its `forceBasis`
 * says why), and a movement never performed comes back with empty series.
 */
export function exerciseHistoryFromSessions(
  db: Db,
  selector: ExerciseSelector,
): ExerciseHistoryView {
  const target = resolveSelector(db, selector);
  // the legacy fence exactly: when the selector carries an id the ids decide (a
  // name is never a fallback for a mismatched id); a name-only selector is
  // matched against the logged spelling, id-bearing rows included
  const match =
    target.exerciseId !== null
      ? { sql: 'se.exercise_id = ?', params: [target.exerciseId] as unknown[] }
      : {
          sql: 'lower(trim(se.name)) = lower(?)',
          params: [target.name] as unknown[],
        };
  const rows = db.$client
    .prepare(
      `SELECT s.date AS date, ws.reps AS reps, ws.kg AS kg, ws.work_j AS work_j
         FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned' AND ${match.sql}
        ORDER BY s.date ASC, s.id ASC`,
    )
    .all(...match.params) as Array<{
    date: string;
    reps: number | null;
    kg: number | null;
    work_j: number | null;
  }>;

  const massByDate = new Map<string, number>();
  const bandByDate = new Map<string, number>();
  for (const row of rows) {
    if (row.work_j !== null) {
      bandByDate.set(row.date, (bandByDate.get(row.date) ?? 0) + row.work_j);
    }
    if (row.kg === null || row.kg <= 0 || row.reps === null || row.reps <= 0) continue;
    const e1rm = epley1RM(row.kg, row.reps);
    const prior = massByDate.get(row.date);
    if (prior === undefined || e1rm > prior) massByDate.set(row.date, e1rm);
  }

  const series = {
    mass: trendPoints(massByDate, 'mass'),
    band: trendPoints(bandByDate, 'band'),
  };
  const points = [...series.mass, ...series.band].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.kind === b.kind ? 0 : a.kind === 'mass' ? -1 : 1),
  );
  return { exercise: { exerciseId: target.exerciseId, name: target.name }, points, series };
}

// ---- today ------------------------------------------------------------------

/** The calendar week containing `date`, Monday first — the strip's own frame. */
function mondayOf(date: string): string {
  const weekday = new Date(dateKeyToUtcMs(date)).getUTCDay(); // 0 = Sunday
  const offsetFromMonday = (weekday + 6) % 7;
  return addDays(date, -offsetFromMonday);
}

function weekdayLabel(date: string): string {
  return WEEKDAYS[(new Date(dateKeyToUtcMs(date)).getUTCDay() + 6) % 7] ?? 'Mon';
}

/** The last few recorded durations of one kind of session, newest first. */
function durationSamples(db: Db, title: string): number[] {
  const rows = db.$client
    .prepare(
      `SELECT duration_min FROM workout_sessions
        WHERE status = 'complete' AND duration_min IS NOT NULL AND title = ?
        ORDER BY date DESC, COALESCE(started_at, created_at) DESC, id DESC
        LIMIT ?`,
    )
    .all(title, MEASURED_DURATION_WINDOW) as Array<{ duration_min: number }>;
  return rows.map((row) => row.duration_min);
}

/**
 * The honest duration for one door (§5.4): measured when the owner has at least
 * three recorded sessions of that kind, estimated from the prescription
 * otherwise, and null (an em dash) when there is no prescription to estimate
 * from either. Never a bare number, never a zero.
 */
function honestDuration(
  db: Db,
  title: string,
  sets: number | null,
): { durationMin: number | null; durationBasis: DurationBasis | null } {
  const measured = medianDurationMin(durationSamples(db, title));
  if (measured !== null) return { durationMin: measured, durationBasis: 'measured' };
  const estimated = estimatedDurationMin(sets);
  return {
    durationMin: estimated,
    durationBasis: estimated === null ? null : 'estimated',
  };
}

function openSessionRow(db: Db): SessionRow | undefined {
  return db.$client
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM workout_sessions
        WHERE status IN ('active', 'paused')
        ORDER BY COALESCE(started_at, updated_at) DESC, id DESC LIMIT 1`,
    )
    .get() as SessionRow | undefined;
}

function lastCompletedDate(db: Db): string | null {
  const row = db.$client
    .prepare("SELECT MAX(date) AS date FROM workout_sessions WHERE status = 'complete'")
    .get() as { date: string | null } | undefined;
  return row?.date ?? null;
}

function equipmentCounts(db: Db): { bands: number; plates: number; other: number } {
  const rows = db.$client
    .prepare('SELECT kind, COUNT(*) AS n FROM equipment GROUP BY kind')
    .all() as Array<{ kind: string; n: number }>;
  let bands = 0;
  let plates = 0;
  let other = 0;
  for (const row of rows) {
    if (row.kind === 'band') bands += row.n;
    else if (row.kind === 'plate') plates += row.n;
    else other += row.n;
  }
  return { bands, plates, other };
}

/**
 * Each band's rated ceiling in newtons — the force the model is calibrated to at
 * the manual's stretch limit. The published lbf rating wins (the v2 model is
 * calibrated so F(λ_hi) equals it); a band entered as a two-point spec falls back
 * to its own maximum. A band with neither has no ceiling, and a load index over
 * half a stack would be a guess, so the caller drops the index instead.
 */
function bandCeilingsN(db: Db): Map<number, number> {
  const rows = db.$client
    .prepare(`SELECT id, kind, max_force_n, rated_lbf_max FROM equipment WHERE kind = 'band'`)
    .all() as Array<{
    id: number;
    kind: string;
    max_force_n: number | null;
    rated_lbf_max: number | null;
  }>;
  const ceilings = new Map<number, number>();
  for (const row of rows) {
    if (row.rated_lbf_max !== null && row.rated_lbf_max > 0) {
      ceilings.set(row.id, row.rated_lbf_max * NEWTONS_PER_LBF);
    } else if (row.max_force_n !== null && row.max_force_n > 0) {
      ceilings.set(row.id, row.max_force_n);
    }
  }
  return ceilings;
}

/**
 * The band rows that appear in at least one logged set — "used", which is a
 * different fact from "owned": five bands on the wall and three of them in the
 * stack that actually got pulled.
 */
function equipmentUsed(db: Db): number {
  const row = db.$client
    .prepare(
      `SELECT COUNT(DISTINCT wsb.equipment_id) AS n
         FROM workout_set_bands wsb
         JOIN workout_sets ws ON ws.id = wsb.set_id
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned'`,
    )
    .get() as { n: number } | undefined;
  return row?.n ?? 0;
}

// ---- Today: sets, work, and the planned movement's own detail ---------------

/** One tree set as Today states it: the movement, the actuals, the setup. */
function todaySetView(exercise: WorkoutExerciseView, set: WorkoutSetView): WorkoutTodaySetView {
  return {
    position: set.position,
    exercisePosition: exercise.position,
    exercise: exercise.name,
    state: set.state,
    reps: set.reps,
    rir: set.rir,
    rpe: set.rpe,
    kg: set.kg,
    romMm: set.romMm,
    bands: set.bands.map((band) => band.label ?? `equipment ${band.equipmentId}`),
    orientation: set.setup.orientation,
    attachmentSummary: set.attachmentSummary,
    spacers: set.setup.spacers,
    doubled: set.setup.doubled,
    force: set.force,
    forceBasis: set.forceBasis,
  };
}

/** A recalled performance row's stored interval, whole or absent. */
function performanceForce(row: PerformanceRow): WorkoutSetForceView | null {
  if (basisOf(row.force_basis) !== 'complete') return null;
  if (row.force_lo_n === null || row.force_hi_n === null || row.work_j === null) return null;
  return {
    loN: row.force_lo_n,
    hiN: row.force_hi_n,
    workJ: row.work_j,
    lambdaLo: row.lambda_lo,
    lambdaHi: row.lambda_hi,
    method: row.force_method ?? 'unknown',
    computedAt: row.computed_at,
  };
}

/** One recalled set with its setup and its day — the "last:" line's source. */
function recallView(
  row: PerformanceRow,
  bands: ReadonlyArray<WorkoutSetBandView>,
  attachments: ReadonlyArray<WorkoutSetAttachmentView>,
): WorkoutTodayRecallView {
  const state = stateOf(row.state);
  const logged = state === 'logged';
  return {
    position: row.set_position,
    exercisePosition: row.exercise_position,
    exercise: row.exercise,
    state,
    reps: logged ? row.reps : null,
    rir: logged ? row.rir : null,
    rpe: logged ? row.rpe : null,
    kg: logged ? row.kg : null,
    romMm: row.rom_mm,
    bands: bands.map((band) => band.label ?? `equipment ${band.equipmentId}`),
    orientation: (row.orientation ?? null) as BandOrientation | null,
    attachmentSummary: attachmentSummaryOf(attachments),
    spacers: row.spacers,
    doubled: row.doubled !== 0,
    force: performanceForce(row),
    forceBasis: basisOf(row.force_basis),
    date: row.date,
    sessionRef: row.ref,
  };
}

/** The session Today's visible rows and accordions are about. */
function workSessionRow(db: Db, date: string): SessionRow | undefined {
  // the anchor day's own session first — an open one included, because that is
  // the work in progress; then the most recent session there is, so the rows
  // still carry values on a day with nothing logged yet
  const onDay = db.$client
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM workout_sessions
        WHERE date = ? AND status <> 'abandoned'
        ORDER BY COALESCE(started_at, created_at) DESC, id DESC LIMIT 1`,
    )
    .get(date) as SessionRow | undefined;
  if (onDay !== undefined) return onDay;
  return db.$client
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM workout_sessions
        WHERE status <> 'abandoned'
        ORDER BY date DESC, COALESCE(started_at, created_at) DESC, id DESC LIMIT 1`,
    )
    .get() as SessionRow | undefined;
}

/** Round to one decimal without the float dust (`Math.round(x*10)/10`). */
function oneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * The day's work, summarised for the visible rows and itemised for the
 * accordions. Every total is a sum over the logged band sets that have a stored
 * interval; with none, the total is null and the surface says so rather than
 * printing a confident zero.
 */
function todayWork(db: Db, date: string): WorkoutTodayWorkView | null {
  const row = workSessionRow(db, date);
  if (row === undefined) return null;
  const tree = loadTrees(db, [row])[0];
  if (tree === undefined) return null;

  const rated = bandCeilingsN(db);
  const allSets = tree.exercises.flatMap((exercise) => exercise.sets);
  const logged = allSets.filter((set) => set.state === 'logged');
  const withBands = logged.filter((set) => set.bands.length > 0);
  const estimated = withBands.filter((set) => set.force !== null);

  let workJ: number | null = null;
  let forceLoN: number | null = null;
  let forceHiN: number | null = null;
  let meanSum = 0;
  let ratedSum = 0;
  let ratedKnown = true;
  for (const set of estimated) {
    const force = set.force as WorkoutSetForceView;
    workJ = (workJ ?? 0) + force.workJ;
    meanSum += (force.loN + force.hiN) / 2;
    forceLoN = forceLoN === null ? force.loN : Math.min(forceLoN, force.loN);
    forceHiN = forceHiN === null ? force.hiN : Math.max(forceHiN, force.hiN);
    for (const band of set.bands) {
      const max = rated.get(band.equipmentId);
      if (max === undefined) {
        // a stack whose band row carries no spec has no ceiling to divide by; the
        // index is then null rather than computed from half a stack
        ratedKnown = false;
        continue;
      }
      ratedSum += max * (set.setup.doubled ? 2 : 1);
    }
  }
  const meanForceN = estimated.length === 0 ? null : meanSum / estimated.length;

  return {
    ref: tree.ref,
    date: tree.date,
    title: tree.title,
    status: tree.status,
    setsLogged: tree.setsLogged,
    setsTotal: tree.setsTotal,
    setsSkipped: allSets.filter((set) => set.state === 'skipped').length,
    setsWithBands: withBands.length,
    workJ,
    forceLoN,
    forceHiN,
    meanForceN,
    // the modelled load on felt effort's own 0–10 scale: the mean force as a
    // share of what the same stacks are rated to hold at full stretch
    loadIndex:
      ratedKnown && ratedSum > 0 && meanForceN !== null
        ? oneDecimal((10 * meanSum) / ratedSum)
        : null,
    feltRpe: tree.feltRpe,
    notes: tree.notes,
    sets: tree.exercises.flatMap((exercise) =>
      exercise.sets
        .filter((set) => set.state !== 'pending')
        .map((set) => todaySetView(exercise, set)),
    ),
  };
}

/** The movement a plan row names, resolved the way the recall reads resolve it. */
function movementTarget(db: Db, prescription: PlannedExercise): SelectorTarget {
  const id = prescription.exerciseId ?? null;
  if (id !== null) {
    // a plan may name a library id that has since been retired; the name is then
    // the honest match rather than a read that throws on Today's first paint
    const known = db.$client.prepare('SELECT id FROM exercises WHERE id = ?').get(id);
    if (known !== undefined) return resolveSelector(db, { exerciseId: id });
  }
  return resolveSelector(db, { name: prescription.name });
}

/** How many sessions performed this movement, and the best reps among them. */
function movementTotals(
  db: Db,
  target: SelectorTarget,
): { sessions: number; bestReps: number | null } {
  // the legacy fence exactly, as `performanceRows` draws it
  const match =
    target.exerciseId !== null
      ? { sql: 'se.exercise_id = ?', params: [target.exerciseId] as unknown[] }
      : { sql: 'lower(trim(se.name)) = lower(?)', params: [target.name] as unknown[] };
  const row = db.$client
    .prepare(
      `SELECT COUNT(DISTINCT s.id) AS sessions, MAX(ws.reps) AS best
         FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned' AND ${match.sql}`,
    )
    .get(...match.params) as { sessions: number; best: number | null };
  return { sessions: row.sessions, bestReps: row.best };
}

/**
 * The movement a planned session starts with: the prescription, its last
 * performance with the setup that produced it, and the few before it. Null-free
 * where the data allows it — `last` is null only when the movement was never
 * performed, and `bestReps` only then too.
 */
function movementDetail(
  db: Db,
  prescription: PlannedExercise,
  labels: Map<number, string>,
): WorkoutTodayFirstView {
  const target = movementTarget(db, prescription);
  const recalled = recalledRows(db, target, RECENT_PERFORMANCES_LIMIT);
  const extras = setExtras(
    db,
    recalled.map((row) => row.set_id),
    labels,
  );
  const recent = recalled.map((row) =>
    recallView(row, extras.bands.get(row.set_id) ?? [], extras.attachments.get(row.set_id) ?? []),
  );
  const totals = movementTotals(db, target);
  return {
    name: prescription.name,
    exerciseId: prescription.exerciseId ?? target.exerciseId,
    sets: prescription.sets,
    repTarget: prescription.repTarget,
    loadScheme: prescription.loadScheme ?? null,
    last: recent[0] ?? null,
    sessions: totals.sessions,
    bestReps: totals.bestReps,
    recent,
  };
}

/**
 * The most recent logged set anywhere — what door 01 offers to repeat, and the
 * only place a "last:" line on the smallest door can come from.
 */
function lastLoggedSet(db: Db, labels: Map<number, string>): WorkoutTodayRecallView | null {
  const row = db.$client
    .prepare(
      `SELECT s.id AS session_id, s.ref AS ref, s.date AS date, s.title AS title,
              se.position AS exercise_position, se.name AS exercise,
              ws.id AS set_id, ws.position AS set_position, ws.state AS state,
              ws.reps AS reps, ws.rir AS rir, ws.rpe AS rpe, ws.kg AS kg, ws.doubled AS doubled,
              ws.orientation AS orientation, ws.spacers AS spacers, ws.rom_mm AS rom_mm,
              ws.force_lo_n AS force_lo_n, ws.force_hi_n AS force_hi_n, ws.work_j AS work_j,
              ws.lambda_lo AS lambda_lo, ws.lambda_hi AS lambda_hi,
              ws.force_method AS force_method, ws.force_basis AS force_basis,
              ws.computed_at AS computed_at
         FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned'
        ORDER BY s.date DESC, COALESCE(s.started_at, s.created_at) DESC, s.id DESC,
                 se.position DESC, ws.position DESC
        LIMIT 1`,
    )
    .get() as PerformanceRow | undefined;
  if (row === undefined) return null;
  const extras = setExtras(db, [row.set_id], labels);
  return recallView(
    row,
    extras.bands.get(row.set_id) ?? [],
    extras.attachments.get(row.set_id) ?? [],
  );
}

/** The plan's session title on each day of a window, where the plan has one. */
function plannedTitles(
  plan: WorkoutPlanView | null,
  from: string,
  to: string,
): Map<string, string> {
  const titles = new Map<string, string>();
  if (plan === null) return titles;
  for (const [weekIndex, week] of plan.weeks.entries()) {
    for (const session of week.sessions) {
      const date = planSessionDate(plan.startDate, weekIndex, session.dayOffset);
      // first writer wins: a week that names the same day twice still reads once
      if (date >= from && date <= to && !titles.has(date)) titles.set(date, session.title);
    }
  }
  return titles;
}

/** The title of the session on record for each day of a window. */
function recordedTitles(db: Db, from: string, to: string): Map<string, string> {
  const rows = db.$client
    .prepare(
      `SELECT date, title FROM workout_sessions
        WHERE date BETWEEN ? AND ? AND status <> 'abandoned'
        ORDER BY date, COALESCE(started_at, created_at), id`,
    )
    .all(from, to) as Array<{ date: string; title: string }>;
  const titles = new Map<string, string>();
  for (const row of rows) if (!titles.has(row.date)) titles.set(row.date, row.title);
  return titles;
}

/**
 * Today (§5.1): information first. The plan's slot and the three doors — each
 * door carrying the movement it opens with, that movement's setup and the last
 * time it was done — the week strip with the plan's own titles, the day's band
 * work and effort as visible rows, the lapse line and the footer counts.
 *
 * Every duration is honest, every mark is a mark and not a verdict, every total
 * is null when nothing qualifies, and a screen with nothing in it says so with
 * `empty` rather than with zeroes. The if–then row is gone from the read as well
 * as from the surface (owner decision, 2026-12-14): the plan itself is the
 * promise, and the week strip already names the session on each day.
 */
export function todayView(db: Db, date: string = todayKey()): WorkoutTodayView {
  const plan = getActiveWorkoutPlan(db);
  const weekIndex = plan === null ? null : planWeekIndex(plan.startDate, plan.weeks.length, date);

  // the strip: Mon–Sun of the calendar week containing the anchor. A day with a
  // session is `recorded`, the anchor with nothing on it is `today`, anything
  // else is `nothing` — there is no "missed", by design (§9.1, §11)
  const weekStart = mondayOf(date);
  const weekEnd = addDays(weekStart, 6);
  const recorded = recordedTitles(db, weekStart, weekEnd);
  const planned = plannedTitles(plan, weekStart, weekEnd);
  const week: WorkoutWeekCellView[] = Array.from({ length: 7 }, (_, index) => {
    const cell = addDays(weekStart, index);
    return {
      date: cell,
      weekday: weekdayLabel(cell),
      state: recorded.has(cell) ? 'recorded' : cell === date ? 'today' : 'nothing',
      planned: planned.get(cell) ?? null,
      recorded: recorded.get(cell) ?? null,
    };
  });

  const lastTrained = lastCompletedDate(db);
  const daysSince = lastTrained === null ? null : diffDays(date, lastTrained);
  const lapse =
    lastTrained === null || daysSince === null || daysSince < 2
      ? null
      : { date: lastTrained, days: daysSince };

  const sessionCount = (
    db.$client
      .prepare("SELECT COUNT(*) AS n FROM workout_sessions WHERE status = 'complete'")
      .get() as { n: number }
  ).n;

  // The planned session this day belongs to: today's, else the week's next one —
  // and never a slot that already holds a live session. The write path allows one
  // non-abandoned session per plan slot, so offering an occupied slot would be an
  // invitation to a refused open. A finished day therefore moves the door on to
  // the week's next session, and with none left there is no planned door at all.
  const planWeek = plan === null || weekIndex === null ? undefined : plan.weeks[weekIndex];
  const occupied = new Set<string>();
  if (plan !== null) {
    const rows = db.$client
      .prepare(
        `SELECT week_index, session_index FROM workout_sessions
          WHERE plan_id = ? AND status <> 'abandoned'
            AND week_index IS NOT NULL AND session_index IS NOT NULL`,
      )
      .all(plan.id) as Array<{ week_index: number; session_index: number }>;
    for (const row of rows) occupied.add(`${row.week_index}:${row.session_index}`);
  }
  const plannedSession = (planWeek?.sessions ?? [])
    .map((session, sessionIndex) => ({
      session,
      sessionIndex,
      date: planSessionDate(plan?.startDate ?? date, weekIndex ?? 0, session.dayOffset),
    }))
    .filter(
      (entry) => entry.date >= date && !occupied.has(`${weekIndex ?? 0}:${entry.sessionIndex}`),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.sessionIndex - b.sessionIndex)[0];

  const doors: WorkoutDoorView[] = [];
  const open = openSessionRow(db);
  let resume: WorkoutResumeView | null = null;

  if (open === undefined) {
    const labels = equipmentLabels(db);

    // door 01 — one set, the smallest action, always first. Its "last:" line is
    // the last set actually logged, so the door offers a repeat rather than a name
    const oneSetDuration = honestDuration(db, 'One set', 1);
    doors.push({
      kind: 'one-set',
      title: 'One set',
      weekIndex: null,
      sessionIndex: null,
      exercises: 1,
      sets: 1,
      ...oneSetDuration,
      first: null,
      last: lastLoggedSet(db, labels),
    });

    if (plannedSession !== undefined) {
      const main = plannedSession.session.exercises.filter(
        (exercise) => exercise.role !== 'finisher',
      );
      const finisher = plannedSession.session.exercises.filter(
        (exercise) => exercise.role === 'finisher',
      );
      const sumSets = (exercises: ReadonlyArray<{ sets: number }>) =>
        exercises.reduce((total, exercise) => total + exercise.sets, 0);
      const firstOf = (exercises: ReadonlyArray<PlannedExercise>) =>
        exercises[0] === undefined ? null : movementDetail(db, exercises[0], labels);

      doors.push({
        kind: 'planned',
        title: plannedSession.session.title,
        weekIndex,
        sessionIndex: plannedSession.sessionIndex,
        exercises: main.length,
        sets: sumSets(main),
        ...honestDuration(db, plannedSession.session.title, sumSets(main)),
        first: firstOf(main),
        last: null,
      });

      // door 03 exists only when the plan itself splits off finisher work; a
      // plan that never says so gets no finisher door (§5.1, PlannedExercise.role)
      if (finisher.length > 0) {
        const title = `${plannedSession.session.title} + finisher`;
        doors.push({
          kind: 'finisher',
          title,
          weekIndex,
          sessionIndex: plannedSession.sessionIndex,
          exercises: plannedSession.session.exercises.length,
          sets: sumSets(plannedSession.session.exercises),
          // no logged session carries that title, so this is a prescription
          // estimate and says so rather than borrowing the plain door's median
          ...honestDuration(db, title, sumSets(plannedSession.session.exercises)),
          first: firstOf(finisher),
          last: null,
        });
      }
    }
  } else {
    const tree = loadTrees(db, [open])[0];
    if (tree !== null && tree !== undefined) {
      resume = {
        ref: tree.ref,
        title: tree.title,
        status: tree.status === 'paused' ? 'paused' : 'active',
        elapsedMin: tree.elapsedMin,
        setsLogged: tree.setsLogged,
        setsTotal: tree.setsTotal,
        next: tree.next,
      };
    }
  }

  return {
    date,
    plan:
      plan === null
        ? null
        : {
            id: plan.id,
            name: plan.name,
            weekIndex,
            weekLabel: weekIndex === null ? null : (planWeek?.label ?? null),
          },
    resume,
    doors,
    week,
    lapse,
    work: todayWork(db, date),
    sessionCount,
    lastSessionDate: lastTrained,
    equipment: { ...equipmentCounts(db), used: equipmentUsed(db) },
    empty: plan === null && sessionCount === 0,
  };
}

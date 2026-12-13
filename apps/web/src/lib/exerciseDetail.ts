// The exercise detail page's logic: setup history (only same-setup sets
// compare), the last five performances, the reps series inside one setup, the
// sessions a movement is planned in, and the two chart series that must never
// share an axis.

import type {
  ActiveWorkoutView,
  ExerciseHistoryView,
  LoggedExercise,
  LoggedSet,
  WorkoutLogView,
} from '@healthforge/shared/schemas';
import { formatNumber, kgToLb } from '@healthforge/shared/utils';

import { lbfLabel } from './imperial';
import { type LabelLookup, setupWords } from './workoutHistory';
import { estimatedMinutes, shortDateLabel } from './workoutToday';

/** Which movement a page is about: the library id when known, the name otherwise. */
export interface ExerciseRef {
  exerciseId: number | null;
  name: string;
}

function matches(exercise: LoggedExercise, ref: ExerciseRef): boolean {
  if (exercise.exerciseId != null && ref.exerciseId != null) {
    return exercise.exerciseId === ref.exerciseId;
  }
  return exercise.name.trim().toLowerCase() === ref.name.trim().toLowerCase();
}

function loggedFor(log: WorkoutLogView, ref: ExerciseRef): LoggedExercise | undefined {
  return log.exercises.find((exercise) => matches(exercise, ref));
}

export interface SetupGroup {
  /** the setup in the owner's words — the whole signature, spacers and range included */
  words: string;
  sets: number;
  /** the most recent date this setup was used */
  lastDate: string;
}

/**
 * Every setup the movement has been recorded with, most-used first. A change of
 * one spacer or two inches makes a new signature — the sets stop being
 * comparable until the same setup is repeated.
 */
export function setupHistory(
  logs: readonly WorkoutLogView[],
  ref: ExerciseRef,
  label: LabelLookup,
): SetupGroup[] {
  const groups = new Map<string, SetupGroup>();
  for (const log of logs) {
    const exercise = loggedFor(log, ref);
    if (exercise === undefined) continue;
    for (const set of exercise.sets) {
      const words = set.equipment != null ? setupWords(set.equipment, label) : massWords(set);
      const group = groups.get(words);
      if (group === undefined) {
        groups.set(words, { words, sets: 1, lastDate: log.date });
      } else {
        group.sets += 1;
        if (log.date > group.lastDate) group.lastDate = log.date;
      }
    }
  }
  return [...groups.values()].sort(
    (a, b) => b.sets - a.sets || b.lastDate.localeCompare(a.lastDate),
  );
}

function massWords(set: LoggedSet): string {
  if (set.kg === 0) return 'bodyweight · no load recorded';
  return `free weight · ${formatNumber(kgToLb(set.kg), 1)} lb`;
}

export interface PerformanceRow {
  date: string;
  dateLabel: string;
  setup: string;
  /** the top set's reps */
  reps: number;
  rir: string;
  /** mean band force of the top set, lbf — null on a mass set */
  meanLbf: string | null;
  /**
   * The work cell. Joules are band work only: a mass set says so instead of
   * borrowing the band copy, and a band set without a range/basis says the
   * estimate is unavailable rather than printing a zero.
   */
  work: string;
}

function topSet(sets: readonly LoggedSet[]): LoggedSet {
  return sets.reduce((best, set) => (set.reps > best.reps ? set : best), sets[0] as LoggedSet);
}

/** The last `limit` performances, newest first — a top set per session. */
export function lastPerformances(
  logs: readonly WorkoutLogView[],
  ref: ExerciseRef,
  label: LabelLookup,
  limit = 5,
): PerformanceRow[] {
  const rows: PerformanceRow[] = [];
  for (const log of logs) {
    const exercise = loggedFor(log, ref);
    if (exercise === undefined || exercise.sets.length === 0) continue;
    const best = topSet(exercise.sets);
    rows.push({
      date: log.date,
      dateLabel: shortDateLabel(log.date),
      setup: best.equipment != null ? setupWords(best.equipment, label) : massWords(best),
      reps: best.reps,
      rir: best.rir == null ? '—' : formatNumber(best.rir, 0),
      meanLbf: best.meanForceN == null ? null : lbfLabel(best.meanForceN),
      work:
        best.equipment != null
          ? best.volumeJ == null
            ? 'estimate unavailable — setup recorded'
            : `${formatNumber(Math.round(best.volumeJ), 0)} J`
          : '— mass set',
    });
    if (rows.length === limit) break;
  }
  return rows;
}

export interface RepsPoint {
  date: string;
  dateLabel: string;
  reps: number;
}

/**
 * Top-set reps for the movement's dominant setup only. A line drawn across two
 * different loads would be a lie, so the series is one setup signature.
 */
export function repsBySetup(
  logs: readonly WorkoutLogView[],
  ref: ExerciseRef,
  label: LabelLookup,
): { setupWords: string | null; points: RepsPoint[] } {
  const groups = setupHistory(logs, ref, label);
  const dominant = groups[0];
  if (dominant === undefined) return { setupWords: null, points: [] };
  const points: RepsPoint[] = [];
  for (const log of logs) {
    const exercise = loggedFor(log, ref);
    if (exercise === undefined || exercise.sets.length === 0) continue;
    const best = topSet(exercise.sets);
    const words = best.equipment != null ? setupWords(best.equipment, label) : massWords(best);
    if (words !== dominant.words) continue;
    points.push({ date: log.date, dateLabel: shortDateLabel(log.date), reps: best.reps });
  }
  return { setupWords: dominant.words, points: points.slice(0, 8).reverse() };
}

export interface ChapterSeries {
  /** mass points in pounds — Epley e1RM, converted at the edge */
  mass: { date: string; dateLabel: string; lbf: number }[];
  /** band work points in joules */
  band: { date: string; dateLabel: string; joules: number }[];
}

/** The two series a detail chart may plot — never on one axis, never summed. */
export function chapterSeries(history: ExerciseHistoryView | undefined): ChapterSeries {
  const mass = (history?.series.mass ?? []).map((point) => ({
    date: point.date,
    dateLabel: shortDateLabel(point.date),
    lbf: Math.round(kgToLb(point.value) * 10) / 10,
  }));
  const band = (history?.series.band ?? []).map((point) => ({
    date: point.date,
    dateLabel: shortDateLabel(point.date),
    joules: Math.round(point.value),
  }));
  return { mass, band };
}

export interface UsedInRow {
  title: string;
  sets: number;
  minutesLabel: string;
  sessionKey: string;
  /** how many planned sessions in the block carry this title */
  planned: number;
}

/** The planned sessions that use this movement, with their own set count. */
export function usedIn(view: ActiveWorkoutView | undefined, ref: ExerciseRef): UsedInRow[] {
  const rows = new Map<string, UsedInRow>();
  for (const session of view?.sessions ?? []) {
    const planned = session.exercises.filter((exercise) =>
      exercise.exerciseId != null && ref.exerciseId != null
        ? exercise.exerciseId === ref.exerciseId
        : exercise.name.trim().toLowerCase() === ref.name.trim().toLowerCase(),
    );
    if (planned.length === 0) continue;
    const sets = planned.reduce((sum, exercise) => sum + exercise.sets, 0);
    const existing = rows.get(session.title);
    if (existing === undefined) {
      rows.set(session.title, {
        title: session.title,
        sets,
        minutesLabel: `≈ ${estimatedMinutes(session)} min`,
        sessionKey: `${session.weekIndex}:${session.sessionIndex}`,
        planned: 1,
      });
    } else {
      existing.planned += 1;
    }
  }
  // one row per session title: the same session repeats every week of the block
  return [...rows.values()];
}

/** Whether any recorded set carried a range — without one there is no honest joule figure. */
export function hasRangeRecorded(logs: readonly WorkoutLogView[], ref: ExerciseRef): boolean {
  for (const log of logs) {
    const exercise = loggedFor(log, ref);
    if (exercise === undefined) continue;
    if (exercise.sets.some((set) => set.equipment?.romMm != null)) return true;
  }
  return false;
}

/** The safety line's trigger: a set logged with a plate under the bar. */
export function involvesPlate(logs: readonly WorkoutLogView[], ref: ExerciseRef): boolean {
  for (const log of logs) {
    const exercise = loggedFor(log, ref);
    if (exercise === undefined) continue;
    for (const set of exercise.sets) {
      for (const band of set.equipment?.stack ?? []) {
        if (band.attachment === 'plate') return true;
      }
    }
  }
  return false;
}

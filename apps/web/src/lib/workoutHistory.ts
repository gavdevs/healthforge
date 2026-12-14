// The History region's logic: sessions newest-first as receipts, the effort
// comparison with its columns kept apart, and session counts per completed
// week. A missing input renders as a labelled dash — never a zero, never a
// guess — and nothing here counts consecutive days or ranks a session.

import type {
  BandStack,
  EquipmentView,
  LoggedSet,
  WorkoutLogView,
} from '@healthforge/shared/schemas';
import { formatNumber, kgToLb } from '@healthforge/shared/utils';

import { addDaysKey, localToday } from './dates';
import { lbfLabel, mmToInches } from './imperial';
import { shortDateLabel } from './workoutToday';

/** How a receipt row's work column reads. */
export type WorkKind = 'joules' | 'mass' | 'missing' | 'none';

export interface ReceiptRow {
  exercise: string;
  exerciseId: number | null;
  /** the per-set setup in words, or the honest "not recorded" */
  setup: string;
  /** "12 · 11 · 10" */
  reps: string;
  /** "1 · 2 · 1", or "—" when no set recorded it */
  rir: string;
  /** the work column's text */
  work: string;
  workKind: WorkKind;
}

export interface SessionTypeChip {
  /** the stored session title; null is the "All" chip */
  title: string | null;
  label: string;
  count: number;
}

const ORIENTATION_WORDS: Record<string, string> = {
  longways: 'longways',
  shortways: 'shortways',
  unknown: 'orientation unknown',
  not_applicable: 'no orientation',
};

const ATTACHMENT_WORDS: Record<string, string> = {
  bar: 'bar',
  handle: 'handle',
  plate: 'plate',
  foot: 'foot',
  door_anchor: 'door anchor',
  rope: 'rope',
  other: 'other',
  unknown: 'attachment unknown',
  not_applicable: 'no attachment',
};

export type LabelLookup = (equipmentId: number) => string | null;

/** A lookup over the equipment list, tolerant of a band that was deleted since. */
export function labelLookup(equipment: readonly EquipmentView[]): LabelLookup {
  const byId = new Map(equipment.map((item) => [item.id, item.label]));
  return (equipmentId: number) => byId.get(equipmentId) ?? null;
}

/** "White single · longways · bar · 2 sp · 12 in" — every field as recorded. */
export function setupWords(equipment: BandStack, label: LabelLookup): string {
  const bands = equipment.stack.map((band) => {
    const name = label(band.equipmentId) ?? `band ${band.equipmentId}`;
    const parts = [name, band.doubled ? 'doubled' : 'single'];
    if (band.orientation != null && band.orientation !== 'not_applicable') {
      parts.push(ORIENTATION_WORDS[band.orientation] ?? band.orientation);
    }
    if (band.attachment != null && band.attachment !== 'not_applicable') {
      parts.push(ATTACHMENT_WORDS[band.attachment] ?? band.attachment);
    }
    const spacers = band.spacers ?? 0;
    if (band.spacers != null) parts.push(`${spacers} sp`);
    return parts.join(' · ');
  });
  const rom =
    equipment.romMm != null
      ? `${formatNumber(mmToInches(equipment.romMm), 1)} in`
      : 'range not recorded';
  return `${bands.join(' + ')} · ${rom}`;
}

/** A set's load in words: the stack's setup, or a mass in pounds. */
export function setLoadWords(set: LoggedSet, label: LabelLookup): string {
  if (set.equipment != null) return setupWords(set.equipment, label);
  if (set.kg === 0) return 'bodyweight · no load recorded';
  return `free weight · ${formatNumber(kgToLb(set.kg), 1)} lb`;
}

/** Band work for one log, joules, summed over sets that carry a computed volume. */
export function bandJoules(log: WorkoutLogView): number {
  let total = 0;
  for (const exercise of log.exercises) {
    for (const set of exercise.sets) {
      if (set.equipment != null) total += set.volumeJ ?? 0;
    }
  }
  return Math.round(total);
}

export function sessionSets(log: WorkoutLogView): number {
  return log.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0);
}

/** The receipts: one row per logged exercise, work columns kept apart by kind. */
export function receiptRows(log: WorkoutLogView, label: LabelLookup): ReceiptRow[] {
  return log.exercises.map((exercise) => {
    const first = exercise.sets[0];
    const setup =
      first === undefined
        ? 'not recorded'
        : exercise.sets.every((set) => sameSetup(set, first))
          ? setLoadWords(first, label)
          : exercise.sets.map((set) => setLoadWords(set, label)).join(' / ');

    const rirValues = exercise.sets.map((set) => set.rir);
    const rir = rirValues.every((value) => value == null)
      ? '—'
      : rirValues.map((value) => (value == null ? '—' : formatNumber(value, 0))).join(' · ');

    const bandSets = exercise.sets.filter((set) => set.equipment != null);
    const massSets = exercise.sets.filter((set) => set.equipment == null && set.kg > 0);

    let work: string;
    let workKind: WorkKind;
    if (bandSets.length > 0 && bandSets.every((set) => set.volumeJ != null)) {
      work = bandSets
        .map((set) => `${formatNumber(Math.round(set.volumeJ ?? 0), 0)} J`)
        .join(' · ');
      workKind = 'joules';
    } else if (bandSets.length > 0) {
      // the basis exists (a setup was recorded) but the force figure does not
      work = 'estimate unavailable — setup recorded';
      workKind = 'missing';
    } else if (massSets.length > 0) {
      work = 'mass set — see the mass chart';
      workKind = 'mass';
    } else {
      work = '—';
      workKind = 'none';
    }

    return {
      exercise: exercise.name,
      exerciseId: exercise.exerciseId ?? null,
      setup,
      reps: exercise.sets.map((set) => formatNumber(set.reps, 0)).join(' · '),
      rir,
      work,
      workKind,
    };
  });
}

function sameSetup(a: LoggedSet, b: LoggedSet): boolean {
  const key = (set: LoggedSet): string =>
    set.equipment == null
      ? `kg:${set.kg}`
      : `bands:${JSON.stringify(set.equipment.stack)}:${set.equipment.romMm ?? 'none'}`;
  return key(a) === key(b);
}

/** The filter chips: All plus one chip per stored session title. */
export function sessionTypeChips(logs: readonly WorkoutLogView[]): SessionTypeChip[] {
  const counts = new Map<string, number>();
  for (const log of logs) counts.set(log.sessionTitle, (counts.get(log.sessionTitle) ?? 0) + 1);
  return [
    { title: null, label: `All · ${logs.length}`, count: logs.length },
    ...[...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([title, count]) => ({ title, label: `${title} · ${count}`, count })),
  ];
}

export function filterLogs(
  logs: readonly WorkoutLogView[],
  title: string | null,
): WorkoutLogView[] {
  return title === null ? [...logs] : logs.filter((log) => log.sessionTitle === title);
}

export interface EffortRow {
  logId: number;
  date: string;
  /** mean RPE across the session's sets — the owner's own felt number, 0–10 */
  felt: number | null;
  /** our 0–100 strength estimate; null until the health archive read exists */
  strength: number | null;
  /** median HR from a matched phone session; null when none was matched */
  heartRate: number | null;
  /** the wearable's strain score; null when it did not export the day */
  strain: number | null;
  /** felt − strength/10; null while either input is missing */
  delta: number | null;
}

/**
 * The effort comparison rows. Felt is the session's mean RPE. The three
 * measured columns come from a matched phone session, which this build cannot
 * read yet — they stay null and every surface prints "—" beside an explanation,
 * because a missing input is not a zero and is never a "recovery" score.
 */
export function effortRows(logs: readonly WorkoutLogView[], limit = 6): EffortRow[] {
  return logs.slice(0, limit).map((log) => {
    const rpes = log.exercises.flatMap((exercise) =>
      exercise.sets.map((set) => set.rpe).filter((value): value is number => value != null),
    );
    const felt =
      rpes.length === 0 ? null : rpes.reduce((sum, value) => sum + value, 0) / rpes.length;
    return {
      logId: log.id,
      date: log.date,
      felt: felt === null ? null : Math.round(felt * 10) / 10,
      strength: null,
      heartRate: null,
      strain: null,
      delta: null,
    };
  });
}

export interface WeekCount {
  /** the completed week's Monday */
  weekStart: string;
  label: string;
  sessions: number;
}

/**
 * Sessions per completed week. The week in progress is not counted at all, so
 * an unfinished week can never look like a shortfall.
 */
export function weeklyCounts(
  logs: readonly WorkoutLogView[],
  today: string = localToday(),
  weeks = 6,
): WeekCount[] {
  const currentWeekStart = mondayOf(today);
  const buckets = new Map<string, number>();
  for (const log of logs) {
    const start = mondayOf(log.date);
    if (start >= currentWeekStart) continue; // this week is not counted until it ends
    buckets.set(start, (buckets.get(start) ?? 0) + 1);
  }
  const keys = [...buckets.keys()].sort().slice(-weeks);
  return keys.map((weekStart) => ({
    weekStart,
    label: shortDateLabel(weekStart),
    sessions: buckets.get(weekStart) ?? 0,
  }));
}

function mondayOf(key: string): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const day = new Date(y, m - 1, d).getDay();
  return addDaysKey(key, day === 0 ? -6 : 1 - day);
}

/** The history page's own counts — counts, not scores. */
export function historyTotals(logs: readonly WorkoutLogView[]) {
  const bandOnly = logs.filter(
    (log) => bandJoules(log) > 0 && log.exercises.every((e) => e.sets.every((s) => s.kg === 0)),
  ).length;
  return {
    sessions: logs.length,
    bandOnly,
    /** sessions carrying fewer logged sets than the plan asked for */
    partial: logs.filter((log) => log.notes != null && /partial/i.test(log.notes)).length,
    /** how many sessions carry an effort input at all */
    withEffort: logs.filter((log) =>
      log.exercises.some((exercise) => exercise.sets.some((set) => set.rpe != null)),
    ).length,
  };
}

/** A duration for a receipt's meta line. */
export function durationLabel(log: WorkoutLogView): string | null {
  return log.durationMin == null ? null : `${Math.round(log.durationMin)} min`;
}

/** Mean band force for one session, newtons — null when no set carries it. */
export function meanForce(log: WorkoutLogView): number | null {
  const values = log.exercises
    .flatMap((exercise) => exercise.sets.map((set) => set.meanForceN))
    .filter((value): value is number => value != null);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** A one-line lbf reading of a session's mean force, for the receipt. */
export function meanForceLabel(log: WorkoutLogView): string | null {
  const mean = meanForce(log);
  return mean === null ? null : lbfLabel(mean);
}

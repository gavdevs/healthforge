// Today's logic, as pure functions (plan §4B): the three doors — smallest
// first, the lapse stated once, the week drawn as a plan rather than a score,
// the if–then rows printed verbatim, and the band-work trend compared only
// with the owner's own previous sessions.
//
// Nothing here counts consecutive days, grades a week, or turns "no log yet"
// into a verdict: a planned day with nothing recorded is a gap, and it renders
// as a dash ("—"), never as the word some apps use.

import type {
  ActiveWorkoutView,
  LastPerformanceView,
  PlannedExercise,
  WorkoutLogView,
  WorkoutSessionView,
} from '@healthforge/shared/schemas';
import { formatNumber, kgToLb } from '@healthforge/shared/utils';

import { addDaysKey, localToday } from './dates';

/** Which door a visitor is choosing between. `finisher` needs a block that carries one. */
export type DoorKind = 'one-set' | 'session' | 'finisher' | 'rest-set';

export interface TodayDoor {
  /** the mockup's ordinal, as printed: '01' */
  n: string;
  kind: DoorKind;
  title: string;
  note: string;
  cta: string;
  /** honest, estimated minutes — never a promise */
  minutes: number;
  /** the only filled button on the page is door 01 */
  primary: boolean;
  /** `${weekIndex}:${sessionIndex}` when the door opens a planned session */
  sessionKey: string | null;
}

export type WeekCellState = 'recorded' | 'gap' | 'today' | 'ahead' | 'rest';

export interface WeekCell {
  date: string;
  /** Mon, Tue … */
  dayLabel: string;
  /** 7, 8 … */
  dayOfMonth: string;
  /** the session title, or `rest` */
  title: string;
  /** the duration line under the title; null for rest and gaps */
  durationLabel: string | null;
  state: WeekCellState;
}

export interface IfThenRow {
  date: string;
  /** "if Friday" — the stored session's own day, as a sentence opener */
  condition: string;
  /** the stored session title, verbatim */
  title: string;
  isToday: boolean;
}

export interface BandTrendPoint {
  date: string;
  joules: number;
  /** mean force across the session's band sets, newtons */
  meanForceN: number | null;
}

export interface BandTrend {
  points: BandTrendPoint[];
  totalJ: number;
  meanForceN: number | null;
  /** the most common setup signature in the window, in words */
  commonSetup: string | null;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

function dateParts(key: string): Date {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** Whole days from `from` to `to` on the local calendar. */
export function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/** "Wednesday 2 December" — the lapse line's one absolute date. */
export function longDateLabel(key: string): string {
  return dateParts(key).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

/** "2 Dec" — a table date. */
export function shortDateLabel(key: string): string {
  return dateParts(key).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function weekdayShort(key: string): string {
  return WEEKDAY_SHORT[dateParts(key).getDay()] as string;
}

export function weekdayLong(key: string): string {
  return WEEKDAY_LONG[dateParts(key).getDay()] as string;
}

/** Monday of the week containing `key` (the plan's own week grid starts Monday). */
export function weekStart(key: string): string {
  const day = dateParts(key).getDay(); // 0 = Sunday
  const back = day === 0 ? 6 : day - 1;
  return addDaysKey(key, -back);
}

export function totalSets(session: WorkoutSessionView): number {
  return session.exercises.reduce((sum, exercise) => sum + exercise.sets, 0);
}

function estimateMinutes(exercises: readonly PlannedExercise[]): number {
  const sets = exercises.reduce((sum, exercise) => sum + exercise.sets, 0);
  return Math.round(sets * 2.4 + exercises.length * 1.5);
}

/**
 * A planned session's honest duration: we store sets and exercises, not a
 * clock, so the number is an estimate and every surface that prints it says so.
 */
export function estimatedMinutes(session: WorkoutSessionView): number {
  return estimateMinutes(session.exercises);
}

/** The session planned for `today`, when the active block has one. */
export function todaysSession(
  view: ActiveWorkoutView | undefined,
  today: string = localToday(),
): WorkoutSessionView | null {
  const sessions = view?.sessions ?? [];
  return sessions.find((session) => session.date === today) ?? null;
}

/** The most recent session that actually carries a log — what "last trained" means. */
export function lastRecordedSession(
  view: ActiveWorkoutView | undefined,
): WorkoutSessionView | null {
  const sessions = (view?.sessions ?? []).filter((session) => session.done);
  return sessions.length === 0 ? null : (sessions[sessions.length - 1] as WorkoutSessionView);
}

/**
 * The lapse line: stated once, positively, and only when there is a real gap
 * (three days or more) so a normal rest day never reads as a warning.
 */
export function lapseNotice(
  logs: readonly WorkoutLogView[],
  today: string = localToday(),
): { days: number; date: string; label: string } | null {
  if (logs.length === 0) return null;
  const newest = logs.reduce(
    (latest, log) => (log.date > latest.date ? log : latest),
    logs[0] as WorkoutLogView,
  );
  const days = daysBetween(newest.date, today);
  if (days < 3) return null;
  return {
    days,
    date: newest.date,
    label: `Last trained ${days} days ago — ${longDateLabel(newest.date)}. Start with one set; the plan carries on from where it stopped.`,
  };
}

/** The setup a movement was last performed with, in the owner's units. */
export function lastPerformanceLine(last: LastPerformanceView | null): string | null {
  if (last === null) return null;
  const load =
    last.equipmentSummary !== null
      ? last.equipmentSummary
      : last.kg !== null
        ? `${formatNumber(kgToLb(last.kg))} lb`
        : null;
  const effort =
    last.rir !== null
      ? `RIR ${formatNumber(last.rir, 0)}`
      : last.rpe !== null
        ? `RPE ${formatNumber(last.rpe, 0)}`
        : null;
  const parts = [`${formatNumber(last.reps, 0)} reps`, load, effort].filter(
    (part): part is string => part !== null,
  );
  return `${parts.join(' · ')} on ${shortDateLabel(last.date)}`;
}

/**
 * The doors, smallest first. Door 01 is the only filled button on the page and
 * is always one set. Door 03 (plan + finisher) exists only when the block
 * carries a finisher — a block with none must not advertise one.
 */
export function buildDoors(args: {
  session: WorkoutSessionView | null;
  last: LastPerformanceView | null;
  onRestDay: boolean;
}): TodayDoor[] {
  const { session, last, onRestDay } = args;
  const remembered =
    last !== null
      ? `the setup is remembered from ${shortDateLabel(last.date)}`
      : 'pick the load on the set';

  if (session === null) {
    if (!onRestDay) {
      // no active block: sets still record, they just have no target
      return [
        {
          n: '01',
          kind: 'one-set',
          title: 'One set, no plan',
          note: 'Pick any movement from the library, log reps and effort. Records on its own.',
          cta: 'Start one set →',
          minutes: 3,
          primary: true,
          sessionKey: null,
        },
      ];
    }
    return [
      {
        n: '01',
        kind: 'rest-set',
        title: 'One set anyway',
        note: `Records with no plan attached and changes nothing about the next session. ${remembered}.`,
        cta: 'Start one set →',
        minutes: 3,
        primary: true,
        sessionKey: null,
      },
    ];
  }

  const first = session.exercises[0] as WorkoutSessionView['exercises'][number] | undefined;
  const firstTarget =
    first !== undefined ? `${first.name} · ${first.repTarget}` : 'the first movement';
  const main = session.exercises.filter((exercise) => !isFinisherExercise(exercise));
  const finisher = session.exercises.filter(isFinisherExercise);
  const mainSets = main.reduce((sum, exercise) => sum + exercise.sets, 0);
  const sessionKey = `${session.weekIndex}:${session.sessionIndex}`;

  const doors: TodayDoor[] = [
    {
      n: '01',
      kind: 'one-set',
      title: 'One set',
      // one full stop per sentence: lastPerformanceLine already ends the clause
      note: `${firstTarget}. ${last !== null ? `Last time: ${lastPerformanceLine(last)}` : remembered}.`,
      cta: 'Start one set →',
      minutes: 3,
      primary: true,
      sessionKey,
    },
    {
      n: '02',
      kind: 'session',
      title: 'Planned session',
      note: `${session.title} · ${main.length} exercises · ${mainSets} sets. Door 1 is the same session, stopped early.`,
      cta: 'Start session →',
      minutes: estimateMinutes(main),
      primary: false,
      sessionKey,
    },
  ];
  if (finisher.length > 0) {
    const finisherSets = finisher.reduce((sum, exercise) => sum + exercise.sets, 0);
    doors.push({
      n: '03',
      kind: 'finisher',
      title: 'Plan + finisher',
      note: `${session.title}, then ${finisher.map((exercise) => exercise.name).join(' + ')} · ${finisherSets} sets. The finisher is added at the end.`,
      cta: 'Start plan + finisher →',
      // the plan's own estimate plus the finisher's own work
      minutes: estimateMinutes(main) + estimateMinutes(finisher),
      primary: false,
      sessionKey,
    });
  }
  return doors;
}

/**
 * The plan's own finisher statement, with a name fallback for older plans.
 * The role wins both ways: an explicit `main` is main even when the name says
 * finisher, because the plan stating it is better evidence than a name.
 */
export function isFinisherExercise(exercise: Pick<PlannedExercise, 'name' | 'role'>): boolean {
  if (exercise.role === 'finisher') return true;
  if (exercise.role === 'main') return false;
  return /finisher/i.test(exercise.name);
}

/** Whether the block carries a finisher for this session. */
export function hasFinisher(session: WorkoutSessionView): boolean {
  return session.exercises.some(isFinisherExercise);
}

/** Monday-to-Sunday cells for the week containing `today`. */
export function weekCells(
  view: ActiveWorkoutView | undefined,
  today: string = localToday(),
): WeekCell[] {
  const start = weekStart(today);
  const byDate = new Map<string, WorkoutSessionView>();
  for (const session of view?.sessions ?? []) byDate.set(session.date, session);

  return Array.from({ length: 7 }, (_, index) => {
    const date = addDaysKey(start, index);
    const session = byDate.get(date);
    const base = {
      date,
      dayLabel: weekdayShort(date),
      dayOfMonth: String(dateParts(date).getDate()),
    };
    if (session === undefined) {
      return { ...base, title: 'rest', durationLabel: null, state: 'rest' as const };
    }
    const duration = `≈ ${estimatedMinutes(session)} min`;
    if (session.done) {
      return { ...base, title: session.title, durationLabel: duration, state: 'recorded' as const };
    }
    if (date === today) {
      return { ...base, title: session.title, durationLabel: duration, state: 'today' as const };
    }
    if (date > today) {
      return { ...base, title: session.title, durationLabel: duration, state: 'ahead' as const };
    }
    // a planned day with nothing recorded: a gap in the log, not a verdict
    return { ...base, title: session.title, durationLabel: null, state: 'gap' as const };
  });
}

/**
 * The if–then rows, as sentences. The block stores titles and day offsets, so
 * the condition half is the stored day and the consequence is the stored title,
 * printed exactly as stored — no rewording, no second plan.
 */
export function ifThenRows(
  view: ActiveWorkoutView | undefined,
  today: string = localToday(),
): IfThenRow[] {
  return (view?.sessions ?? [])
    .filter(
      (session) =>
        session.date >= weekStart(today) && session.date <= addDaysKey(weekStart(today), 6),
    )
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((session) => ({
      date: session.date,
      condition: `if ${weekdayLong(session.date)}`,
      title: session.title,
      isToday: session.date === today,
    }));
}

/** "Base 02 · week 2 of 4 · Upper A" for the page's own subtitle. */
export function planLine(
  view: ActiveWorkoutView | undefined,
  today: string = localToday(),
): string | null {
  const plan = view?.plan;
  if (plan == null) return null;
  const weekIndex = view?.completion.weekIndex;
  const week = weekIndex != null ? ` · week ${weekIndex + 1} of ${plan.weeks.length}` : '';
  const name = plan.name ?? `Block ${plan.id}`;
  const session = todaysSession(view, today);
  return `${name}${week}${session !== null ? ` · ${session.title}` : ''}`;
}

/**
 * Band work for the trailing sessions: joules are the only honest unit (there
 * is no imperial unit for work) and they never join a mass series.
 */
export function bandTrend(logs: readonly WorkoutLogView[], window = 6): BandTrend {
  const points: BandTrendPoint[] = [];
  for (const log of logs) {
    let joules = 0;
    let forceSum = 0;
    let forceSets = 0;
    for (const exercise of log.exercises) {
      for (const set of exercise.sets) {
        if (set.equipment == null) continue;
        joules += set.volumeJ ?? 0;
        if (set.meanForceN != null) {
          forceSum += set.meanForceN;
          forceSets += 1;
        }
      }
    }
    if (forceSets === 0 && joules === 0) continue;
    points.push({
      date: log.date,
      joules: Math.round(joules),
      meanForceN: forceSets === 0 ? null : forceSum / forceSets,
    });
  }
  const windowed = points.slice(0, window).reverse(); // newest-first in, oldest-left out
  const totalJ = windowed.reduce((sum, point) => sum + point.joules, 0);
  const forces = windowed
    .map((point) => point.meanForceN)
    .filter((value): value is number => value !== null);
  return {
    points: windowed,
    totalJ,
    meanForceN: forces.length === 0 ? null : forces.reduce((a, b) => a + b, 0) / forces.length,
    commonSetup: commonSetupLabel(logs),
  };
}

/** The setup most of the recent band sets share — "what makes two sessions comparable". */
export function commonSetupLabel(logs: readonly WorkoutLogView[]): string | null {
  const counts = new Map<string, number>();
  for (const log of logs.slice(0, 6)) {
    for (const exercise of log.exercises) {
      for (const set of exercise.sets) {
        if (set.equipment == null) continue;
        const doubled = set.equipment.stack.filter((band) => band.doubled).length;
        const spacers = set.equipment.stack.reduce((sum, band) => sum + (band.spacers ?? 0), 0);
        const rom =
          set.equipment.romMm != null
            ? `${Math.round(set.equipment.romMm / 25.4)} in`
            : 'range not recorded';
        const key = `${doubled > 0 ? 'doubled' : 'singled'} · ${set.equipment.stack.length} band${set.equipment.stack.length === 1 ? '' : 's'} · ${spacers} spacers · ${rom}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return best === undefined ? null : best[0];
}

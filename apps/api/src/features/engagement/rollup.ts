import type {
  EngagementRollup,
  EngagementWeek,
  SessionDoor,
  SessionEventKind,
} from '@healthforge/shared/schemas';
import { addDays, dateKeyToLocalMs, diffDays } from '@healthforge/shared/utils';

// The weekly rollup is pure so the acceptance week is a unit test, not an
// integration accident. A week is the local Monday `YYYY-MM-DD`; the last row
// is the week containing `now`, and rows run oldest first. Derived numbers
// with no basis are null, never 0: there is no "median of nothing".

/** The fields the rollup reads — a stored event view or a test fixture. */
export interface EngagementEventLike {
  at: number;
  kind: SessionEventKind;
  door?: SessionDoor | null | undefined;
  secondsToFirstSet?: number | null | undefined;
  setsPlanned?: number | null | undefined;
  setsCompleted?: number | null | undefined;
}

interface DayAgg {
  /** a set_logged landed on this local day — the session-start signal */
  started: boolean;
  /** the day's highest planned/completed set counts, only from set_logged */
  planned: number;
  completed: number;
  hasPlanned: boolean;
  finished: boolean;
}

interface WeekAgg {
  weekStart: string;
  appOpens: number;
  restartScreens: number;
  doorCounts: Record<SessionDoor, number>;
  days: Map<string, DayAgg>;
  secondsToFirstSet: number[];
  events: number;
}

const MS_PER_DAY = 86_400_000;

/** The local calendar key of an epoch-ms instant (the owner's own clock). */
function localDateKey(ms: number): string {
  const d = new Date(ms);
  const y = String(d.getFullYear()).padStart(4, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** The Monday of the local week containing `key`. */
function mondayOf(key: string): string {
  const weekday = new Date(dateKeyToLocalMs(key)).getDay(); // 0 = Sunday
  return addDays(key, -((weekday + 6) % 7));
}

function dayAgg(week: WeekAgg, day: string): DayAgg {
  let entry = week.days.get(day);
  if (entry === undefined) {
    entry = {
      started: false,
      planned: 0,
      completed: 0,
      hasPlanned: false,
      finished: false,
    };
    week.days.set(day, entry);
  }
  return entry;
}

/** Median of the numbered readings, rounded half-up; null when none exist. */
function medianSeconds(readings: number[]): number | null {
  if (readings.length === 0) return null;
  const sorted = [...readings].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return Math.round(sorted[middle] ?? 0);
  const low = sorted[middle - 1] ?? 0;
  const high = sorted[middle] ?? 0;
  return Math.round((low + high) / 2);
}

function weekRow(week: WeekAgg): EngagementWeek {
  let planned = 0;
  let completed = 0;
  let sessionStarts = 0;
  let abandonedAfterSetOne = 0;

  for (const day of week.days.values()) {
    if (day.started) sessionStarts += 1;
    // completion is per-day maximums: re-logging a session replaces counts,
    // it does not add them — only days that planned something count
    if (day.hasPlanned && day.planned > 0) {
      planned += day.planned;
      completed += day.completed;
    }
    // an abandonment is observed here, never inferred from a closed tab:
    // one set on the day's record and no session_finished that day
    if (day.completed === 1 && !day.finished) abandonedAfterSetOne += 1;
  }

  const ratio = planned > 0 ? Math.round((completed / planned) * 10_000) / 10_000 : null;

  return {
    weekStart: week.weekStart,
    appOpens: week.appOpens,
    restartScreens: week.restartScreens,
    doorCounts: week.doorCounts,
    sessionStarts,
    medianSecondsToFirstSet: medianSeconds(week.secondsToFirstSet),
    completionRatio: ratio,
    abandonedAfterSetOne,
    events: week.events,
  };
}

/**
 * Roll events up into `weeks` local Monday-anchored rows ending with the week
 * containing `now`. Events outside that span are ignored.
 */
export function rollupWeeks(
  events: readonly EngagementEventLike[],
  weeks: number,
  now: number,
): EngagementRollup {
  const currentMonday = mondayOf(localDateKey(now));
  const firstMonday = addDays(currentMonday, -(weeks - 1) * 7);

  const buckets: WeekAgg[] = Array.from({ length: weeks }, (_, index) => ({
    weekStart: addDays(firstMonday, index * 7),
    appOpens: 0,
    restartScreens: 0,
    doorCounts: { one_set: 0, planned: 0, plan_plus_finisher: 0 },
    days: new Map(),
    secondsToFirstSet: [],
    events: 0,
  }));

  for (const event of events) {
    if (!Number.isFinite(event.at) || event.at < 0) continue;
    const day = localDateKey(event.at);
    const index = Math.round(diffDays(mondayOf(day), firstMonday) / 7);
    if (index < 0 || index >= weeks) continue;
    const bucket = buckets[index];
    if (bucket === undefined) continue;

    bucket.events += 1;
    switch (event.kind) {
      case 'app_open':
        bucket.appOpens += 1;
        break;
      case 'restart_screen_shown':
        bucket.restartScreens += 1;
        break;
      case 'door_chosen':
        if (event.door != null) bucket.doorCounts[event.door] += 1;
        break;
      case 'set_logged': {
        const dayStats = dayAgg(bucket, day);
        dayStats.started = true;
        if (event.setsPlanned != null) {
          dayStats.hasPlanned = true;
          dayStats.planned = Math.max(dayStats.planned, event.setsPlanned);
        }
        if (event.setsCompleted != null) {
          dayStats.completed = Math.max(dayStats.completed, event.setsCompleted);
        }
        if (event.secondsToFirstSet != null) {
          bucket.secondsToFirstSet.push(event.secondsToFirstSet);
        }
        break;
      }
      case 'session_finished':
        dayAgg(bucket, day).finished = true;
        break;
      case 'session_abandoned':
        // recorded by a surface that observed it; the derived
        // abandonedAfterSetOne below still comes from the day's sets only
        break;
      default:
        break;
    }
  }

  const rows = buckets.map(weekRow);
  return {
    weeks: rows,
    totals: {
      events: rows.reduce((sum, row) => sum + row.events, 0),
      sessionStarts: rows.reduce((sum, row) => sum + row.sessionStarts, 0),
      abandonedAfterSetOne: rows.reduce((sum, row) => sum + row.abandonedAfterSetOne, 0),
    },
  };
}

/** Coarse query bound: no event older than the first shown week can matter. */
export function rollupWindowStart(weeks: number, now: number): number {
  return now - (weeks * 7 + 1) * MS_PER_DAY;
}

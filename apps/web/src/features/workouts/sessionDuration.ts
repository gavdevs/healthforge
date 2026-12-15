// "est. 18 min left" — the honest-duration rule (§5.4) on the session head.
//
// The rule has three states and no fourth:
//
//   1. measured  — n ≥ 3 recorded durations for this title: the median of the
//                  most recent ten, printed bare (`42 min left`);
//   2. estimated — fewer than three: sets × 2.5 min, to the nearest five, prefixed
//                  `est.`;
//   3. unknown   — no title history and no set count: the head prints the
//                  elapsed clock alone and claims nothing.
//
// The two functions it needs (`medianDurationMin`, `estimatedDurationMin`) live in
// `@healthforge/shared/utils` and are the ones the plan's own doors use, so the
// session head and Today's door cannot disagree about the same session.
//
// It is deliberately a *left* figure against a running clock, never a deadline:
// when the estimate has run out the honest answer is to stop printing it (§5.4:
// "never a countdown that ends in 'you are behind'").

import type { DurationBasis, WorkoutHistoryView } from '@healthforge/shared/schemas';
import {
  estimatedDurationMin,
  MEASURED_DURATION_WINDOW,
  medianDurationMin,
} from '@healthforge/shared/utils';

export interface TimeLeft {
  minutes: number;
  basis: DurationBasis;
}

/**
 * How long this kind of session takes, from the owner's own record.
 *
 * `history` is the session-tree history read, newest first; only completed
 * sessions with a recorded duration count, and only the most recent ten, which is
 * the window the median is defined over. A paused or abandoned session is not a
 * duration anyone measured to the end.
 */
export function sessionDuration(
  history: WorkoutHistoryView | undefined,
  title: string,
  setsTotal: number,
): TimeLeft | null {
  const recorded: number[] = [];
  for (const row of history?.rows ?? []) {
    if (row.title !== title) continue;
    if (row.status !== 'complete') continue;
    if (row.durationMin == null || !(row.durationMin > 0)) continue;
    recorded.push(row.durationMin);
    if (recorded.length >= MEASURED_DURATION_WINDOW) break;
  }
  const measured = medianDurationMin(recorded);
  if (measured !== null) return { minutes: measured, basis: 'measured' };
  const estimated = estimatedDurationMin(setsTotal > 0 ? setsTotal : null);
  if (estimated !== null) return { minutes: estimated, basis: 'estimated' };
  return null;
}

/**
 * The minutes still to go, or null when the clock has already passed the figure —
 * at which point the head shows the elapsed time and nothing else, because there
 * is nothing honest left to promise.
 */
export function minutesRemaining(total: TimeLeft | null, elapsedMin: number): TimeLeft | null {
  if (total === null) return null;
  const left = Math.round(total.minutes - elapsedMin);
  if (left <= 0) return null;
  return { minutes: left, basis: total.basis };
}

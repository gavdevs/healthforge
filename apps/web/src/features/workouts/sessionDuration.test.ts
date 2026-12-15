import type { WorkoutHistoryView, WorkoutSessionTreeView } from '@healthforge/shared/schemas';
import { describe, expect, it } from 'vitest';

import { sessionTree } from './__fixtures__/session';
import { minutesRemaining, sessionDuration } from './sessionDuration';

/**
 * The honest-duration rule on the session head (§5.4): measured at three or more
 * recorded durations, `est.` below that, and nothing at all when there is no basis.
 */
function completed(overrides: Partial<WorkoutSessionTreeView> = {}): WorkoutSessionTreeView {
  return sessionTree({ status: 'complete', durationMin: 42, ...overrides });
}

function history(rows: WorkoutSessionTreeView[]): WorkoutHistoryView {
  return { filter: 'complete', rows, total: rows.length };
}

describe('how long this kind of session takes', () => {
  it('prints a measured median once three recorded durations exist', () => {
    const view = history([
      completed({ durationMin: 40 }),
      completed({ durationMin: 42 }),
      completed({ durationMin: 50 }),
    ]);
    expect(sessionDuration(view, 'Upper A', 18)).toEqual({ minutes: 42, basis: 'measured' });
  });

  it('falls back to est. below three — never a bare number', () => {
    const view = history([completed({ durationMin: 40 }), completed({ durationMin: 50 })]);
    // 18 sets × 2.5 min = 45, rounded to five
    expect(sessionDuration(view, 'Upper A', 18)).toEqual({ minutes: 45, basis: 'estimated' });
  });

  it('claims nothing at all when there is no history and no set count', () => {
    expect(sessionDuration(history([]), 'Upper A', 0)).toBeNull();
    expect(sessionDuration(undefined, 'Upper A', 0)).toBeNull();
  });

  it('counts only completed sessions of this title with a recorded duration', () => {
    const view = history([
      completed({ durationMin: 30 }),
      completed({ durationMin: 34 }),
      completed({ durationMin: 38 }),
      // a different title, an open session and an unfinished receipt are not a duration
      completed({ title: 'Lower A', durationMin: 200 }),
      sessionTree({ status: 'active', durationMin: null }),
      sessionTree({ status: 'complete', durationMin: null }),
    ]);
    expect(sessionDuration(view, 'Upper A', 9)).toEqual({ minutes: 34, basis: 'measured' });
  });

  it('uses only the most recent ten durations, not every session ever', () => {
    const rows = [
      ...Array.from({ length: 10 }, () => completed({ durationMin: 30 })),
      completed({ durationMin: 120 }),
    ];
    expect(sessionDuration(history(rows), 'Upper A', 9)).toEqual({
      minutes: 30,
      basis: 'measured',
    });
  });
});

describe('the minutes still to go', () => {
  it('subtracts the elapsed minutes from the honest figure', () => {
    expect(minutesRemaining({ minutes: 42, basis: 'measured' }, 24)).toEqual({
      minutes: 18,
      basis: 'measured',
    });
  });

  it('says nothing once the estimate has run out — no countdown, no verdict', () => {
    expect(minutesRemaining({ minutes: 42, basis: 'measured' }, 42)).toBeNull();
    expect(minutesRemaining({ minutes: 42, basis: 'measured' }, 60)).toBeNull();
    expect(minutesRemaining(null, 10)).toBeNull();
  });
});

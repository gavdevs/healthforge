// The local engagement event contract: what a client may report and what the
// rollup input bounds are. There is no PII surface to test — a long `device`
// label is the only identifier the schema accepts, and `door` may not ride
// along with a kind that did not observe a door choice.

import { describe, expect, it } from 'vitest';

import {
  EngagementRollupInputSchema,
  EngagementRollupSchema,
  SessionEventSchema,
} from './engagement';

const BASE = { device: 'web', at: 1_765_468_800_000, kind: 'app_open' } as const;

describe('session events', () => {
  it('accepts an app open and a door choice on its own kind', () => {
    expect(SessionEventSchema.safeParse(BASE).success).toBe(true);
    expect(
      SessionEventSchema.safeParse({ ...BASE, kind: 'door_chosen', door: 'one_set' }).success,
    ).toBe(true);
  });

  it('refuses a door on a kind that did not observe one', () => {
    const parsed = SessionEventSchema.safeParse({ ...BASE, door: 'planned' });
    expect(parsed.success).toBe(false);
    expect(parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'))).toContain(
      'door',
    );
  });

  it('refuses an unknown kind and a device label longer than the contract', () => {
    expect(SessionEventSchema.safeParse({ ...BASE, kind: 'streak_broken' }).success).toBe(false);
    expect(SessionEventSchema.safeParse({ ...BASE, device: 'x'.repeat(17) }).success).toBe(false);
    expect(SessionEventSchema.safeParse({ ...BASE, device: 'x'.repeat(16) }).success).toBe(true);
  });

  it('treats absent and null seconds-to-first-set alike, and refuses a negative', () => {
    expect(SessionEventSchema.safeParse({ ...BASE, kind: 'set_logged' }).success).toBe(true);
    expect(
      SessionEventSchema.safeParse({ ...BASE, kind: 'set_logged', secondsToFirstSet: null })
        .success,
    ).toBe(true);
    expect(
      SessionEventSchema.safeParse({ ...BASE, kind: 'set_logged', secondsToFirstSet: 0 }).success,
    ).toBe(true);
    expect(
      SessionEventSchema.safeParse({ ...BASE, kind: 'set_logged', secondsToFirstSet: -1 }).success,
    ).toBe(false);
  });

  it('refuses a fractional or negative clock and out-of-range set counts', () => {
    expect(SessionEventSchema.safeParse({ ...BASE, at: 1.5 }).success).toBe(false);
    expect(SessionEventSchema.safeParse({ ...BASE, at: -1 }).success).toBe(false);
    expect(SessionEventSchema.safeParse({ ...BASE, setsPlanned: 101 }).success).toBe(false);
    expect(SessionEventSchema.safeParse({ ...BASE, setsCompleted: -1 }).success).toBe(false);
  });
});

describe('the rollup contract', () => {
  it('defaults to eight weeks and bounds the request to 1–26', () => {
    expect(EngagementRollupInputSchema.parse({})).toEqual({ weeks: 8 });
    expect(EngagementRollupInputSchema.safeParse({ weeks: 0 }).success).toBe(false);
    expect(EngagementRollupInputSchema.safeParse({ weeks: 27 }).success).toBe(false);
    expect(EngagementRollupInputSchema.parse({ weeks: 26 })).toEqual({ weeks: 26 });
  });

  it('describes a week and its totals', () => {
    const rollup = {
      weeks: [
        {
          weekStart: '2026-08-10',
          appOpens: 2,
          restartScreens: 1,
          doorCounts: { one_set: 1, planned: 1, plan_plus_finisher: 1 },
          sessionStarts: 3,
          medianSecondsToFirstSet: 41,
          completionRatio: 0.6667,
          abandonedAfterSetOne: 1,
          events: 13,
        },
      ],
      totals: { events: 13, sessionStarts: 3, abandonedAfterSetOne: 1 },
    };
    expect(EngagementRollupSchema.parse(rollup)).toEqual(rollup);
  });
});

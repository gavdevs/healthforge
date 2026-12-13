// The local engagement surface against an in-memory database: a replay stores
// one row, the acceptance week rolls up to the proposal's numbers, a week with
// no numbered readings has a null median, and the curl export
// (GET ?weeks=N without tRPC's input encoding) answers the same rows.

import type { EngagementWeek, SessionEvent } from '@healthforge/shared/schemas';
import { SessionEventSchema } from '@healthforge/shared/schemas';
import { dateKeyToLocalMs } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createDb, type Db, migrateDb } from '../../db/client';
import { createFoodApi } from '../foodapi';
import { type EngagementEventLike, rollupWeeks } from './rollup';
import { recordEvent } from './service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

/** an offline food API — the engagement tests never call it */
function offlineFoodApi() {
  return createFoodApi({
    env: {
      USDA_API_KEY: '',
      OFF_BASE: 'http://127.0.0.1:9',
      OFF_FALLBACK_BASE: 'http://127.0.0.1:9',
    },
    doh: { resolve: async () => null, cachedFor: () => undefined },
  });
}

/** an instant on a local calendar day, plus a minute offset */
function at(day: string, minutes: number): number {
  return dateKeyToLocalMs(day) + minutes * 60_000;
}

const MONDAY = '2026-08-10';
const TUESDAY = '2026-08-11';
const WEDNESDAY = '2026-08-12';
const NOW = dateKeyToLocalMs('2026-08-13') + 12 * 3_600_000;

/** the proposal's three-door week: one set, abandoned planned, full finisher */
function acceptanceWeek(): EngagementEventLike[] {
  const events: EngagementEventLike[] = [
    // day one: the one-set door, finished
    { at: at(MONDAY, 8), kind: 'door_chosen', door: 'one_set' },
    {
      at: at(MONDAY, 9),
      kind: 'set_logged',
      secondsToFirstSet: 41,
      setsPlanned: 1,
      setsCompleted: 1,
    },
    { at: at(MONDAY, 9), kind: 'session_finished' },

    // day two: planned 5, one set, no finish
    { at: at(TUESDAY, 8), kind: 'door_chosen', door: 'planned' },
    {
      at: at(TUESDAY, 9),
      kind: 'set_logged',
      secondsToFirstSet: 95,
      setsPlanned: 5,
      setsCompleted: 1,
    },

    // day three: plan + finisher, all six sets, finished
    { at: at(WEDNESDAY, 8), kind: 'door_chosen', door: 'plan_plus_finisher' },
    {
      at: at(WEDNESDAY, 9),
      kind: 'set_logged',
      secondsToFirstSet: 30,
      setsPlanned: 6,
      setsCompleted: 1,
    },
    { at: at(WEDNESDAY, 10), kind: 'set_logged', setsPlanned: 6, setsCompleted: 2 },
    { at: at(WEDNESDAY, 11), kind: 'set_logged', setsPlanned: 6, setsCompleted: 3 },
    { at: at(WEDNESDAY, 12), kind: 'set_logged', setsPlanned: 6, setsCompleted: 4 },
    { at: at(WEDNESDAY, 13), kind: 'set_logged', setsPlanned: 6, setsCompleted: 5 },
    { at: at(WEDNESDAY, 14), kind: 'set_logged', setsPlanned: 6, setsCompleted: 6 },
    { at: at(WEDNESDAY, 15), kind: 'session_finished' },
  ];
  return events;
}

function event(overrides: Partial<SessionEvent> = {}): SessionEvent {
  return { device: 'web', at: at(MONDAY, 8), kind: 'app_open', ...overrides };
}

describe('engagement events', () => {
  let db: Db;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });

  it('stores a replayed (device, at, kind) once and answers duplicate', async () => {
    const input = event();
    const first = await recordEvent(db, input);
    expect(first).toMatchObject({ recorded: true, duplicate: false });
    expect(first.id).toEqual(expect.any(Number));

    const second = await recordEvent(db, input);
    expect(second).toMatchObject({ recorded: false, duplicate: true, id: null });

    const count = db.$client.prepare('SELECT COUNT(*) AS c FROM engagement_events').get() as {
      c: number;
    };
    expect(count.c).toBe(1);
  });

  it('rolls the acceptance week into the proposal numbers', () => {
    const rollup = rollupWeeks(acceptanceWeek(), 1, NOW);
    expect(rollup.weeks).toHaveLength(1);
    const week = rollup.weeks[0] as EngagementWeek;
    expect(week.weekStart).toBe(MONDAY);
    expect(week.doorCounts).toEqual({ one_set: 1, planned: 1, plan_plus_finisher: 1 });
    expect(week.sessionStarts).toBe(3);
    expect(week.medianSecondsToFirstSet).toBe(41);
    expect(week.completionRatio).toBe(0.6667);
    expect(week.abandonedAfterSetOne).toBe(1);
    expect(week.events).toBe(13);
    expect(rollup.totals).toEqual({ events: 13, sessionStarts: 3, abandonedAfterSetOne: 1 });
  });

  it('leaves the median null when every set_logged event carries no reading', () => {
    const rollup = rollupWeeks(
      [
        { at: at(MONDAY, 8), kind: 'set_logged', setsPlanned: 2, setsCompleted: 1 },
        { at: at(MONDAY, 9), kind: 'set_logged', setsPlanned: 2, setsCompleted: 2 },
      ],
      1,
      NOW,
    );
    expect(rollup.weeks[0]?.medianSecondsToFirstSet).toBeNull();
    expect(rollup.weeks[0]?.sessionStarts).toBe(1);
  });

  it('refuses a door on a kind that did not choose one', () => {
    expect(SessionEventSchema.safeParse(event({ door: 'planned' })).success).toBe(false);
    expect(
      SessionEventSchema.safeParse(event({ kind: 'door_chosen', door: 'planned' })).success,
    ).toBe(true);
  });

  describe('the curl export', () => {
    let app: Hono;

    beforeEach(() => {
      app = buildApp(db, {
        foodApi: offlineFoodApi(),
        packs: null,
        profile: 'full',
        syncToken: null,
      });
    });

    async function rollupBody(path: string): Promise<{ weeks: EngagementWeek[] }> {
      const res = await app.request(path);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { result: { data: { weeks: EngagementWeek[] } } };
      return body.result.data;
    }

    it('answers a bare ?weeks=2 without tRPC input encoding', async () => {
      const data = await rollupBody('/trpc/engagement.rollup?weeks=2');
      expect(data.weeks).toHaveLength(2);
    });

    it('defaults a bare path to eight weeks', async () => {
      const data = await rollupBody('/trpc/engagement.rollup');
      expect(data.weeks).toHaveLength(8);
    });

    it('keeps the documented ?input= form working', async () => {
      const data = await rollupBody(
        `/trpc/engagement.rollup?input=${encodeURIComponent(JSON.stringify({ weeks: 3 }))}`,
      );
      expect(data.weeks).toHaveLength(3);
    });
  });
});

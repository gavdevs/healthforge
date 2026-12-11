// The device surface against an in-memory database and a stub food API — no
// network, no live server (the whole suite runs offline; the food API is the
// same unreachable-port stub trpc.test.ts uses, and nothing here calls it).
//
// What is being pinned, in the contract's words: a ref-keyed push is idempotent
// because of the unique index (not a read-then-write check), a batch commits as
// a whole while a single bad entry is reported per ref, a pushed entry keeps the
// phone's numbers even when this server's catalogue changes, water is a day
// total and weight is one row per day, `state` says null when no plan is active,
// and the optional token gates device.* and nothing else.

import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createDb, type Db, migrateDb } from '../../db/client';
import { foods } from '../../db/schema';
import { createFoodApi } from '../foodapi';
import { pushNutritionPlan } from '../plans/service';
import { setWaterConfig } from '../settings/service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

const TODAY = '2026-12-11';
const YESTERDAY = '2026-12-10';

interface PushResult {
  accepted: string[];
  duplicates: string[];
  deleted: string[];
  water: string[];
  weights: string[];
  rejected: Array<{ clientRef: string; reason: string }>;
}

function offlineFoodApi() {
  // tests never touch the network: USDA disabled, OFF pointed at an
  // unreachable port (fallback rung pinned there too)
  return createFoodApi({
    env: {
      USDA_API_KEY: '',
      OFF_BASE: 'http://127.0.0.1:9',
      OFF_FALLBACK_BASE: 'http://127.0.0.1:9',
    },
    doh: { resolve: async () => null, cachedFor: () => undefined },
  });
}

function logEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    clientRef: 'ref-oats',
    op: 'log',
    date: TODAY,
    mealType: 'breakfast',
    name: 'Rolled oats, dry',
    grams: 60,
    quantityKind: 'grams',
    portionName: null,
    sourceRef: '1100000',
    snapshot: {
      kcal: 233.4,
      proteinG: 8.6,
      carbsG: 39.7,
      fatG: 4.2,
      fiberG: 6.1,
      sugarG: 0.6,
      sodiumMg: 3.6,
      micros: { potassium_mg: { name: 'Potassium', unit: 'mg', value: 220 } },
    },
    ...overrides,
  };
}

function countRows(db: Db, table: string): number {
  const row = db.$client.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
  return row.c;
}

describe('Lightfare device sync (contract v1)', () => {
  let db: Db;
  let app: Hono;

  function newApp(opts: Parameters<typeof buildApp>[1] = {}): Hono {
    return buildApp(db, { foodApi: offlineFoodApi(), ...opts });
  }

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = newApp({ syncToken: null, profile: '' });
  });

  async function query<T>(
    path: string,
    input?: unknown,
    headers: Record<string, string> = {},
    target: Hono = app,
  ): Promise<T> {
    const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await target.request(`/trpc/${path}${qs}`, { headers });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { data: T } };
    return body.result.data;
  }

  async function mutate<T>(
    path: string,
    input: unknown,
    headers: Record<string, string> = {},
    target: Hono = app,
  ): Promise<T> {
    const res = await target.request(`/trpc/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const body = (await res.json()) as { error?: { message?: string } };
      throw new Error(`tRPC ${path} failed (${res.status}): ${body.error?.message ?? 'unknown'}`);
    }
    const body = (await res.json()) as { result: { data: T } };
    return body.result.data;
  }

  async function push(input: unknown, headers: Record<string, string> = {}): Promise<PushResult> {
    return mutate<PushResult>('device.push', input, headers);
  }

  // ---- handshake ----

  it('handshake advertises protocol 1, the capabilities and the server day — and writes nothing', async () => {
    const before = ['diary_entries', 'water_entries', 'weight_entries'].map(
      (table) => [table, countRows(db, table)] as const,
    );
    const hello = await query<{
      protocol: number;
      server: { kind: string; version: string };
      capabilities: string[];
      today: string;
      timezone: string;
    }>('device.handshake');

    expect(hello.protocol).toBe(1);
    expect(hello.server.kind).toBe('healthforge');
    expect(hello.server.version).toMatch(/\d+\.\d+\.\d+/);
    expect(hello.capabilities).toEqual(['entries', 'water', 'weights', 'targets']);
    expect(hello.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(hello.timezone.length).toBeGreaterThan(0);

    expect(
      ['diary_entries', 'water_entries', 'weight_entries'].map(
        (table) => [table, countRows(db, table)] as const,
      ),
    ).toEqual(before);
  });

  // ---- the worked example: two logs, a delete, water and a weigh-in ----

  it('applies one batch: two logs, a delete, a water total and a weigh-in', async () => {
    // an entry the web logged earlier that the phone deletes
    const webEntry = await mutate<{ id: number }>('diary.logQuickAdd', {
      date: TODAY,
      mealType: 'lunch',
      name: 'Leftover pizza',
      kcal: 640,
    });
    db.$client
      .prepare('UPDATE diary_entries SET client_ref = ? WHERE id = ?')
      .run('ref-web-pizza', webEntry.id);

    const result = await push({
      entries: [
        logEntry(),
        logEntry({ clientRef: 'ref-yogurt', mealType: 'lunch', name: 'Greek yogurt', grams: 170 }),
        { clientRef: 'ref-web-pizza', op: 'delete' },
      ],
      water: [{ date: TODAY, ml: 1750 }],
      weights: [{ date: TODAY, kg: 84.2 }],
    });

    expect(result).toEqual({
      accepted: ['ref-oats', 'ref-yogurt'],
      duplicates: [],
      deleted: ['ref-web-pizza'],
      water: [TODAY],
      weights: [TODAY],
      rejected: [],
    });

    // the web diary renders the pushed rows with no special case
    const day = await query<{
      entryCount: number;
      meals: Record<string, Array<{ name: string; kcal: number; quantityKind: string }>>;
    }>('diary.getDay', { date: TODAY });
    expect(day.entryCount).toBe(2);
    expect(day.meals.breakfast?.map((entry) => entry.name)).toEqual(['Rolled oats, dry']);
    expect(day.meals.breakfast?.[0]?.kcal).toBeCloseTo(233.4, 6);
    expect(day.meals.lunch?.map((entry) => entry.name)).toEqual(['Greek yogurt']);

    // …and the water card and weight chart read the pushed values
    const water = await query<{ ml: number; entries: unknown[] }>('trackers.waterDay', {
      date: TODAY,
    });
    expect(water.ml).toBe(1750);
    expect(water.entries).toHaveLength(1);
    const weight = await query<{ latest: { kg: number } | null }>('weight.series');
    expect(weight.latest?.kg).toBe(84.2);

    // pushed rows are marked as the phone's, not the web's
    const sources = db.$client
      .prepare('SELECT source FROM diary_entries ORDER BY id')
      .all() as Array<{ source: string }>;
    expect(sources.map((row) => row.source)).toEqual(['device', 'device']);
  });

  // ---- idempotency: the index, not a read-then-write check ----

  it('answers a repeated batch with duplicates and writes one row per ref', async () => {
    const batch = {
      entries: [logEntry(), logEntry({ clientRef: 'ref-yogurt', mealType: 'lunch' })],
    };

    const first = await push(batch);
    expect(first.accepted).toEqual(['ref-oats', 'ref-yogurt']);
    expect(first.duplicates).toEqual([]);
    expect(countRows(db, 'diary_entries')).toBe(2);

    const second = await push(batch);
    expect(second.accepted).toEqual([]);
    expect(second.duplicates).toEqual(['ref-oats', 'ref-yogurt']);
    expect(second.rejected).toEqual([]);
    expect(countRows(db, 'diary_entries')).toBe(2);

    // the arbiter is the partial unique index: a second row with a stored ref is
    // refused by SQLite itself, which is what makes two racing pushes safe
    const refs = db.$client
      .prepare('SELECT client_ref FROM diary_entries ORDER BY client_ref')
      .all() as Array<{ client_ref: string }>;
    expect(refs.map((row) => row.client_ref)).toEqual(['ref-oats', 'ref-yogurt']);
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO diary_entries (date, meal_type, quantity_kind, grams, snapshot, kcal, client_ref, created_at, updated_at)
           VALUES ('${TODAY}', 'breakfast', 'grams', 60, '{}', 233, 'ref-oats', unixepoch() * 1000, unixepoch() * 1000)`,
        )
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('answers a delete of an absent ref in deleted — the second delete is not an error', async () => {
    await push({ entries: [{ clientRef: 'ref-never-logged', op: 'delete' }] });
    const again = await push({ entries: [{ clientRef: 'ref-never-logged', op: 'delete' }] });
    expect(again.deleted).toEqual(['ref-never-logged']);
    expect(again.rejected).toEqual([]);
    expect(countRows(db, 'diary_entries')).toBe(0);
  });

  // ---- one bad entry rejects nothing else ----

  it('rejects the entries with grams: 0 and commits the valid ones in the same batch', async () => {
    const result = await push({
      entries: [
        logEntry(),
        logEntry({ clientRef: 'ref-empty', grams: 0 }),
        logEntry({ clientRef: 'ref-yogurt', mealType: 'lunch', name: 'Greek yogurt' }),
        logEntry({ clientRef: 'ref-toast', mealType: 'dinner', name: 'Toast' }),
      ],
    });

    expect(result.accepted).toEqual(['ref-oats', 'ref-yogurt', 'ref-toast']);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.clientRef).toBe('ref-empty');
    expect(result.rejected[0]?.reason).toContain('grams');
    expect(countRows(db, 'diary_entries')).toBe(3);
  });

  it('refuses a batch whose entry carries no clientRef at all — nothing could be reported by ref', async () => {
    const { clientRef: _dropped, ...noRef } = logEntry();
    const res = await app.request('/trpc/device.push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entries: [logEntry({ clientRef: 'ref-ok' }), noRef] }),
    });
    expect(res.status).toBe(400);
    // and the good entry in that batch was not written: validation precedes writes
    expect(countRows(db, 'diary_entries')).toBe(0);
  });

  // ---- a snapshot is the phone's numbers, and stays that way ----

  it('stores the pushed values and keeps them when this server’s catalogue changes', async () => {
    db.$client
      .prepare(
        `INSERT INTO foods (source, source_ref, name, provenance, nutrient_count, kcal, protein_g, carbs_g, fat_g, micros, portions, search_text, created_at, updated_at)
         VALUES ('usda', '1100000', 'Oats, from the catalogue', 'lab', 3, 389, 16.9, 66.3, 6.9, '{}', '[]', '', unixepoch() * 1000, unixepoch() * 1000)`,
      )
      .run();

    await push({ entries: [logEntry()] });

    const read = async () => {
      const day = await query<{
        meals: Record<
          string,
          Array<{ name: string; kcal: number; proteinG: number; foodId: number | null }>
        >;
      }>('diary.getDay', { date: TODAY });
      return day.meals.breakfast?.[0];
    };

    const before = await read();
    expect(before?.name).toBe('Rolled oats, dry');
    expect(before?.kcal).toBeCloseTo(233.4, 6);
    expect(before?.proteinG).toBeCloseTo(8.6, 6);
    // the entry is never linked to the server's own food row
    expect(before?.foodId).toBeNull();

    // the phone's 233.4 kcal is what the row holds, not 389 × 0.6 recomputed
    // from the catalogue — so a catalogue rebuild cannot move it
    db.$client.prepare("UPDATE foods SET kcal = 999, name = 'Oats, edited'").run();
    const after = await read();
    expect(after).toEqual(before);

    // the micros the phone sent survive too, stored per-100g so the diary's own
    // quantity math reproduces them exactly
    const row = db.$client.prepare('SELECT snapshot FROM diary_entries LIMIT 1').get() as {
      snapshot: string;
    };
    const snapshot = JSON.parse(row.snapshot) as {
      micros: Record<string, { value: number }>;
      per100g: { kcal: number } | null;
    };
    expect(snapshot.micros.potassium_mg?.value).toBeCloseTo(220 * (100 / 60), 6);
    expect(snapshot.per100g?.kcal).toBeCloseTo(233.4 * (100 / 60), 6);
  });

  // ---- day totals, not deltas ----

  it('replaces the day’s water total on replay instead of stacking pours', async () => {
    await push({ water: [{ date: TODAY, ml: 1750 }] });
    await push({ water: [{ date: TODAY, ml: 1750 }] });
    const replay = await query<{ ml: number; entries: unknown[] }>('trackers.waterDay', {
      date: TODAY,
    });
    expect(replay.ml).toBe(1750);
    expect(replay.entries).toHaveLength(1);

    // a later, larger total replaces it — the phone keeps one row per day
    await push({ water: [{ date: TODAY, ml: 2100 }] });
    const replaced = await query<{ ml: number; entries: unknown[] }>('trackers.waterDay', {
      date: TODAY,
    });
    expect(replaced.ml).toBe(2100);
    expect(replaced.entries).toHaveLength(1);
    expect(countRows(db, 'water_entries')).toBe(1);

    // …and another day is its own row
    await push({ water: [{ date: YESTERDAY, ml: 900 }] });
    expect(countRows(db, 'water_entries')).toBe(2);
  });

  it('upserts one weigh-in per day', async () => {
    await push({ weights: [{ date: TODAY, kg: 84.2 }] });
    await push({ weights: [{ date: TODAY, kg: 83.9 }] });

    expect(countRows(db, 'weight_entries')).toBe(1);
    const row = db.$client.prepare('SELECT kg FROM weight_entries').get() as { kg: number };
    expect(row.kg).toBe(83.9);
  });

  // ---- atomicity ----

  it('stores nothing when the batch cannot commit', async () => {
    // a real commit failure, no test seam: the water table vanishes underneath
    // the transaction, so the water write throws after the entry insert and the
    // whole batch rolls back
    db.$client.exec('ALTER TABLE water_entries RENAME TO water_entries_gone');
    try {
      const res = await app.request('/trpc/device.push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          entries: [logEntry()],
          water: [{ date: TODAY, ml: 1750 }],
          weights: [{ date: TODAY, kg: 84.2 }],
        }),
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: { message: string } };
      expect(body.error.message).toContain('did not commit');
    } finally {
      db.$client.exec('ALTER TABLE water_entries_gone RENAME TO water_entries');
    }

    // an error, never a partial accepted list: nothing landed
    expect(countRows(db, 'diary_entries')).toBe(0);
    expect(countRows(db, 'weight_entries')).toBe(0);
  });

  // ---- state ----

  it('returns null targets and no plan when nothing is active', async () => {
    const state = await query<{
      serverDate: string;
      targets: Record<string, number | null> | null;
      plan: unknown;
      waterGoalMl: number;
      weightKg: number | null;
    }>('device.state');

    expect(state.serverDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(state.targets).toBeNull();
    expect(state.plan).toBeNull();
    expect(state.waterGoalMl).toBe(2500);
    expect(state.weightKg).toBeNull();
  });

  it('reports the active plan’s targets, the water goal and the latest weigh-in', async () => {
    await push({
      weights: [
        { date: YESTERDAY, kg: 84.4 },
        { date: TODAY, kg: 84.2 },
      ],
    });
    await setWaterConfig(db, { goalMl: 3000 });
    await pushNutritionPlan(
      db,
      {
        name: 'Week 3 cut',
        weekStart: TODAY,
        targets: { kcal: 2100, proteinG: 160, carbsG: 190, fatG: 70 },
        perDay: {},
        rationale: 'owner-approved cut',
      },
      'manual',
    );

    const state = await query<{
      targets: Record<string, number | null> | null;
      plan: { name: string; weekStart: string } | null;
      waterGoalMl: number;
      weightKg: number | null;
    }>('device.state');

    expect(state.targets).toEqual({
      kcal: 2100,
      proteinG: 160,
      carbsG: 190,
      fatG: 70,
      // the wire carries it; this server keeps no net-carb ceiling
      netCarbCeilingG: null,
    });
    expect(state.plan).toEqual({ name: 'Week 3 cut', weekStart: TODAY });
    expect(state.waterGoalMl).toBe(3000);
    expect(state.weightKg).toBe(84.2);
  });

  // ---- the optional bearer token ----

  describe('LIGHTFARE_SYNC_TOKEN', () => {
    const token = 'a-shared-secret';
    let guarded: Hono;

    beforeEach(() => {
      guarded = newApp({ syncToken: token });
    });

    it('answers 401 without the header — and writes nothing', async () => {
      const res = await guarded.request('/trpc/device.push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entries: [logEntry()] }),
      });
      expect(res.status).toBe(401);
      expect(countRows(db, 'diary_entries')).toBe(0);

      // every device.* procedure, not just push
      const hello = await guarded.request('/trpc/device.handshake');
      expect(hello.status).toBe(401);
      const state = await guarded.request('/trpc/device.state');
      expect(state.status).toBe(401);

      // a wrong token is as good as none
      const wrong = await guarded.request('/trpc/device.handshake', {
        headers: { authorization: 'Bearer not-the-token' },
      });
      expect(wrong.status).toBe(401);
    });

    it('accepts the header, and leaves every other procedure alone', async () => {
      const auth = { authorization: `Bearer ${token}` };
      const hello = await query<{ protocol: number }>('device.handshake', undefined, auth, guarded);
      expect(hello.protocol).toBe(1);

      const pushed = await mutate<PushResult>(
        'device.push',
        { entries: [logEntry()] },
        auth,
        guarded,
      );
      expect(pushed.accepted).toEqual(['ref-oats']);

      // …and the web's own procedures need no token on the same server
      const day = await query<{ entryCount: number }>('diary.getDay', { date: TODAY }, {}, guarded);
      expect(day.entryCount).toBe(1);
    });

    it('accepts unauthenticated calls when no token is configured', async () => {
      const pushed = await push({ entries: [logEntry()] });
      expect(pushed.accepted).toEqual(['ref-oats']);
    });
  });

  // ---- LIGHTFARE_PROFILE=nutrition ----

  describe('LIGHTFARE_PROFILE=nutrition', () => {
    let nutrition: Hono;

    beforeEach(() => {
      nutrition = newApp({ profile: 'nutrition' });
    });

    it('mounts only foods/diary/trackers/weight/plans/coverage/device (plus health)', async () => {
      // the mounted half answers
      expect(
        (await query<{ protocol: number }>('device.handshake', undefined, {}, nutrition)).protocol,
      ).toBe(1);
      expect(
        (await query<{ entryCount: number }>('diary.getDay', { date: TODAY }, {}, nutrition))
          .entryCount,
      ).toBe(0);
      expect((await query<{ status: string }>('health', undefined, {}, nutrition)).status).toBe(
        'ok',
      );
      expect(
        await query<unknown>('trackers.waterDay', { date: TODAY }, {}, nutrition),
      ).toBeTruthy();
      expect(await query<unknown>('weight.series', undefined, {}, nutrition)).toBeTruthy();
      expect(await query<{ plan: unknown }>('plans.active', undefined, {}, nutrition)).toBeTruthy();
      expect(await query<unknown>('coverage.week', undefined, {}, nutrition)).toBeTruthy();
      expect(await query<unknown>('foods.recents', {}, {}, nutrition)).toBeTruthy();

      // the unasked-for half is absent, not merely hidden
      for (const path of [
        'workouts.active',
        'progress.list',
        'recipes.list',
        'equipment.list',
        'settings.getGoals',
        'data.export',
        'weekly.summary',
      ]) {
        const res = await nutrition.request(`/trpc/${path}`);
        expect(res.status, `${path} should not be mounted`).toBe(404);
      }
    });

    it('serves no MCP endpoint in that profile', async () => {
      const nutritionMcp = await nutrition.request('/mcp', { method: 'POST' });
      expect(nutritionMcp.status).toBe(404);
      // (the full surface mounts it; the handler itself answers, not 404)
      const fullMcp = await app.request('/mcp', { method: 'POST' });
      expect(fullMcp.status).not.toBe(404);
    });
  });
});

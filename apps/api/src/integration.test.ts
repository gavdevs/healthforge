import { readFileSync } from 'node:fs';
import { FoodCardSchema } from '@healthforge/shared/schemas';
import type { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import type { DayView } from './features/diary/service';
import { createFoodApi } from './features/foodapi';
import { jsonResponse, type MockServer, startMockServer } from './features/foodapi/testHelpers';

const FIXTURES = new URL('./features/foodapi/fixtures', import.meta.url).pathname;

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(`${FIXTURES}/${name}`, 'utf8')) as unknown;
}

interface TrpcEnvelope<T> {
  result: { data: T };
}

async function trpcQuery<T>(app: Hono, path: string, input?: unknown): Promise<T> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.request(`/trpc/${path}${qs}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

async function trpcMutate<T>(app: Hono, path: string, input: unknown): Promise<T> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const errBody = (await res.json()) as { error?: { message?: string } };
    throw new Error(`tRPC ${path} failed (${res.status}): ${errBody.error?.message ?? 'unknown'}`);
  }
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

async function expectTrpcError(
  app: Hono,
  path: string,
  input: unknown,
): Promise<{ status: number; message: string }> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(res.ok).toBe(false);
  const errBody = (await res.json()) as { error?: { message?: string } };
  return { status: res.status, message: errBody.error?.message ?? '' };
}

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

/** A FoodApi whose both sources sit behind local mock servers (real sockets). */
async function mockBackedApp(): Promise<{
  app: Hono;
  db: Db;
  usda: MockServer;
  off: MockServer;
  teardown(): Promise<void>;
}> {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  const usda = await startMockServer((req) => {
    if (req.url.startsWith('/fdc/v1/foods/search')) {
      const body = JSON.parse(req.body ?? '{}') as { query?: string };
      return jsonResponse(
        200,
        body.query === 'nutella'
          ? fixture('usda-search-branded.json')
          : fixture('usda-search-foundation.json'),
      );
    }
    if (req.url.startsWith('/fdc/v1/food/2026852'))
      return jsonResponse(200, fixture('usda-detail-branded.json'));
    if (req.url.startsWith('/fdc/v1/food/'))
      return jsonResponse(200, fixture('usda-detail-foundation.json'));
    return { status: 404, body: '{}' };
  });
  const off = await startMockServer((req) => {
    if (req.url.startsWith('/api/v2/search'))
      return jsonResponse(200, fixture('off-search-v2.json'));
    if (req.url.startsWith('/api/v3/product/'))
      return jsonResponse(200, fixture('off-product-v3.json'));
    return { status: 404, body: '{}' };
  });
  const app = buildApp(db, {
    foodApi: createFoodApi({
      env: {
        USDA_API_KEY: 'TEST_KEY',
        USDA_API_BASE: usda.url,
        OFF_BASE: off.url,
        // pin the chain's world-host rung to the mock too — tests never
        // touch the real OFF fallback host
        OFF_FALLBACK_BASE: off.url,
      },
      doh: { resolve: async () => null, cachedFor: () => undefined },
    }),
  });
  return {
    app,
    db,
    usda,
    off,
    teardown: async () => {
      await usda.close();
      await off.close();
    },
  };
}

describe('tRPC integration: search → select → cache → log', () => {
  let ctx: Awaited<ReturnType<typeof mockBackedApp>>;

  beforeAll(async () => {
    ctx = await mockBackedApp();
  });

  afterAll(async () => {
    await ctx.teardown();
  });

  it('round trip: live search, select caches the full vector, logging snapshots it', async () => {
    const { app, db } = ctx;

    // live search answers from both sources
    const live = await trpcQuery<
      Array<{
        source: string;
        available: boolean;
        results: Array<{
          sourceRef: string;
          cached: boolean;
          provenance: string;
          nutrientCount: number;
        }>;
      }>
    >(app, 'foods.searchLive', { query: 'chicken breast' });
    const usda = live.find((s) => s.source === 'usda')!;
    expect(usda.available).toBe(true);
    expect(usda.results.length).toBeGreaterThan(0);
    expect(usda.results.every((r) => !r.cached)).toBe(true);

    // selecting caches the authoritative detail (full nutrient vector)
    const selected = await trpcMutate<{
      id: number;
      provenance: string;
      nutrientCount: number;
      per100g: { kcal: number | null };
      micros: unknown;
    }>(app, 'foods.select', { source: 'usda', sourceRef: '2759004' });
    expect(selected.provenance).toBe('lab');
    expect(selected.nutrientCount).toBeGreaterThan(50);
    expect(selected.per100g.kcal).toBeCloseTo(100.296, 3);

    // re-select is idempotent: one row, cached, no re-fetch
    const again = await trpcMutate<{ id: number }>(app, 'foods.select', {
      source: 'usda',
      sourceRef: '2759004',
    });
    expect(again.id).toBe(selected.id);
    const detailCalls = ctx.usda.requests.filter((r) =>
      r.url.startsWith('/fdc/v1/food/2759004'),
    ).length;
    expect(detailCalls).toBe(1);

    // logging captures a snapshot and computes entry totals
    const entry = await trpcMutate<{ id: number; kcal: number; proteinG: number; grams: number }>(
      app,
      'diary.logFood',
      {
        date: '2026-11-29',
        mealType: 'lunch',
        foodId: selected.id,
        quantity: { kind: 'grams', grams: 150 },
      },
    );
    // 100.296 kcal and 16.4375 g protein per 100g × 1.5
    expect(entry.kcal).toBeCloseTo(150.444, 2);
    expect(entry.proteinG).toBeCloseTo(24.656, 2);

    // recents now surface it — as fully parsed FoodCards. Regression
    // (review round 1): the raw-SQL list path used to ship the JSON
    // `portions` column as a string, crashing the add-food sheet.
    const recents = await trpcQuery<unknown[]>(app, 'foods.recents', {});
    const recentCards = FoodCardSchema.array().parse(recents);
    expect(recentCards.some((r) => r.id === selected.id)).toBe(true);

    // the day view totals it, with micros scaled by grams
    const day = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-29' });
    expect(day.entryCount).toBe(1);
    expect(day.totals.kcal).toBeCloseTo(150.444, 2);
    expect(day.goals).toEqual({});
    const b6 = day.microTotals['vitamin-b6'];
    expect(b6?.value).toBeCloseTo(0.2388 * 1.5, 4);

    // the repeat search is instant from cache: zero new external calls
    const logBefore = (await trpcQuery<Array<{ ts: number }>>(app, 'foods.externalLog')).length;
    const local = await trpcQuery<{
      results: Array<{ id: number; provenance: string; micros?: unknown }>;
    }>(app, 'foods.searchLocal', { query: 'chicken breast' });
    const cachedUsda = local.results.find((r) => r.id === selected.id);
    expect(cachedUsda).toBeDefined();
    // external rows keep the lean list card; the vector is on foods.get
    expect(cachedUsda).not.toHaveProperty('micros');
    const logAfter = await trpcQuery<Array<{ ts: number }>>(app, 'foods.externalLog');
    expect(logAfter.length).toBe(logBefore);

    // snapshot rule: editing the food's values does not rewrite the entry
    await db.$client.prepare('UPDATE foods SET kcal = 999 WHERE id = ?').run(selected.id);
    const dayAfter = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-29' });
    expect(dayAfter.totals.kcal).toBeCloseTo(150.444, 2);
  });

  it('barcode path: OFF product caches with label provenance and logs', async () => {
    const { app } = ctx;
    const live = await trpcQuery<
      Array<{
        source: string;
        available: boolean;
        results: Array<{ sourceRef: string; barcode: string | null; provenance: string }>;
      }>
    >(app, 'foods.searchLive', { query: '3017620422003' });
    const off = live.find((s) => s.source === 'off')!;
    expect(off.available).toBe(true);
    const nutella = off.results.find((r) => r.sourceRef === '3017620422003')!;
    expect(nutella.provenance).toBe('label');

    const selected = await trpcMutate<{
      id: number;
      provenance: string;
      per100g: { kcal: number | null; sodiumMg: number | null };
    }>(app, 'foods.select', { source: 'off', sourceRef: '3017620422003' });
    expect(selected.provenance).toBe('label');
    expect(selected.per100g.kcal).toBeCloseTo(539, 6);
    // OFF sodium arrives in grams — the client converts to mg
    expect(selected.per100g.sodiumMg).toBeCloseTo(42.8, 6);

    await trpcMutate(app, 'diary.logFood', {
      date: '2026-11-29',
      mealType: 'snack',
      foodId: selected.id,
      quantity: { kind: 'grams', grams: 30 },
    });
    const day = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-29' });
    expect(day.meals.snack.length).toBe(1);
    expect(day.meals.snack[0]?.kcal).toBeCloseTo(539 * 0.3, 2);
  });

  it('custom foods: create with portions, search locally, log by portion, edit', async () => {
    const { app } = ctx;
    const created = await trpcMutate<{
      id: number;
      provenance: string;
      portions: Array<{ name: string; grams: number }>;
    }>(app, 'foods.createCustom', {
      name: 'Thai green curry (restaurant)',
      brand: 'Local spot',
      per100g: { kcal: 145, proteinG: 8, carbsG: 12, fatG: 7 },
      portions: [{ name: '1 bowl', grams: 400 }],
    });
    expect(created.provenance).toBe('user');

    const local = await trpcQuery<{ results: Array<{ id: number; source: string }> }>(
      app,
      'foods.searchLocal',
      { query: 'thai green curry' },
    );
    expect(local.results.some((r) => r.id === created.id && r.source === 'user')).toBe(true);

    // a second search for it makes zero network calls
    const logBefore = (await trpcQuery<Array<unknown>>(app, 'foods.externalLog')).length;
    await trpcQuery(app, 'foods.searchLocal', { query: 'thai green' });
    expect((await trpcQuery<Array<unknown>>(app, 'foods.externalLog')).length).toBe(logBefore);

    const entry = await trpcMutate<{ kcal: number; grams: number; portionName: string }>(
      app,
      'diary.logFood',
      {
        date: '2026-11-29',
        mealType: 'dinner',
        foodId: created.id,
        quantity: { kind: 'portion', portionName: '1 bowl' },
      },
    );
    expect(entry.grams).toBe(400);
    expect(entry.portionName).toBe('1 bowl');
    expect(entry.kcal).toBeCloseTo(145 * 4, 2);

    // edit the custom food (label-entry foods are editable per FR-3) —
    // including the fields the first save left null: the edit path must
    // be able to fill fiber/sugar/sodium without wiping the rest
    const updated = await trpcMutate<{
      id: number;
      per100g: {
        kcal: number | null;
        proteinG: number | null;
        fiberG: number | null;
        sugarG: number | null;
        sodiumMg: number | null;
      };
    }>(app, 'foods.updateCustom', {
      id: created.id,
      name: 'Thai green curry (restaurant)',
      per100g: { kcal: 150, proteinG: 8, carbsG: 12, fatG: 7, fiberG: 2, sugarG: 3, sodiumMg: 350 },
      portions: [{ name: '1 bowl', grams: 400 }],
    });
    expect(updated.per100g.kcal).toBe(150);
    expect(updated.per100g.proteinG).toBe(8);
    expect(updated.per100g.fiberG).toBe(2);
    expect(updated.per100g.sugarG).toBe(3);
    expect(updated.per100g.sodiumMg).toBe(350);
    // history untouched by the edit (snapshot rule)
    const day = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-29' });
    const logged = day.meals.dinner.find((e) => e.foodId === created.id)!;
    expect(logged.kcal).toBeCloseTo(145 * 4, 2);

    // recents and favorites list rows parse as FoodCards with the JSON
    // columns decoded — the bug shipped `portions` as a string, and the
    // old test only checked ids so it slipped through
    const recents = await trpcQuery<unknown[]>(app, 'foods.recents', { limit: 8 });
    const recentMine = FoodCardSchema.array()
      .parse(recents)
      .find((r) => r.id === created.id);
    expect(recentMine).toBeDefined();
    expect(recentMine?.portions).toEqual([{ name: '1 bowl', grams: 400 }]);

    await trpcMutate(app, 'foods.setFavorite', { id: created.id, favorite: true });
    const favorites = await trpcQuery<unknown[]>(app, 'foods.favorites', { limit: 8 });
    const favoriteMine = FoodCardSchema.array()
      .parse(favorites)
      .find((r) => r.id === created.id);
    expect(favoriteMine).toBeDefined();
    expect(favoriteMine?.isFavorite).toBe(true);
    expect(favoriteMine?.portions).toEqual([{ name: '1 bowl', grams: 400 }]);
  });

  it('custom foods: a micro vector survives create, search, and an edit that omits it', async () => {
    const { app } = ctx;
    const micros = {
      sodium: { name: 'Sodium, Na', unit: 'mg', value: 400 },
      potassium: { name: 'Potassium, K', unit: 'mg', value: 300 },
      cholesterol: { name: 'Cholesterol', unit: 'mg', value: 55 },
    };
    const created = await trpcMutate<{
      id: number;
      nutrientCount: number;
      micros?: Record<string, { name: string; unit: string; value: number }>;
    }>(app, 'foods.createCustom', {
      name: "Mo' Bettahs Pulehu Chicken, 4 oz",
      per100g: { kcal: 150, proteinG: 26, carbsG: 0, fatG: 6, fiberG: 0 },
      micros,
    });
    // five core values + three micros, the same rule the live sources use
    expect(created.nutrientCount).toBe(8);
    expect(created.micros).toEqual(micros);

    const local = await trpcQuery<{
      results: Array<{
        id: number;
        source: string;
        nutrientCount: number;
        micros?: Record<string, { name: string; unit: string; value: number }>;
      }>;
    }>(app, 'foods.searchLocal', { query: 'pulehu chicken' });
    const found = local.results.find((r) => r.id === created.id);
    expect(found?.source).toBe('user');
    expect(found?.nutrientCount).toBe(8);
    expect(found?.micros).toEqual(micros);

    // an edit from a client that predates micros keeps the stored vector
    const updated = await trpcMutate<{
      nutrientCount: number;
      micros?: Record<string, { name: string; unit: string; value: number }>;
    }>(app, 'foods.updateCustom', {
      id: created.id,
      name: "Mo' Bettahs Pulehu Chicken, 4 oz",
      per100g: { kcal: 150, proteinG: 26, carbsG: 0, fatG: 6, fiberG: 0 },
      portions: [],
    });
    expect(updated.micros).toEqual(micros);
    expect(updated.nutrientCount).toBe(8);

    // a client that does know micros writes the new vector
    const replaced = await trpcMutate<{
      nutrientCount: number;
      micros?: Record<string, { name: string; unit: string; value: number }>;
    }>(app, 'foods.updateCustom', {
      id: created.id,
      name: "Mo' Bettahs Pulehu Chicken, 4 oz",
      per100g: { kcal: 150, proteinG: 26, carbsG: 0, fatG: 6, fiberG: 0 },
      portions: [],
      micros: { ...micros, zinc: { name: 'Zinc, Zn', unit: 'mg', value: 2 } },
    });
    expect(replaced.micros?.zinc).toEqual({ name: 'Zinc, Zn', unit: 'mg', value: 2 });
    expect(replaced.nutrientCount).toBe(9);

    // unknown fields inside an entry are refused, not silently stripped
    const refused = await expectTrpcError(app, 'foods.createCustom', {
      name: 'Typo food',
      per100g: { kcal: 10 },
      micros: { sodium: { name: 'Sodium, Na', unit: 'mg', value: 1, bogus: true } },
    });
    expect(refused.status).toBe(400);
    expect(refused.message).toMatch(/unrecognized key/i);
  });

  it("custom foods: no micros keeps today's count and an empty vector", async () => {
    const { app } = ctx;
    const created = await trpcMutate<{ id: number; nutrientCount: number; micros?: unknown }>(
      app,
      'foods.createCustom',
      {
        name: 'Plain toast',
        per100g: { kcal: 270, proteinG: 9, carbsG: 49, fatG: 3.2 },
      },
    );
    expect(created.nutrientCount).toBe(4);
    expect(created.micros).toEqual({});

    const local = await trpcQuery<{ results: Array<{ id: number; micros?: unknown }> }>(
      app,
      'foods.searchLocal',
      { query: 'plain toast' },
    );
    expect(local.results.find((r) => r.id === created.id)?.micros).toEqual({});
  });

  it('quick-add, copy day, copy meal, goals, and weight land correctly', async () => {
    const { app } = ctx;
    await trpcMutate(app, 'diary.logQuickAdd', {
      date: '2026-11-28',
      mealType: 'dinner',
      name: 'Restaurant pizza',
      kcal: 800,
      proteinG: 32,
      carbsG: 90,
      fatG: 30,
    });
    const day = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-28' });
    expect(day.meals.dinner.length).toBe(1);
    expect(day.totals.kcal).toBe(800);

    // copy the whole previous day into the 29th
    const copied = await trpcMutate<{ copied: number }>(app, 'diary.copyDay', {
      fromDate: '2026-11-28',
      toDate: '2026-11-29',
    });
    expect(copied.copied).toBe(1);
    const day29 = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-29' });
    expect(day29.meals.dinner.some((e) => e.name === 'Restaurant pizza')).toBe(true);

    // copy a meal
    await trpcMutate(app, 'diary.copyMeal', {
      fromDate: '2026-11-28',
      mealType: 'dinner',
      toDate: '2026-11-30',
    });
    const day30 = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-30' });
    expect(day30.meals.dinner.length).toBe(1);

    // settings-level goals feed the day view's totals bar
    await trpcMutate(app, 'settings.setGoals', {
      kcal: 2500,
      proteinG: 140,
      carbsG: 250,
      fatG: 80,
    });
    const dayWithGoals = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-29' });
    expect(dayWithGoals.goals.kcal).toBe(2500);

    // weight upsert per date, trend computed from the shared module
    await trpcMutate(app, 'weight.log', { date: '2026-11-28', kg: 80.0 });
    await trpcMutate(app, 'weight.log', { date: '2026-11-29', kg: 79.8 });
    const again = await trpcMutate<{ kg: number }>(app, 'weight.log', {
      date: '2026-11-29',
      kg: 79.6,
    });
    expect(again.kg).toBe(79.6);
    const series = await trpcQuery<{
      unit: string;
      entries: Array<{ kg: number }>;
      trend: { points: unknown[]; rateKgPerWeek: number | null };
    }>(app, 'weight.series', { days: 30 });
    // P12: the display preference defaults to `us`, so the weigh-in unit reports
    // pounds; the stored values above stay kg either way
    expect(series.unit).toBe('lb');
    expect(series.entries.length).toBe(2);
    expect(series.trend.points.length).toBe(2);
    expect(series.trend.rateKgPerWeek).not.toBeNull();
  });

  it('updateEntry recomputes from the log-time snapshot; delete removes', async () => {
    const { app } = ctx;
    const custom = await trpcMutate<{ id: number }>(app, 'foods.createCustom', {
      name: 'Oats with berries',
      per100g: { kcal: 89, proteinG: 2.5, carbsG: 15, fatG: 1.5 },
      portions: [],
    });
    const entry = await trpcMutate<{ id: number; kcal: number }>(app, 'diary.logFood', {
      date: '2026-11-29',
      mealType: 'breakfast',
      foodId: custom.id,
      quantity: { kind: 'grams', grams: 100 },
    });
    expect(entry.kcal).toBeCloseTo(89, 6);

    const updated = await trpcMutate<{ id: number; kcal: number; grams: number }>(
      app,
      'diary.updateEntry',
      {
        id: entry.id,
        quantity: { kind: 'grams', grams: 250 },
      },
    );
    expect(updated.kcal).toBeCloseTo(89 * 2.5, 4);

    // moving occasions works too
    const moved = await trpcMutate<{ mealType: string }>(app, 'diary.updateEntry', {
      id: entry.id,
      mealType: 'snack',
    });
    expect(moved.mealType).toBe('snack');

    await trpcMutate(app, 'diary.deleteEntry', { id: entry.id });
    const day = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-29' });
    expect(day.meals.snack.some((e) => e.id === entry.id)).toBe(false);
  });
});

describe('tRPC integration: offline resilience (both external APIs unreachable)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    // port 9 (discard) refuses connections instantly: "both APIs down"
    app = buildApp(db, {
      foodApi: createFoodApi({
        env: {
          USDA_API_KEY: 'TEST_KEY',
          USDA_API_BASE: 'http://127.0.0.1:9',
          OFF_BASE: 'http://127.0.0.1:9',
          // the chain's world-host rung must stay inside the sandbox too
          OFF_FALLBACK_BASE: 'http://127.0.0.1:9',
        },
        doh: { resolve: async () => null, cachedFor: () => undefined },
      }),
    });
  });

  it('cached and custom foods still search and log while live sources report unavailable', async () => {
    // a cached food (simulating an earlier online select) + a custom food
    await trpcMutate(app, 'foods.createCustom', {
      name: 'cottage cheese, homemade',
      per100g: { kcal: 98, proteinG: 11, carbsG: 3.4, fatG: 4.3 },
      portions: [{ name: '1 cup', grams: 226 }],
    });

    // local search answers instantly with zero live dependencies
    const local = await trpcQuery<{ results: Array<{ name: string }> }>(app, 'foods.searchLocal', {
      query: 'cottage cheese',
    });
    expect(local.results.length).toBe(1);
    // ...and typos still work offline (trigram + edit distance, all local)
    const typo = await trpcQuery<{ results: Array<{ name: string }> }>(app, 'foods.searchLocal', {
      query: 'cottage chese',
    });
    expect(typo.results.length).toBe(1);

    // live search degrades to unavailable flags — never throws into the UI
    const live = await trpcQuery<
      Array<{
        source: string;
        available: boolean;
        unavailableReason: string | null;
        results: Array<unknown>;
      }>
    >(app, 'foods.searchLive', { query: 'chicken breast' });
    expect(live.length).toBe(2);
    for (const s of live) {
      expect(s.available).toBe(false);
      expect(s.results).toEqual([]);
      expect(s.unavailableReason).toBeTruthy();
    }

    // logging a cached/custom food is fully offline
    const custom = local.results[0]!;
    const entry = await trpcMutate<{ id: number; kcal: number }>(app, 'diary.logFood', {
      date: '2026-11-29',
      mealType: 'breakfast',
      foodId: 1,
      quantity: { kind: 'portion', portionName: '1 cup' },
    });
    expect(entry.kcal).toBeCloseTo(98 * 2.26, 2);
    const day = await trpcQuery<DayView>(app, 'diary.getDay', { date: '2026-11-29' });
    expect(day.meals.breakfast[0]?.name).toBe(custom.name);

    // selecting something NOT cached fails honestly with a reason, not a hang
    const failure = await expectTrpcError(app, 'foods.select', {
      source: 'usda',
      sourceRef: '2759004',
    });
    expect(failure.status).toBeGreaterThanOrEqual(400);
    expect(failure.message).toMatch(/unavailable/i);
  });

  it('USDA disabled (no key) leaves OFF-only live search and a working app (NFR-8)', async () => {
    const noUsda = buildApp(db, {
      foodApi: createFoodApi({
        env: {
          USDA_API_KEY: '',
          OFF_BASE: 'http://127.0.0.1:9',
          OFF_FALLBACK_BASE: 'http://127.0.0.1:9',
        },
        doh: { resolve: async () => null, cachedFor: () => undefined },
      }),
    });
    const live = await trpcQuery<
      Array<{ source: string; available: boolean; unavailableReason: string | null }>
    >(noUsda, 'foods.searchLive', { query: 'chicken breast' });
    const usda = live.find((s) => s.source === 'usda')!;
    expect(usda.available).toBe(false);
    expect(usda.unavailableReason).toMatch(/USDA_API_KEY/);
  });
});

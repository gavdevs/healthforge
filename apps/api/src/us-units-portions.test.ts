// P12 acceptance suite — US display units with metric storage, and household
// portions as first-class choices. Fixtures + a local mock socket: CI never
// calls the live USDA API.
//
//   AC1  the units preference round-trips through tRPC and survives a restart
//   AC2  the display preference never changes a stored gram value
//   AC3  a search-time portion fetch is lazy, cached, and logs name + grams
//   AC4  the "Garlic Pork Chops" mapping line picks "1 chop" (151 g) and the
//        recipe's nutrition is the source row's per-100g at that weight
//   AC5  a food with no household portion answers [] — nothing is invented
//   AC6  unit tests live in packages/shared (units.test.ts)

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { MealforgeRecipeDetail, MealforgeRecipeSummary } from '@healthforge/shared/schemas';
import type { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { createFoodApi, type FoodApi } from './features/foodapi';
import { jsonResponse, type MockServer, startMockServer } from './features/foodapi/testHelpers';
import type { MealforgeClient } from './features/mealforge/client';
import { getUnitsDisplay, setUnitsDisplay } from './features/settings/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const FIXTURES = new URL('./features/foodapi/fixtures', import.meta.url).pathname;

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(`${FIXTURES}/${name}`, 'utf8')) as unknown;
}

const PORK_FDC = '333333';
const CHICKEN_FDC = '2759004';

const USDA_SEARCH = {
  foods: [
    {
      fdcId: Number(PORK_FDC),
      description: 'Pork, fresh, loin, top loin (chops), boneless, raw',
      dataType: 'SR Legacy',
      foodNutrients: [
        { nutrientId: 1008, nutrientName: 'Energy', unitName: 'kcal', value: 192 },
        { nutrientId: 1003, nutrientName: 'Protein', unitName: 'g', value: 20.9 },
        { nutrientId: 1004, nutrientName: 'Total lipid (fat)', unitName: 'g', value: 12.4 },
        { nutrientId: 1005, nutrientName: 'Carbohydrate, by difference', unitName: 'g', value: 0 },
        { nutrientId: 1093, nutrientName: 'Sodium, Na', unitName: 'mg', value: 50 },
      ],
    },
    {
      fdcId: Number(CHICKEN_FDC),
      description: 'Lunchmeat, chicken breast, sliced',
      dataType: 'Foundation',
      foodNutrients: [
        { nutrientId: 1008, nutrientName: 'Energy', unitName: 'kcal', value: 141 },
        { nutrientId: 1003, nutrientName: 'Protein', unitName: 'g', value: 22.5 },
      ],
    },
  ],
};

// ---- tRPC helpers (the suite's established shape) ----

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

// ---- the mock USDA socket ----

interface Harness {
  db: Db;
  usda: MockServer;
  foodApi: FoodApi;
}

async function startUsda(): Promise<MockServer> {
  return startMockServer((req) => {
    if (req.url.startsWith('/fdc/v1/foods/search')) return jsonResponse(200, USDA_SEARCH);
    if (req.url.startsWith(`/fdc/v1/food/${PORK_FDC}`)) {
      return jsonResponse(200, fixture('usda-detail-porkchop.json'));
    }
    if (req.url.startsWith(`/fdc/v1/food/${CHICKEN_FDC}`)) {
      return jsonResponse(200, fixture('usda-detail-foundation.json'));
    }
    return { status: 404, body: '{}' };
  });
}

function foodApiFor(usda: MockServer): FoodApi {
  return createFoodApi({
    env: {
      USDA_API_KEY: 'TEST_KEY',
      USDA_API_BASE: usda.url,
      OFF_BASE: 'http://127.0.0.1:9',
      OFF_FALLBACK_BASE: 'http://127.0.0.1:9',
    },
  });
}

// ---- a stubbed mealforge serving "Garlic Pork Chops" ----

const PORK_CHOPS: {
  id: number;
  title: string;
  servings: number;
  ingredients: Array<{ id: number; name: string; quantity: number | null; unit: string | null }>;
} = {
  id: 77,
  title: 'Garlic Pork Chops',
  servings: 2,
  ingredients: [{ id: 901, name: 'pork chops', quantity: 2, unit: null }],
};

function porkChopsDetail(): MealforgeRecipeDetail {
  return {
    id: PORK_CHOPS.id,
    title: PORK_CHOPS.title,
    description: 'stub',
    servings: PORK_CHOPS.servings,
    prepMinutes: 5,
    cookMinutes: 15,
    tags: [],
    mealTypes: ['dinner'],
    isFavorite: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    stepsMarkdown: '1. Sear.',
    ingredients: PORK_CHOPS.ingredients.map((ing, i) => ({
      id: ing.id,
      name: ing.name,
      quantity: ing.quantity,
      unit: ing.unit,
      section: 'other',
      sortOrder: i,
    })),
  };
}

function stubMealforge(): MealforgeClient {
  return {
    baseUrl: 'http://mealforge.test',
    async listRecipes(): Promise<MealforgeRecipeSummary[]> {
      return [
        {
          id: PORK_CHOPS.id,
          title: PORK_CHOPS.title,
          description: 'stub',
          servings: PORK_CHOPS.servings,
          prepMinutes: 5,
          cookMinutes: 15,
          tags: [],
          mealTypes: ['dinner'],
          isFavorite: false,
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ];
    },
    async getRecipe(id: number): Promise<MealforgeRecipeDetail | null> {
      return id === PORK_CHOPS.id ? porkChopsDetail() : null;
    },
  };
}

// ---- the suites ----

describe('P12 — the display-units preference (storage stays metric)', () => {
  let harness: Harness;
  let app: Hono;

  beforeAll(async () => {
    const usda = await startUsda();
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    harness = { db, usda, foodApi: foodApiFor(usda) };
    app = buildApp(db, { foodApi: harness.foodApi, mealforge: null });
  });

  beforeEach(async () => {
    await setUnitsDisplay(harness.db, 'us');
  });

  afterAll(async () => {
    await harness.usda.close();
  });

  it('AC1 — defaults to us, switches to metric immediately, and reports the weight unit', async () => {
    const fresh = createDb(':memory:');
    migrateDb(fresh, MIGRATIONS);
    expect(await getUnitsDisplay(fresh)).toBe('us');
    fresh.$client.close();

    expect(await trpcQuery<string>(app, 'settings.getUnitsDisplay')).toBe('us');
    // us implies pounds for the weigh-in field
    expect(await trpcQuery<string>(app, 'settings.getUnits')).toBe('lb');

    expect(await trpcMutate<string>(app, 'settings.setUnitsDisplay', { display: 'metric' })).toBe(
      'metric',
    );
    expect(await trpcQuery<string>(app, 'settings.getUnitsDisplay')).toBe('metric');
    expect(await trpcQuery<string>(app, 'settings.getUnits')).toBe('kg');

    // and back
    await trpcMutate<string>(app, 'settings.setUnitsDisplay', { display: 'us' });
    expect(await trpcQuery<string>(app, 'settings.getUnitsDisplay')).toBe('us');
  });

  it('AC1 — the preference survives a process restart (same database file)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hf-p12-'));
    const path = join(dir, 'settings.db');
    try {
      const first = createDb(path);
      migrateDb(first, MIGRATIONS);
      await setUnitsDisplay(first, 'metric');
      first.$client.close();

      const reopened = createDb(path);
      expect(await getUnitsDisplay(reopened)).toBe('metric');
      reopened.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('AC2 — a stored gram value is byte-identical under either display preference', async () => {
    // cache the pork chop, then log exactly 100 g — the scale reading
    const card = await trpcMutate<{ id: number }>(app, 'foods.select', {
      source: 'usda',
      sourceRef: PORK_FDC,
    });
    const date = '2026-12-01';

    await trpcMutate(app, 'diary.logFood', {
      date,
      mealType: 'dinner',
      foodId: card.id,
      quantity: { kind: 'grams', grams: 100 },
    });

    const asUs = await trpcQuery<{
      meals: Record<string, Array<{ grams: number | null; quantityKind: string }>>;
    }>(app, 'diary.getDay', { date });
    const entryUs = asUs.meals.dinner?.[0];
    expect(entryUs?.grams).toBe(100);
    expect(entryUs?.quantityKind).toBe('grams');

    await trpcMutate(app, 'settings.setUnitsDisplay', { display: 'metric' });
    const asMetric = await trpcQuery<{
      meals: Record<string, Array<{ grams: number | null; quantityKind: string }>>;
    }>(app, 'diary.getDay', { date });
    // the row did not move: display is rendering only
    expect(asMetric.meals.dinner?.[0]?.grams).toBe(100);
    expect(asMetric.meals.dinner?.[0]?.quantityKind).toBe('grams');
  });
});

describe('P12 — household portions', () => {
  let harness: Harness;
  let app: Hono;

  beforeAll(async () => {
    const usda = await startUsda();
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    harness = { db, usda, foodApi: foodApiFor(usda) };
    app = buildApp(db, { foodApi: harness.foodApi, mealforge: stubMealforge() });
  });

  afterAll(async () => {
    await harness.usda.close();
  });

  it('AC3 — portions are lazy (one detail call), then cached (zero), and log name + grams', async () => {
    const before = harness.usda.requests.length;

    // the search preview carries no portions — the payload stays as cheap as P11
    const sections = await trpcQuery<
      Array<{ source: string; results: Array<{ sourceRef: string; portions: unknown[] }> }>
    >(app, 'foods.searchLive', { query: 'pork chop' });
    const row = sections
      .find((s) => s.source === 'usda')
      ?.results.find((r) => r.sourceRef === PORK_FDC);
    expect(row?.portions).toEqual([]);
    const afterSearch = harness.usda.requests.length;
    expect(afterSearch - before).toBe(1); // the search call itself

    // opening "+ portions" is the one detail fetch
    const first = await trpcQuery<{
      portions: Array<{ name: string; grams: number }>;
      cached: boolean;
    }>(app, 'foods.portions', { source: 'usda', sourceRef: PORK_FDC });
    expect(first.cached).toBe(false);
    expect(first.portions).toEqual([
      { name: '1 chop', grams: 151 },
      { name: '3 oz', grams: 85 },
    ]);
    const afterDetail = harness.usda.requests.length;
    expect(afterDetail - afterSearch).toBe(1);

    // every later expand is free
    const second = await trpcQuery<{ portions: unknown[]; cached: boolean }>(
      app,
      'foods.portions',
      {
        source: 'usda',
        sourceRef: PORK_FDC,
      },
    );
    expect(second.cached).toBe(true);
    expect(harness.usda.requests.length).toBe(afterDetail);

    // picking a portion caches the food (zero network) and logs the grams
    const card = await trpcMutate<{ id: number }>(app, 'foods.select', {
      source: 'usda',
      sourceRef: PORK_FDC,
    });
    expect(harness.usda.requests.length).toBe(afterDetail);
    const logged = await trpcMutate<{ grams: number; portionName: string | null }>(
      app,
      'diary.logFood',
      {
        date: '2026-12-01',
        mealType: 'lunch',
        foodId: card.id,
        quantity: { kind: 'portion', portionName: '1 chop' },
      },
    );
    expect(logged.grams).toBe(151);
    expect(logged.portionName).toBe('1 chop');
  });

  it('AC5 — a food with no household portion answers [] — nothing is invented', async () => {
    const res = await trpcQuery<{ portions: unknown[]; cached: boolean }>(app, 'foods.portions', {
      source: 'usda',
      sourceRef: CHICKEN_FDC,
    });
    expect(res.portions).toEqual([]);
    expect(res.cached).toBe(false);
  });

  it('AC4 — the Garlic Pork Chops line picks "1 chop" and the nutrition follows the grams', async () => {
    // the portion's grams are the traceable number from the source row
    const portions = await trpcQuery<{ portions: Array<{ name: string; grams: number }> }>(
      app,
      'foods.portions',
      { source: 'usda', sourceRef: PORK_FDC },
    );
    const chop = portions.portions.find((p) => p.name === '1 chop');
    expect(chop?.grams).toBe(151);

    const card = await trpcMutate<{ id: number }>(app, 'foods.select', {
      source: 'usda',
      sourceRef: PORK_FDC,
    });

    const imported = await trpcMutate<{
      recipe: { id: number };
      rows: Array<{ id: number; ingredientText: string }>;
    }>(app, 'recipes.import', { mealforgeRecipeId: PORK_CHOPS.id });
    const line = imported.rows[0];
    expect(line?.ingredientText).toBe('2 pork chops');

    // map the line as TWO chops (2 × 151 g) — the owner picked portions, the
    // service stores grams only
    const grams = (chop?.grams ?? 0) * 2;
    await trpcMutate(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [{ mapId: line?.id, foodId: card.id, grams }],
    });

    const view = await trpcQuery<{
      rows: Array<{ mappedFood: { id: number } | null; grams: number | null }>;
      nutrition: {
        totals: { kcal: number; proteinG: number };
        rawGrams: number;
        per100gRaw: { kcal: number } | null;
        perPortion: { kcal: number } | null;
      } | null;
    }>(app, 'recipes.get', { id: imported.recipe.id });

    expect(view.rows[0]?.mappedFood?.id).toBe(card.id);
    expect(view.rows[0]?.grams).toBe(302);
    expect(view.nutrition?.rawGrams).toBe(302);
    // 192 kcal/100g × 3.02 = 579.84; per-100g is the source row's own value
    expect(view.nutrition?.totals.kcal).toBeCloseTo(579.84, 2);
    expect(view.nutrition?.totals.proteinG).toBeCloseTo(63.118, 3);
    expect(view.nutrition?.per100gRaw?.kcal).toBeCloseTo(192, 6);
    expect(view.nutrition?.perPortion?.kcal).toBeCloseTo(289.92, 2);

    // typing a different weight changes the totals — grams are the truth
    await trpcMutate(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [{ mapId: line?.id, foodId: card.id, grams: 340 }],
    });
    const after = await trpcQuery<{
      nutrition: { totals: { kcal: number }; rawGrams: number } | null;
    }>(app, 'recipes.get', { id: imported.recipe.id });
    expect(after.nutrition?.rawGrams).toBe(340);
    expect(after.nutrition?.totals.kcal).toBeCloseTo(652.8, 2);
    expect(after.nutrition?.totals.kcal).not.toBeCloseTo(579.84, 2);
  });
});

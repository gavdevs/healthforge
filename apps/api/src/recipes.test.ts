// The mealforge bridge suite (P5, FR-11) — the card's acceptance criteria as
// executable checks, all against a stubbed mealforge (zero network):
//
//   AC1  import lands a real-shaped recipe needs-mapping with every line
//   AC2  map-save computes per-100g / per-cooked-gram / per-portion values
//        that match a hand-check of the mapped foods
//   AC3  log_mealforge_recipe logs 412 g to dinner from the snapshot; the
//        instructions teach the retry semantics honestly
//   AC4  bridge vs manual food-by-food logging differ < 20 kcal
//   AC5  an edited-recipe re-sync leaves logged entries untouched and
//        re-maps only the changed lines
//   AC6  fences: 39 tools with the bridge, 37 without, never photos
//        (P6 widened the base surface by log_water + log_fast; the food library
//        writes added create_food/update_food/list_foods/set_food_favorite/
//        get_food_portions)

import {
  BRIDGE_TOOL_CONTRACTS,
  type MealforgeRecipeDetail,
  type MealforgeRecipeSummary,
  TOOL_CONTRACTS,
} from '@healthforge/shared/schemas';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { createFoodApi } from './features/foodapi';
import { createCustomFood, upsertFood } from './features/foods/service';
import type { MealforgeClient } from './features/mealforge/client';
import { coachInstructions } from './mcp/server';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

// ---- tRPC helpers (integration.test.ts's shape) ----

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

/** Query-procedure errors arrive over GET (tRPC refuses POST to queries). */
async function expectTrpcQueryError(
  app: Hono,
  path: string,
  input?: unknown,
): Promise<{ status: number; message: string }> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.request(`/trpc/${path}${qs}`);
  expect(res.ok).toBe(false);
  const errBody = (await res.json()) as { error?: { message?: string } };
  return { status: res.status, message: errBody.error?.message ?? '' };
}

// ---- MCP helpers (mcp.test.ts's shape) ----

const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-06-18',
};

let requestId = 0;

async function rpc(app: Hono, method: string, params?: unknown): Promise<unknown> {
  requestId += 1;
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: MCP_HEADERS,
    body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text
    .split('\n')
    .find((line) => line.startsWith('data:'))
    ?.slice(5)
    .trim();
  const parsed = JSON.parse(dataLine ?? text) as { result?: unknown; error?: { message: string } };
  if (parsed.error) throw new Error(parsed.error.message);
  return parsed.result;
}

async function callTool(
  app: Hono,
  name: string,
  args: unknown,
): Promise<{
  isError: boolean;
  text: string;
}> {
  const result = (await rpc(app, 'tools/call', { name, arguments: args })) as {
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  };
  return { isError: result.isError === true, text: result.content[0]?.text ?? '' };
}

async function callOk<T>(app: Hono, name: string, args: unknown): Promise<T> {
  const result = await callTool(app, name, args);
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.text) as T;
}

async function callErr(app: Hono, name: string, args: unknown): Promise<string> {
  const result = await callTool(app, name, args);
  expect(result.isError).toBe(true);
  return result.text;
}

// ---- the offline food API (tests never touch the network) ----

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

// ---- a stubbed mealforge serving one editable recipe ----

interface StubIngredient {
  id: number;
  name: string;
  quantity: number | null;
  unit: string | null;
}

interface StubRecipe {
  id: number;
  title: string;
  servings: number;
  ingredients: StubIngredient[];
}

function toDetail(r: StubRecipe): MealforgeRecipeDetail {
  return {
    id: r.id,
    title: r.title,
    description: 'stub',
    servings: r.servings,
    prepMinutes: 10,
    cookMinutes: 30,
    tags: [],
    mealTypes: ['dinner'],
    isFavorite: false,
    createdAt: '2026-11-19T03:43:07.518Z',
    stepsMarkdown: '1. Cook it.',
    ingredients: r.ingredients.map((ing, i) => ({
      id: ing.id,
      name: ing.name,
      quantity: ing.quantity,
      unit: ing.unit,
      section: 'other',
      sortOrder: i,
    })),
  };
}

function stubClient(recipe: StubRecipe): MealforgeClient & { setRecipe(next: StubRecipe): void } {
  let current = recipe;
  return {
    baseUrl: 'http://mealforge.test',
    setRecipe(next: StubRecipe) {
      current = next;
    },
    async listRecipes(): Promise<MealforgeRecipeSummary[]> {
      return [
        {
          id: current.id,
          title: current.title,
          description: 'stub',
          servings: current.servings,
          prepMinutes: 10,
          cookMinutes: 30,
          tags: [],
          mealTypes: ['dinner'],
          isFavorite: false,
          createdAt: '2026-11-19T03:43:07.518Z',
        },
      ];
    },
    async getRecipe(id: number): Promise<MealforgeRecipeDetail | null> {
      if (id !== current.id) return null; // mealforge's "no such recipe"
      return toDetail(current);
    },
  };
}

// The test recipe: a 4-serving chili whose lines include a parseable mass
// unit ("1.5 lb"), an unparseable bare count ("2"), and a volume unit ("1 can").
const CHILI: StubRecipe = {
  id: 58,
  title: 'Test Chili',
  servings: 4,
  ingredients: [
    { id: 554, name: 'Test beef', quantity: 1.5, unit: 'lb' },
    { id: 555, name: 'Test onion', quantity: 2, unit: null },
    { id: 556, name: 'Test beans', quantity: 1, unit: 'can' },
  ],
};

// The foods the owner maps to (label-tier per100g values, hand-checkable).
const BEEF = { kcal: 250, proteinG: 26, carbsG: 0, fatG: 15, fiberG: 0, sugarG: 0, sodiumMg: 80 };
const ONION = {
  kcal: 40,
  proteinG: 1.1,
  carbsG: 9.3,
  fatG: 0.1,
  fiberG: 1.7,
  sugarG: 4.2,
  sodiumMg: 4,
};
const BEANS = {
  kcal: 100,
  proteinG: 7,
  carbsG: 18,
  fatG: 0.5,
  fiberG: 6,
  sugarG: 2,
  sodiumMg: 300,
};

// The owner's mapping (grams he weighed or accepted from the "1.5 lb" parse).
const G_BEEF = 680.39;
const G_ONION = 300;
const G_BEANS = 411;
const COOKED_G = 1200;

/** The hand-check: plain arithmetic on the mapped foods, independent of app code. */
function handTotals(): { kcal: number; proteinG: number; carbsG: number; fatG: number } {
  return {
    kcal: (BEEF.kcal * G_BEEF) / 100 + (ONION.kcal * G_ONION) / 100 + (BEANS.kcal * G_BEANS) / 100,
    proteinG:
      (BEEF.proteinG * G_BEEF) / 100 +
      (ONION.proteinG * G_ONION) / 100 +
      (BEANS.proteinG * G_BEANS) / 100,
    carbsG:
      (BEEF.carbsG * G_BEEF) / 100 +
      (ONION.carbsG * G_ONION) / 100 +
      (BEANS.carbsG * G_BEANS) / 100,
    fatG: (BEEF.fatG * G_BEEF) / 100 + (ONION.fatG * G_ONION) / 100 + (BEANS.fatG * G_BEANS) / 100,
  };
}

describe('mealforge bridge — the config gate (FR-11)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db, { foodApi: offlineFoodApi() }); // no mealforge: unset hides it entirely
  });

  it('reports the bridge disabled and refuses its routes', async () => {
    const bridge = await trpcQuery<{ enabled: boolean; mealforgeUrl: string | null }>(
      app,
      'recipes.bridge',
    );
    expect(bridge).toEqual({ enabled: false, mealforgeUrl: null });

    const refusal = await expectTrpcError(app, 'recipes.import', { mealforgeRecipeId: 58 });
    expect(refusal.status).toBe(412);
    expect(refusal.message).toContain('not configured');

    const listRefusal = await expectTrpcQueryError(app, 'recipes.chefList', {});
    expect(listRefusal.status).toBe(412);
    expect(listRefusal.message).toContain('not configured');
  });
});

describe('mealforge bridge — import, mapping, logging (the P5 acceptance)', () => {
  let db: Db;
  let app: Hono;
  let stub: ReturnType<typeof stubClient>;
  let beefId: number;
  let onionId: number;
  let beansId: number;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    stub = stubClient({ ...CHILI, ingredients: CHILI.ingredients.map((i) => ({ ...i })) });
    app = buildApp(db, { foodApi: offlineFoodApi(), mealforge: stub });

    const beef = await createCustomFood(db, {
      name: 'Test beef',
      brand: null,
      per100g: BEEF,
      portions: [],
    });
    const onion = await createCustomFood(db, {
      name: 'Test onion',
      brand: null,
      per100g: ONION,
      portions: [],
    });
    const beans = await createCustomFood(db, {
      name: 'Test beans',
      brand: null,
      per100g: BEANS,
      portions: [],
    });
    beefId = beef.id;
    onionId = onion.id;
    beansId = beans.id;
  });

  it('AC1 — import lands the recipe needs-mapping with every ingredient line', async () => {
    const bridge = await trpcQuery<{ enabled: boolean; mealforgeUrl: string }>(
      app,
      'recipes.bridge',
    );
    expect(bridge.enabled).toBe(true);
    expect(bridge.mealforgeUrl).toBe('http://mealforge.test');

    const chef = await trpcQuery<{ recipes: MealforgeRecipeSummary[] }>(
      app,
      'recipes.chefList',
      {},
    );
    expect(chef.recipes[0]?.title).toBe('Test Chili');

    const imported = await trpcMutate<{
      recipe: { id: number; matchState: string; servings: number };
      rows: Array<{
        ingredientText: string;
        quantity: number | null;
        unit: string | null;
        mappedFood: unknown;
      }>;
      resynced: boolean;
    }>(app, 'recipes.import', { mealforgeRecipeId: 58 });

    expect(imported.resynced).toBe(false);
    expect(imported.recipe.matchState).toBe('needs-mapping');
    expect(imported.recipe.servings).toBe(4);
    // every line present, in mealforge's order, rendered the way the screen shows them
    expect(imported.rows.map((r) => r.ingredientText)).toEqual([
      '1.5 lb Test beef',
      '2 Test onion',
      '1 can Test beans',
    ]);
    // mealforge's quantity + unit ride along for the grams parser
    expect(imported.rows.map((r) => [r.quantity, r.unit])).toEqual([
      [1.5, 'lb'],
      [2, null],
      [1, 'can'],
    ]);
    for (const row of imported.rows) expect(row.mappedFood).toBeNull();

    // retry-safe: a repeat re-syncs in place, never duplicates
    const again = await trpcMutate<{ recipe: { id: number }; resynced: boolean }>(
      app,
      'recipes.import',
      { mealforgeRecipeId: 58 },
    );
    expect(again.resynced).toBe(true);
    expect(again.recipe.id).toBe(imported.recipe.id);
    const mirrors = await trpcQuery<{ recipes: Array<{ mealforgeRecipeId: number }> }>(
      app,
      'recipes.list',
    );
    expect(mirrors.recipes).toHaveLength(1);
  });

  it('AC2 — the mapping save computes values matching a hand-check; cooked weight flips the basis', async () => {
    const imported = await trpcMutate<{
      recipe: { id: number };
      rows: Array<{ id: number; ingredientText: string }>;
    }>(app, 'recipes.import', { mealforgeRecipeId: 58 });
    const [beefRow, onionRow, beansRow] = imported.rows;
    if (beefRow === undefined || onionRow === undefined || beansRow === undefined) {
      throw new Error('import did not return three rows');
    }

    // partial save is allowed and honest: still needs-mapping, nutrition from the mapped subset
    const partial = await trpcMutate<{
      recipe: { matchState: string };
      nutrition: { totals: { kcal: number } } | null;
    }>(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [{ mapId: beefRow.id, foodId: beefId, grams: G_BEEF }],
    });
    expect(partial.recipe.matchState).toBe('needs-mapping');
    expect(partial.nutrition?.totals.kcal).toBeCloseTo((BEEF.kcal * G_BEEF) / 100, 4);

    // half-mapped rows are refused, never guessed
    const half = await expectTrpcError(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [{ mapId: onionRow.id, foodId: onionId, grams: null }],
    });
    expect(half.status).toBeGreaterThanOrEqual(400);

    // a row from another recipe is refused
    const foreign = await expectTrpcError(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [{ mapId: 999, foodId: beefId, grams: 100 }],
    });
    expect(foreign.message).toContain('does not belong');

    // the full mapping
    const saved = await trpcMutate<{
      recipe: { matchState: string };
      nutrition: {
        totals: { kcal: number; proteinG: number; carbsG: number; fatG: number };
        rawGrams: number;
        per100gRaw: { kcal: number };
        perCookedGram: { kcal: number } | null;
        perPortion: { kcal: number };
      } | null;
    }>(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [
        { mapId: beefRow.id, foodId: beefId, grams: G_BEEF },
        { mapId: onionRow.id, foodId: onionId, grams: G_ONION },
        { mapId: beansRow.id, foodId: beansId, grams: G_BEANS },
      ],
    });
    expect(saved.recipe.matchState).toBe('mapped');

    const hand = handTotals();
    const rawGrams = G_BEEF + G_ONION + G_BEANS;
    expect(saved.nutrition?.totals.kcal).toBeCloseTo(hand.kcal, 4);
    expect(saved.nutrition?.totals.proteinG).toBeCloseTo(hand.proteinG, 4);
    expect(saved.nutrition?.rawGrams).toBeCloseTo(rawGrams, 4);
    // no cooked weight yet: per-cooked-gram is null, per-100g is the raw basis
    expect(saved.nutrition?.perCookedGram).toBeNull();
    expect(saved.nutrition?.per100gRaw.kcal).toBeCloseTo((hand.kcal * 100) / rawGrams, 4);
    expect(saved.nutrition?.perPortion.kcal).toBeCloseTo(hand.kcal / 4, 4);

    // weigh the finished pot once → the basis flips per cooked gram
    const cooked = await trpcMutate<{
      recipe: { matchState: string; cookedWeightGrams: number };
      nutrition: { perCookedGram: { kcal: number }; perPortion: { kcal: number } };
    }>(app, 'recipes.setCookedWeight', {
      recipeId: imported.recipe.id,
      cookedWeightGrams: COOKED_G,
    });
    expect(cooked.recipe.cookedWeightGrams).toBe(COOKED_G);
    expect(cooked.nutrition.perCookedGram.kcal).toBeCloseTo((hand.kcal * 100) / COOKED_G, 4);
    expect(cooked.nutrition.perPortion.kcal).toBeCloseTo(hand.kcal / 4, 4);

    // the stored food row: recipe-provenance, per cooked gram, portion = basis/servings
    const search = await trpcQuery<{
      results: Array<{
        id: number;
        source: string;
        provenance: string;
        per100g: { kcal: number | null };
        portions: Array<{ name: string; grams: number }>;
      }>;
    }>(app, 'foods.searchLocal', { query: 'chili' });
    const recipeFood = search.results.find((r) => r.source === 'recipe');
    expect(recipeFood).toBeDefined();
    expect(recipeFood?.provenance).toBe('recipe');
    expect(recipeFood?.per100g.kcal).toBeCloseTo((hand.kcal * 100) / COOKED_G, 4);
    expect(recipeFood?.portions).toEqual([{ name: '1 portion', grams: COOKED_G / 4 }]);

    // ranked below lab (spec §2.1): a lab food with the same token wins the top slot
    await upsertFood(db, {
      source: 'usda',
      sourceRef: 'lab-1',
      barcode: null,
      name: 'Chili powder, lab grade',
      brand: null,
      provenance: 'lab',
      nutrientCount: 7,
      per100g: { kcal: 300, proteinG: 10, carbsG: 50, fatG: 5 },
      micros: {},
      portions: [],
      searchText: '',
    });
    const ranked = await trpcQuery<{ results: Array<{ provenance: string }> }>(
      app,
      'foods.searchLocal',
      { query: 'chili' },
    );
    expect(ranked.results[0]?.provenance).toBe('lab');
    expect(ranked.results.some((r) => r.provenance === 'recipe')).toBe(true);
  });

  it('AC3 + AC4 — chat logging from the snapshot, within 20 kcal of the manual path', async () => {
    // import + map + weigh (the owner's one-time work, via the same service the web calls)
    const imported = await trpcMutate<{
      recipe: { id: number };
      rows: Array<{ id: number }>;
    }>(app, 'recipes.import', { mealforgeRecipeId: 58 });
    const [beefRow, onionRow, beansRow] = imported.rows;
    if (beefRow === undefined || onionRow === undefined || beansRow === undefined) {
      throw new Error('import did not return three rows');
    }
    await trpcMutate(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [
        { mapId: beefRow.id, foodId: beefId, grams: G_BEEF },
        { mapId: onionRow.id, foodId: onionId, grams: G_ONION },
        { mapId: beansRow.id, foodId: beansId, grams: G_BEANS },
      ],
    });
    await trpcMutate(app, 'recipes.setCookedWeight', {
      recipeId: imported.recipe.id,
      cookedWeightGrams: COOKED_G,
    });

    // the bridge stays closed for an imported-but-unmapped recipe: clear one
    // row's mapping, confirm the refusal names the web mapping screen, restore
    await trpcMutate(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [{ mapId: beansRow.id, foodId: null, grams: null }],
    });
    const unmapped = await callErr(app, 'log_mealforge_recipe', {
      mealType: 'dinner',
      recipeId: 58,
      grams: 412,
    });
    expect(unmapped).toContain('needs-mapping');
    expect(unmapped).toContain('web');
    // restore the full mapping for the logging flow
    await trpcMutate(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [{ mapId: beansRow.id, foodId: beansId, grams: G_BEANS }],
    });

    // the kitchen-scale moment: 412 g of the cooked pot to dinner
    const logged = await callOk<{
      entry: { id: number; kcal: number; grams: number; mealType: string; name: string };
      recipe: { title: string; servings: number };
      basis: string;
      note: string;
    }>(app, 'log_mealforge_recipe', { mealType: 'dinner', recipeId: 58, grams: 412 });
    expect(logged.entry.mealType).toBe('dinner');
    expect(logged.entry.name).toBe('Test Chili');
    expect(logged.entry.grams).toBe(412);
    expect(logged.basis).toBe('cooked');
    const hand = handTotals();
    expect(logged.entry.kcal).toBeCloseTo((hand.kcal * 412) / COOKED_G, 4);
    expect(logged.note).toContain('cooked');

    // NOT retry-safe — the honest double-log (asserted, then cleaned up)
    await callOk(app, 'log_mealforge_recipe', { mealType: 'dinner', recipeId: 58, grams: 412 });
    const dupCount = db.$client
      .prepare('SELECT COUNT(*) AS c FROM diary_entries WHERE grams = 412')
      .get() as { c: number };
    expect(dupCount.c).toBe(2);
    db.$client.prepare('DELETE FROM diary_entries WHERE id = ?').run(logged.entry.id + 1);

    // portions ride the same rails: 0.5 of a 300 g cooked portion
    const byPortions = await callOk<{
      entry: { kcal: number; grams: number };
      portionGrams: number;
    }>(app, 'log_mealforge_recipe', { mealType: 'lunch', recipeId: 58, portions: 0.5 });
    expect(byPortions.portionGrams).toBe(COOKED_G / 4);
    expect(byPortions.entry.grams).toBeCloseTo((COOKED_G / 4) * 0.5, 4);
    expect(byPortions.entry.kcal).toBeCloseTo((hand.kcal * (COOKED_G / 8)) / COOKED_G, 4);

    // AC4 — the accuracy claim: the same recipe logged manually, food by food,
    // with the same foods at proportionally identical grams
    const fraction = 412 / COOKED_G;
    for (const [foodId, grams] of [
      [beefId, G_BEEF * fraction],
      [onionId, G_ONION * fraction],
      [beansId, G_BEANS * fraction],
    ] as const) {
      await callOk(app, 'log_food', { mealType: 'snack', foodId, grams });
    }
    const manualKcal = (
      db.$client
        .prepare("SELECT SUM(kcal) AS s FROM diary_entries WHERE meal_type = 'snack'")
        .get() as { s: number }
    ).s;
    const bridgeKcal = logged.entry.kcal;
    expect(Math.abs(bridgeKcal - manualKcal)).toBeLessThan(20);

    // the instructions teach the retry semantics honestly
    const instructions = coachInstructions({ mealforge: true });
    expect(instructions).toContain('import_mealforge_recipe: retry-safe; re-syncs in place');
    expect(instructions).toContain('log_mealforge_recipe: NOT retry-safe; repeat double-logs');
    // The base block is pinned under 2,000 chars; the bridge variant adds the
    // RECIPES sentence and the two bridge rows on top, and a new base tool
    // grows it by its own name. get_band_ladder took the bridge block to 2,015
    // (the base block is still 1,957), so the bridge budget is the base budget
    // plus its own ~60-char segment. Neither cap is a correctness gate — they
    // exist to catch bloat, so the next tool trims prose rather than raising
    // this again.
    expect(instructions.length).toBeLessThan(2_100);
  });

  it('AC5 — an edited-recipe re-sync protects history and re-maps only the changed lines', async () => {
    const imported = await trpcMutate<{
      recipe: { id: number };
      rows: Array<{ id: number; ingredientText: string }>;
    }>(app, 'recipes.import', { mealforgeRecipeId: 58 });
    const [beefRow, onionRow, beansRow] = imported.rows;
    if (beefRow === undefined || onionRow === undefined || beansRow === undefined) {
      throw new Error('import did not return three rows');
    }
    await trpcMutate(app, 'recipes.map', {
      recipeId: imported.recipe.id,
      rows: [
        { mapId: beefRow.id, foodId: beefId, grams: G_BEEF },
        { mapId: onionRow.id, foodId: onionId, grams: G_ONION },
        { mapId: beansRow.id, foodId: beansId, grams: G_BEANS },
      ],
    });
    await trpcMutate(app, 'recipes.setCookedWeight', {
      recipeId: imported.recipe.id,
      cookedWeightGrams: COOKED_G,
    });
    await callOk(app, 'log_mealforge_recipe', { mealType: 'dinner', recipeId: 58, grams: 412 });
    const before = db.$client
      .prepare('SELECT * FROM diary_entries WHERE grams = 412')
      .get() as Record<string, unknown>;

    // Chef edits: beef line untouched, onion gone, beans reworded, cumin added
    stub.setRecipe({
      id: 58,
      title: 'Test Chili v2',
      servings: 5,
      ingredients: [
        { id: 554, name: 'Test beef', quantity: 1.5, unit: 'lb' },
        { id: 560, name: 'Test beans', quantity: 2, unit: 'can' },
        { id: 561, name: 'Test cumin', quantity: 1, unit: 'tsp' },
      ],
    });

    const resynced = await trpcMutate<{
      recipe: {
        id: number;
        title: string;
        servings: number;
        matchState: string;
        cookedWeightGrams: number;
      };
      rows: Array<{
        ingredientText: string;
        mappedFood: { name: string } | null;
        grams: number | null;
      }>;
      resynced: boolean;
    }>(app, 'recipes.import', { mealforgeRecipeId: 58 });

    expect(resynced.resynced).toBe(true);
    expect(resynced.recipe.title).toBe('Test Chili v2');
    expect(resynced.recipe.servings).toBe(5);
    // the owner's pot weigh-in is his measurement — Chef's edit never clears it
    expect(resynced.recipe.cookedWeightGrams).toBe(COOKED_G);
    // changed lines alone return to needs-mapping
    expect(resynced.recipe.matchState).toBe('needs-mapping');

    const byText = new Map(resynced.rows.map((r) => [r.ingredientText, r]));
    // the unchanged line kept the owner's mapping exactly
    expect(byText.get('1.5 lb Test beef')).toMatchObject({
      mappedFood: { name: 'Test beef' },
      grams: G_BEEF,
    });
    // the reworded line and the new line are unmapped; the onion row is gone
    expect(byText.get('2 can Test beans')?.mappedFood).toBeNull();
    expect(byText.get('2 can Test beans')?.grams).toBeNull();
    expect(byText.get('1 tsp Test cumin')?.mappedFood).toBeNull();
    expect(byText.has('2 Test onion')).toBe(false);
    expect(resynced.rows).toHaveLength(3);

    // snapshot rule: the logged entry is untouched, byte for byte
    const after = db.$client
      .prepare('SELECT * FROM diary_entries WHERE grams = 412')
      .get() as Record<string, unknown>;
    expect(after).toEqual(before);

    // and the bridge stays closed until the owner re-maps
    const refusal = await callErr(app, 'log_mealforge_recipe', {
      mealType: 'dinner',
      recipeId: 58,
      grams: 300,
    });
    expect(refusal).toContain('needs-mapping');

    // the unknown id answers not-found, not a mystery error
    const ghost = await callErr(app, 'import_mealforge_recipe', { mealforgeRecipeId: 999 });
    expect(ghost).toContain('no recipe 999');
  });

  it('AC6 — the MCP surface with the bridge: exactly 39 tools, never photos', async () => {
    const tools = (await rpc(app, 'tools/list')) as {
      tools: Array<{ name: string; description?: string }>;
    };
    const names = tools.tools.map((t) => t.name).sort();
    expect(tools.tools).toHaveLength(39);
    expect(names).toEqual(
      [...TOOL_CONTRACTS, ...BRIDGE_TOOL_CONTRACTS].map((row) => row.tool).sort(),
    );
    expect(names).toContain('lookup_barcode');
    expect(names).toContain('band_force');
    expect(names).toContain('import_mealforge_recipe');
    expect(names).toContain('log_mealforge_recipe');
    // the P6 trackers ride the base surface
    expect(names).toContain('log_water');
    expect(names).toContain('log_fast');
    // the P4 fence holds on the widened surface
    expect(names.join()).not.toMatch(/photo|image|picture/i);
    for (const tool of tools.tools) {
      expect(`${tool.name} ${tool.description ?? ''}`).not.toMatch(/photo|picture/i);
    }
  });
});

// Scripted P5 verification (card AC1–AC5, live): drives the bridge against a
// running instance configured with a reachable mealforge — the whole card
// story in one pass:
//
//   1. imports the real Winter Chili (mealforge #58, 18 lines, 5 servings)
//      and asserts it lands needs-mapping with every ingredient line (AC1)
//   2. maps all 18 lines (foods seeded through the app's own custom-food
//      route, grams the "owner" chose — the 1.5 lb beef line accepting the
//      mass-parser prefill), weighs the cooked pot once, and asserts the
//      computed per-100g / per-cooked-gram / per-portion values match this
//      script's own hand-check (AC2, scripted half)
//   3. logs 412 g to dinner over MCP from the snapshot, with the
//      instructions teaching the retry semantics honestly (AC3)
//   4. logs the same recipe manually, food by food, at proportionally
//      identical grams — the totals must differ < 20 kcal (AC4, FR-11)
//   5. re-imports (re-sync) and asserts the mapping survives and the
//      logged entry is untouched, byte for byte (AC5, live half — the
//      edited-recipe simulation lives in recipes.test.ts's stub suite)
//
//   pnpm --dir apps/api exec tsx ../../scripts/p5-bridge-check.ts [base-url]
//
// WRITES — point it at a cold-boot or scratch instance. Zero network beyond
// the configured MEALFORGE_URL and the app itself.
import { createRequire } from 'node:module';

// the shared parser resolves through apps/api's dependency graph on purpose
// (same note as scripts/mcp-push-plan.ts): the repo root does not link the
// workspace packages, apps/api does
const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const sharedUtils = (await import(
  requireFromApi.resolve('@healthforge/shared/utils')
)) as typeof import('@healthforge/shared/utils');

const BASE = process.argv[2] ?? 'http://localhost:3000';
const RECIPE_ID = 58; // Winter Chili (Bean-Free Base) — the dev target's real recipe

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function ok(what: string): void {
  console.log(`    ok: ${what}`);
}

// ---- the foods the "owner" maps to (label-tier per100g, honest values) ----

interface SeedFood {
  name: string;
  per100g: { kcal: number; proteinG: number; carbsG: number; fatG: number };
}

const SEED_FOODS: SeedFood[] = [
  { name: 'ground beef 85/15', per100g: { kcal: 250, proteinG: 26, carbsG: 0, fatG: 15 } },
  { name: 'yellow onion', per100g: { kcal: 40, proteinG: 1.1, carbsG: 9.3, fatG: 0.1 } },
  { name: 'garlic', per100g: { kcal: 149, proteinG: 6.4, carbsG: 33, fatG: 0.5 } },
  { name: 'bell pepper', per100g: { kcal: 26, proteinG: 1, carbsG: 6, fatG: 0.3 } },
  { name: 'canned diced tomatoes', per100g: { kcal: 18, proteinG: 0.9, carbsG: 4, fatG: 0.1 } },
  { name: 'tomato paste', per100g: { kcal: 82, proteinG: 4.3, carbsG: 18.9, fatG: 0.5 } },
  { name: 'beef broth', per100g: { kcal: 8, proteinG: 0.6, carbsG: 0.7, fatG: 0.2 } },
  { name: 'chili powder', per100g: { kcal: 282, proteinG: 13, carbsG: 49.7, fatG: 14.3 } },
  { name: 'cumin', per100g: { kcal: 375, proteinG: 17.8, carbsG: 44.2, fatG: 22.3 } },
  { name: 'oregano', per100g: { kcal: 265, proteinG: 9, carbsG: 68.7, fatG: 4.3 } },
  { name: 'cocoa powder', per100g: { kcal: 228, proteinG: 19.6, carbsG: 57.9, fatG: 13.7 } },
  { name: 'pinto beans canned', per100g: { kcal: 91, proteinG: 6, carbsG: 16, fatG: 0.7 } },
  { name: 'white rice dry', per100g: { kcal: 365, proteinG: 7.1, carbsG: 80, fatG: 0.7 } },
  { name: 'cheddar cheese', per100g: { kcal: 403, proteinG: 25, carbsG: 1.3, fatG: 33 } },
  { name: 'sour cream', per100g: { kcal: 198, proteinG: 2.4, carbsG: 4.6, fatG: 19.4 } },
  { name: 'avocado', per100g: { kcal: 160, proteinG: 2, carbsG: 8.5, fatG: 14.7 } },
  { name: 'salt', per100g: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 } },
  { name: 'black pepper', per100g: { kcal: 251, proteinG: 10.4, carbsG: 63.9, fatG: 3.3 } },
];

// the owner's mapping: line text (as mealforge renders it) → food + grams.
// The beef line accepts the parser's own prefill (1.5 lb → 680.39 g).
const MAPPING: Array<{ line: string; food: string; grams: number }> = [
  { line: '1.5 lb ground beef', food: 'ground beef 85/15', grams: 680.39 },
  { line: '1 yellow onion', food: 'yellow onion', grams: 150 },
  { line: '4 clove garlic', food: 'garlic', grams: 12 },
  { line: '1 bell pepper', food: 'bell pepper', grams: 120 },
  { line: '2 can canned diced tomatoes', food: 'canned diced tomatoes', grams: 800 },
  { line: '2 tbsp tomato paste', food: 'tomato paste', grams: 32 },
  { line: '1 cup beef broth', food: 'beef broth', grams: 240 },
  { line: '3 tbsp chili powder', food: 'chili powder', grams: 21 },
  { line: '1 tbsp cumin', food: 'cumin', grams: 8 },
  { line: '2 tsp oregano', food: 'oregano', grams: 4 },
  { line: '1 tsp cocoa powder', food: 'cocoa powder', grams: 3 },
  { line: '2 can pinto beans', food: 'pinto beans canned', grams: 460 },
  { line: '2 cup white rice', food: 'white rice dry', grams: 370 },
  { line: '1 cup cheddar cheese', food: 'cheddar cheese', grams: 113 },
  { line: '0.5 cup sour cream', food: 'sour cream', grams: 115 },
  { line: '1 avocado', food: 'avocado', grams: 150 },
  { line: 'salt', food: 'salt', grams: 4 },
  { line: 'black pepper', food: 'black pepper', grams: 2 },
];

const COOKED_G = 2900; // the owner's one-time pot weigh-in
const LOG_GRAMS = 412; // the kitchen-scale moment

// ---- HTTP helpers (tRPC raw-JSON GET + POST, MCP streamable) ----

async function trpcQuery<T>(path: string, input?: unknown): Promise<T> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await fetch(`${BASE}/trpc/${path}${qs}`);
  if (!res.ok) fail(`tRPC ${path} answered ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { result: { data: T } };
  return body.result.data;
}

async function trpcMutate<T>(path: string, input: unknown): Promise<T> {
  const res = await fetch(`${BASE}/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) fail(`tRPC ${path} answered ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { result: { data: T } };
  return body.result.data;
}

async function mcpCall<T>(name: string, args: unknown): Promise<T> {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  if (!res.ok) fail(`MCP ${name} answered ${res.status}`);
  const text = await res.text();
  const dataLine = text
    .split('\n')
    .find((line) => line.startsWith('data:'))
    ?.slice(5)
    .trim();
  const parsed = JSON.parse(dataLine ?? text) as {
    result?: { content: Array<{ type: string; text: string }>; isError?: boolean };
    error?: { message: string };
  };
  if (parsed.error) fail(`MCP ${name}: ${parsed.error.message}`);
  const result = parsed.result;
  if (result === undefined) fail(`MCP ${name} returned no result`);
  if (result.isError) fail(`MCP ${name} errored: ${result.content[0]?.text}`);
  return JSON.parse(result.content[0]?.text ?? 'null') as T;
}

// ---- the hand-check: plain arithmetic, independent of app code ----

interface Totals {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

function handTotals(): Totals {
  const totals: Totals = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 };
  for (const m of MAPPING) {
    const food = SEED_FOODS.find((f) => f.name === m.food);
    if (food === undefined) fail(`no seed food ${m.food}`);
    totals.kcal += (food.per100g.kcal * m.grams) / 100;
    totals.proteinG += (food.per100g.proteinG * m.grams) / 100;
    totals.carbsG += (food.per100g.carbsG * m.grams) / 100;
    totals.fatG += (food.per100g.fatG * m.grams) / 100;
  }
  return totals;
}

const close = (actual: number, expected: number, what: string, eps = 0.05): void => {
  if (Math.abs(actual - expected) > eps) fail(`${what}: got ${actual}, expected ${expected}`);
  ok(`${what} = ${Math.round(actual * 100) / 100}`);
};

// ---- the run ----

console.log(`==> HealthForge P5 bridge check against ${BASE}`);

console.log('==> AC1 — import the real Winter Chili (mealforge #58)');
const bridge = await trpcQuery<{ enabled: boolean; mealforgeUrl: string | null }>('recipes.bridge');
if (!bridge.enabled) fail(`the bridge is not configured on ${BASE} — set MEALFORGE_URL`);
console.log(`    bridge enabled → ${bridge.mealforgeUrl}`);

const imported = await trpcMutate<{
  recipe: { id: number; matchState: string; servings: number; title: string };
  rows: Array<{ id: number; ingredientText: string; quantity: number | null; unit: string | null }>;
  resynced: boolean;
}>('recipes.import', { mealforgeRecipeId: RECIPE_ID });

if (imported.resynced) fail('first import reported resynced — scratch DB expected');
if (imported.recipe.matchState !== 'needs-mapping')
  fail(`matchState ${imported.recipe.matchState}`);
if (imported.recipe.servings !== 5) fail(`servings ${imported.recipe.servings}`);
if (imported.rows.length !== 18) fail(`expected 18 lines, got ${imported.rows.length}`);
ok(`"${imported.recipe.title}" needs-mapping with all 18 lines`);

// the mass parser prefill the mapping screen would show for the beef line
const beefPrefill = sharedUtils.parseQuantityToGrams(1.5, 'lb');
if (beefPrefill === null || Math.abs(beefPrefill - 680.39) > 0.01)
  fail(`parser prefill for "1.5 lb" was ${beefPrefill}`);
ok('client prefill: "1.5 lb" parses to 680.39 g');
const canParse = sharedUtils.parseQuantityToGrams(2, 'can');
if (canParse !== null) fail('the parser guessed a can — no invented densities');
ok('client prefill: "2 can" honestly leaves grams to the owner');

console.log('==> AC2 (scripted) — map all 18 lines, weigh the pot, hand-check the math');
// seed the foods through the app's own custom-food route (the owner's pantry)
const foodIds = new Map<string, number>();
for (const food of SEED_FOODS) {
  const created = await trpcMutate<{ id: number }>('foods.createCustom', {
    name: food.name,
    brand: null,
    per100g: food.per100g,
    portions: [],
  });
  foodIds.set(food.name, created.id);
}
ok(`seeded ${SEED_FOODS.length} foods through foods.createCustom`);

const byLine = new Map(imported.rows.map((r) => [r.ingredientText, r]));
const saveRows = MAPPING.map((m) => {
  const row = byLine.get(m.line);
  if (row === undefined) fail(`import is missing the line "${m.line}"`);
  const foodId = foodIds.get(m.food);
  if (foodId === undefined) fail(`no seeded food for ${m.food}`);
  return { mapId: row.id, foodId, grams: m.grams };
});
const saved = await trpcMutate<{
  recipe: { matchState: string };
  nutrition: {
    totals: { kcal: number; proteinG: number; carbsG: number; fatG: number };
    rawGrams: number;
    per100gRaw: { kcal: number };
    perCookedGram: { kcal: number } | null;
    perPortion: { kcal: number; proteinG: number };
  } | null;
}>('recipes.map', { recipeId: imported.recipe.id, rows: saveRows });
if (saved.recipe.matchState !== 'mapped')
  fail(`matchState ${saved.recipe.matchState} after full save`);
if (saved.nutrition === null) fail('no nutrition after full save');

const hand = handTotals();
const rawGrams = MAPPING.reduce((acc, m) => acc + m.grams, 0);
close(saved.nutrition.totals.kcal, hand.kcal, 'whole-recipe kcal');
close(saved.nutrition.totals.proteinG, hand.proteinG, 'whole-recipe protein');
close(saved.nutrition.rawGrams, rawGrams, 'raw grams');
close(saved.nutrition.per100gRaw.kcal, (hand.kcal * 100) / rawGrams, 'per-100g raw kcal');

// no cooked weight yet → per-cooked-gram must be null (the honest fallback)
if (saved.nutrition.perCookedGram !== null) fail('per-cooked-gram exists before a pot weight');

const cooked = await trpcMutate<{
  recipe: { matchState: string };
  nutrition: { perCookedGram: { kcal: number }; perPortion: { kcal: number; proteinG: number } };
}>('recipes.setCookedWeight', { recipeId: imported.recipe.id, cookedWeightGrams: COOKED_G });
close(cooked.nutrition.perCookedGram.kcal, (hand.kcal * 100) / COOKED_G, 'per-100g cooked kcal');
close(cooked.nutrition.perPortion.kcal, hand.kcal / 5, 'per-portion kcal (5 servings)');
close(cooked.nutrition.perPortion.proteinG, hand.proteinG / 5, 'per-portion protein');

// the stored food row: recipe-provenance, per cooked gram, in local search
const search = await trpcQuery<{
  results: Array<{
    source: string;
    provenance: string;
    per100g: { kcal: number | null };
    portions: Array<{ name: string; grams: number }>;
  }>;
}>('foods.searchLocal', { query: 'chili' });
const recipeFood = search.results.find((r) => r.source === 'recipe');
if (recipeFood === undefined) fail('the mapped recipe is not in local food search');
if (recipeFood.provenance !== 'recipe') fail(`provenance ${recipeFood.provenance}`);
close(
  recipeFood.per100g.kcal ?? 0,
  (hand.kcal * 100) / COOKED_G,
  'stored food per-cooked-gram kcal',
);
if (
  recipeFood.portions.length !== 1 ||
  Math.abs(recipeFood.portions[0].grams - COOKED_G / 5) > 0.01
)
  fail(`portion grams ${JSON.stringify(recipeFood.portions)}`);
ok(`recipe food ranks in local search (provenance recipe, portion ${Math.round(COOKED_G / 5)} g)`);

console.log('==> AC3 — 412 g of the chili to dinner, from the snapshot, over MCP');
const instructionsRes = await fetch(`${BASE}/mcp`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
  },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 0,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'p5-check', version: '0.0.0' },
    },
  }),
});
const initText = (await instructionsRes.text())
  .split('\n')
  .find((line) => line.startsWith('data:'))
  ?.slice(5)
  .trim();
const init = JSON.parse(initText ?? '{}') as {
  result?: { serverInfo: { version: string }; instructions: string };
};
if (init.result?.serverInfo.version !== '0.5.0')
  fail(`server version ${init.result?.serverInfo.version}`);
const instructions = init.result?.instructions ?? '';
if (!instructions.includes('import_mealforge_recipe')) fail('instructions never mention import');
if (!instructions.includes('log_mealforge_recipe')) fail('instructions never mention the log tool');
if (!instructions.includes('NOT retry-safe'))
  fail('instructions do not teach the double-log honestly');
ok(`instructions teach the retry semantics (${instructions.length} chars, v0.5.0)`);

const logged = await mcpCall<{
  entry: { kcal: number; grams: number; mealType: string; name: string };
  basis: string;
  note: string;
}>('log_mealforge_recipe', { mealType: 'dinner', recipeId: RECIPE_ID, grams: LOG_GRAMS });
if (logged.entry.mealType !== 'dinner') fail(`mealType ${logged.entry.mealType}`);
if (logged.entry.name !== imported.recipe.title) fail(`entry name ${logged.entry.name}`);
if (logged.basis !== 'cooked') fail(`basis ${logged.basis}`);
close(logged.entry.kcal, (hand.kcal * LOG_GRAMS) / COOKED_G, 'bridge 412 g entry kcal');
ok(`note: ${logged.note}`);

// the logged entry, raw, for the re-sync byte-compare below — the app's own
// local-day convention, not UTC (the server logs to its local calendar day)
const today = sharedUtils.todayKey();
const diaryBefore = await trpcQuery<{
  meals: Record<string, Array<{ name: string; kcal: number; grams: number | null }>>;
}>('diary.getDay', { date: today });
const before = diaryBefore.meals.dinner.find((e) => e.grams === LOG_GRAMS);
if (before === undefined) fail('the 412 g entry is not in the diary day view');

console.log('==> AC4 — the same recipe, logged manually food by food (< 20 kcal)');
const fraction = LOG_GRAMS / COOKED_G;
let manualKcal = 0;
for (const m of MAPPING) {
  const foodId = foodIds.get(m.food);
  if (foodId === undefined) fail(`no seeded food for ${m.food}`);
  const entry = await mcpCall<{ kcal: number }>('log_food', {
    mealType: 'snack',
    foodId,
    grams: m.grams * fraction,
  });
  manualKcal += entry.kcal;
}
const bridgeKcal = logged.entry.kcal;
const drift = Math.abs(bridgeKcal - manualKcal);
if (drift >= 20) fail(`bridge ${bridgeKcal} vs manual ${manualKcal} — drift ${drift} kcal`);
ok(
  `bridge ${Math.round(bridgeKcal)} kcal vs manual ${Math.round(manualKcal)} kcal — drift ${Math.round(drift * 100) / 100} kcal < 20`,
);

console.log('==> AC5 (live half) — re-sync the unchanged recipe: mapping + history hold');
const resynced = await trpcMutate<{
  recipe: { matchState: string; cookedWeightGrams: number };
  rows: Array<{
    ingredientText: string;
    mappedFood: { name: string } | null;
    grams: number | null;
  }>;
  resynced: boolean;
}>('recipes.import', { mealforgeRecipeId: RECIPE_ID });
if (!resynced.resynced) fail('re-import did not report resynced');
if (resynced.recipe.matchState !== 'mapped')
  fail(`matchState ${resynced.recipe.matchState} after no-op re-sync`);
if (resynced.recipe.cookedWeightGrams !== COOKED_G)
  fail('the cooked weight did not survive re-sync');
const beefRow = resynced.rows.find((r) => r.ingredientText === '1.5 lb ground beef');
if (beefRow === undefined || beefRow.mappedFood === null || beefRow.grams !== 680.39)
  fail('the beef line lost its mapping on re-sync');
ok('mapping survived the re-sync (beef line still 680.39 g)');

const diaryAfter = await trpcQuery<{
  meals: Record<string, Array<{ name: string; kcal: number; grams: number | null }>>;
}>('diary.getDay', { date: today });
const after = diaryAfter.meals.dinner.find((e) => e.grams === LOG_GRAMS);
if (after === undefined) fail('the logged entry vanished on re-sync');
if (JSON.stringify(after) !== JSON.stringify(before))
  fail(`logged entry changed on re-sync:\n  ${JSON.stringify(before)}\n→ ${JSON.stringify(after)}`);
ok('the logged diary entry is untouched, byte for byte (snapshot rule)');

console.log();
console.log(
  'P5 bridge check passed — AC1/AC2-scripted/AC3/AC4/AC5-live verified against the real recipe.',
);

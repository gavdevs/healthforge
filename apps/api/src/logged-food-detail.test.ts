import { SUGAR_ALCOHOLS_KEY } from '@healthforge/shared/utils';
import type { inferRouterOutputs } from '@trpc/server';
import type { Hono } from 'hono';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { copyMeal, getDay, logFood, logQuickAdd, updateEntry } from './features/diary/service';
import { upsertFood } from './features/foods/service';
import type { AppRouter } from './trpc';

const date = '2026-12-02';
const copiedDate = '2026-12-03';
const included = { includesFiber: true, includesSugarAlcohols: true };
let db: Db;
let app: Hono;
beforeEach(() => {
  db = createDb(':memory:');
  migrateDb(db, new URL('./db/migrations', import.meta.url).pathname);
  app = buildApp(db, { packs: null, mealforge: null });
});
afterEach(() => db.$client.close());

async function requestEntry(id: number, day = date) {
  const input = encodeURIComponent(JSON.stringify({ id, date: day }));
  return app.request(`/trpc/diary.getEntry?input=${input}`);
}

async function read(id: number) {
  const response = await requestEntry(id);
  expect(response.status).toBe(200);
  const json = (await response.json()) as {
    result: { data: inferRouterOutputs<AppRouter>['diary']['getEntry'] };
  };
  return json.result.data;
}

it('reads only the date-scoped snapshot and scales it through an explicit edit and copy', async () => {
  const source = {
    source: 'usda',
    sourceRef: 'synthetic-a',
    barcode: null,
    name: 'Cauliflower (synthetic)',
    brand: 'Synthetic brand',
    provenance: 'lab',
    portions: [{ name: '1 portion', grams: 150 }],
    searchText: '',
    nutrientCount: 9,
  } as const;
  const record = { ...source, portions: [...source.portions] };
  const food = await upsertFood(db, {
    ...record,
    per100g: { kcal: 40, proteinG: 2, fatG: 1, carbsG: 6.8, fiberG: 2.8, sugarG: 0 },
    micros: {
      [SUGAR_ALCOHOLS_KEY]: { name: 'Sugar alcohols', value: 0, unit: 'g' },
      calcium: { name: 'Calcium', value: 40, unit: 'mg' },
    },
  });
  const { id } = await logFood(db, {
    date,
    mealType: 'lunch',
    foodId: food.id,
    quantity: { kind: 'portion', portionName: '1 portion' },
  });
  const label = await read(id);
  expect(label).toMatchObject({
    name: source.name,
    brand: source.brand,
    mealType: 'lunch',
    date,
    portionName: '1 portion',
    grams: 150,
    reportedTotals: { kcal: 60, proteinG: 3, fatG: 1.5 },
    sugarsG: 0,
    sodiumReportedMg: null,
    source: { provider: 'usda', reference: 'synthetic-a' },
    carbohydrateBasis: included,
    micros: { calcium: { value: 60, unit: 'mg' } },
  });
  expect(label.capturedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
  expect(label.carbDetails.totalCarbsG).toBeCloseTo(10.2);
  expect(label.carbDetails.fiberG).toBeCloseTo(4.2);
  expect(label.carbDetails.sugarAlcoholG).toBe(0);
  expect(label.carbDetails.netCarbsG).toBeCloseTo(6);

  await upsertFood(db, {
    ...record,
    name: 'Refreshed synthetic source',
    per100g: { carbsG: 90 },
    micros: {},
  });
  expect(await read(id)).toEqual(label);
  expect((await requestEntry(id, copiedDate)).status).toBe(404);
  await updateEntry(db, { id, quantity: { kind: 'grams', grams: 75 } });
  const edited = await read(id);
  expect(edited).toMatchObject({
    grams: 75,
    portionName: null,
    micros: { calcium: { value: 30 } },
  });
  expect(edited.carbDetails.totalCarbsG).toBeCloseTo(5.1);
  expect(edited.carbDetails.fiberG).toBeCloseTo(2.1);
  expect(edited.carbDetails.netCarbsG).toBeCloseTo(3);
  await copyMeal(db, {
    fromDate: date,
    mealType: 'lunch',
    toDate: copiedDate,
  });
  const day = await getDay(db, copiedDate);
  const [copy] = day.meals.lunch;
  if (!copy) throw new Error('Expected the copied lunch entry');
  const response = await requestEntry(copy.id, copiedDate);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    result: { data: { ...edited, id: copy.id, date: copiedDate } },
  });
});

it.each([
  [
    'excluded and missing fiber',
    { carbsG: 8, includesFiber: false, includesSugarAlcohols: true, sugarAlcoholG: 2 },
    8,
    6,
  ],
  ['positive fiber of unknown basis', { carbsG: 8, fiberG: 3, sugarAlcoholG: 0 }, null, null],
  ['positive polyols of unknown basis', { carbsG: 8, fiberG: 0, sugarAlcoholG: 2 }, 8, null],
  ['explicit zero with unknown basis', { carbsG: 0, fiberG: 0, sugarAlcoholG: 0 }, 0, 0],
  ['missing included fiber', { ...included, carbsG: 8, sugarAlcoholG: 0 }, null, null],
  ['missing included polyols', { ...included, carbsG: 10.2, fiberG: 4.2 }, 6, null],
  ['fiber conflict', { ...included, carbsG: 2, fiberG: 3, sugarAlcoholG: 0 }, null, null],
  ['polyol conflict', { ...included, carbsG: 4, fiberG: 3, sugarAlcoholG: 2 }, 1, null],
  ['floating-point noise', { ...included, carbsG: 0.3, fiberG: 0.2, sugarAlcoholG: 0.1 }, 0.1, 0],
] as const)('derives carbs for %s', async (_case, input, before, net) => {
  const { id } = await logQuickAdd(db, {
    date,
    mealType: 'dinner',
    name: 'Synthetic label',
    kcal: 30,
    sugarG: 0,
    ...input,
  });
  const { carbDetails } = await read(id);
  if (before === null) expect(carbDetails.beforeSugarAlcoholsG).toBeNull();
  else expect(carbDetails.beforeSugarAlcoholsG).toBeCloseTo(before);
  expect(carbDetails.netCarbsG).toBe(net);
});

it('does not turn omitted or legacy quick-add placeholders into reported nutrients', async () => {
  const { id } = await logQuickAdd(db, {
    date,
    mealType: 'snack',
    name: 'Manual kcal',
    kcal: 100,
    sugarG: 0,
    sodiumMg: 0,
  });
  const manual = await read(id);
  expect(manual).toMatchObject({
    grams: null,
    source: null,
    sugarsG: null,
    sodiumReportedMg: 0,
    reportedTotals: { kcal: 100, proteinG: null, carbsG: null, fatG: null },
    carbDetails: { fiberG: null, sugarAlcoholG: null, netCarbsG: null },
    micros: {},
  });
  db.$client
    .prepare(
      "UPDATE diary_entries SET snapshot = json_remove(snapshot, '$.quickNutrition', '$.capturedAt') WHERE id = ?",
    )
    .run(id);
  expect(await read(id)).toMatchObject({
    capturedAt: null,
    sodiumReportedMg: null,
    reportedTotals: manual.reportedTotals,
  });
});

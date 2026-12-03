import { SUGAR_ALCOHOLS_KEY } from '@healthforge/shared/utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db, migrateDb } from './db/client';
import { copyDay, getDay, logFood, logQuickAdd, updateEntry } from './features/diary/service';
import { mapNutriments } from './features/foodapi/off';
import { foldNutrients } from './features/foodapi/usda';
import { upsertFood } from './features/foods/service';

const date = '2026-12-02';
const included = { includesFiber: true, includesSugarAlcohols: true };
const migrations = new URL('./db/migrations', import.meta.url).pathname;

let db: Db;
beforeEach(() => {
  db = createDb(':memory:');
  migrateDb(db, migrations);
});
afterEach(() => db.$client.close());

const lunch = {
  date,
  mealType: 'lunch',
  name: 'Label',
  kcal: 150,
  sugarG: 0,
  sodiumMg: 0,
} as const;

describe('Target Line diary nutrition', () => {
  it('retains reported amounts and supported net contributions from each of four meals', async () => {
    const food = await upsertFood(db, {
      source: 'usda',
      sourceRef: 'mixed-day-fixture',
      barcode: null,
      name: 'Synthetic food',
      brand: null,
      provenance: 'label',
      portions: [],
      searchText: '',
      ...foldNutrients([
        { id: 1008, name: 'Energy', unit: 'kcal', value: 100 },
        { id: 1003, name: 'Protein', unit: 'g', value: 5 },
        { id: 1004, name: 'Fat', unit: 'g', value: 2 },
        { id: 1005, name: 'Carbohydrate, by difference', unit: 'g', value: 14 },
        { id: 1079, name: 'Fiber, total dietary', unit: 'g', value: 3 },
        { id: 1086, name: 'Total sugar alcohols', unit: 'g', value: 2 },
        { id: 1087, name: 'Calcium, Ca', unit: 'mg', value: 15 },
      ]),
    });
    for (const mealType of ['breakfast', 'lunch'] as const) {
      await logFood(db, {
        date,
        foodId: food.id,
        mealType,
        quantity: { kind: 'grams', grams: 100 },
      });
    }
    await logQuickAdd(db, { ...lunch, carbsG: 6 });
    await logQuickAdd(db, {
      ...lunch,
      mealType: 'dinner',
      includesFiber: false,
      carbsG: 8,
      fiberG: 2,
      sugarAlcoholG: 0,
    });
    await logQuickAdd(db, {
      ...lunch,
      ...included,
      mealType: 'snack',
      proteinG: 0,
      carbsG: 4,
      fiberG: 0,
    });
    await logQuickAdd(db, { ...lunch, mealType: 'snack' });

    const day = await getDay(db, date);
    expect(day.meals.lunch.map((entry) => entry.carbDetails.netCarbsG)).toEqual([9, null]);
    expect(day.reportedTotals).toMatchObject({ proteinG: null, carbsG: null, fatG: null });
    expect(day.microTotals.calcium).toMatchObject({ value: 30, unit: 'mg' });
    expect(day.carbDetails).toMatchObject({ fiberG: null, netCarbsG: null });
    expect(day).toMatchObject({
      knownNutrition: {
        proteinG: { amount: 10, count: 3 },
        fatG: { amount: 4, count: 2 },
        carbsG: { amount: 46, count: 5 },
        fiberG: { amount: 8, count: 4 },
        netCarbs: { amount: 30, count: 4, beforeSugarAlcoholsCount: 1 },
      },
      mealKnownNutrition: {
        breakfast: {
          carbsG: { amount: 14, count: 1 },
          fiberG: { amount: 3, count: 1 },
          netCarbs: { amount: 9, count: 1, beforeSugarAlcoholsCount: 0 },
        },
        lunch: {
          carbsG: { amount: 20, count: 2 },
          fiberG: { amount: 3, count: 1 },
          netCarbs: { amount: 9, count: 1, beforeSugarAlcoholsCount: 0 },
        },
        dinner: {
          carbsG: { amount: 8, count: 1 },
          fiberG: { amount: 2, count: 1 },
          netCarbs: { amount: 8, count: 1, beforeSugarAlcoholsCount: 0 },
        },
        snack: {
          carbsG: { amount: 4, count: 1 },
          fiberG: { amount: 0, count: 1 },
          proteinG: { amount: 0, count: 1 },
          fatG: { amount: null, count: 0 },
          netCarbs: { amount: 4, count: 1, beforeSugarAlcoholsCount: 1 },
        },
      },
    });
  });

  it('does not produce a supported net amount from contradictory or unresolved source data', async () => {
    await logQuickAdd(db, { ...lunch, ...included, carbsG: 4, fiberG: 2, sugarAlcoholG: 3 });
    await logQuickAdd(db, { ...lunch, carbsG: 7, fiberG: 2, sugarAlcoholG: 0 });
    await logQuickAdd(db, { ...lunch, ...included, carbsG: 5, sugarAlcoholG: 0 });
    const day = await getDay(db, date);
    expect(day.knownNutrition).toMatchObject({
      carbsG: { amount: 16, count: 3 },
      fiberG: { amount: 4, count: 2 },
      netCarbs: { amount: null, count: 0, beforeSugarAlcoholsCount: 0 },
    });
  });

  it('calculates each source before summing a meal or day; excluded amounts are not deducted', async () => {
    await logQuickAdd(db, { ...lunch, ...included, carbsG: 26, fiberG: 11, sugarAlcoholG: 4 });
    await logQuickAdd(db, {
      ...lunch,
      includesFiber: false,
      includesSugarAlcohols: false,
      carbsG: 5,
      fiberG: 1,
      sugarAlcoholG: 2,
    });
    await logQuickAdd(db, {
      ...lunch,
      ...included,
      mealType: 'dinner',
      carbsG: 3,
      fiberG: 3,
      sugarAlcoholG: 0,
    });
    await logQuickAdd(db, {
      ...lunch,
      ...included,
      mealType: 'snack',
      carbsG: 0.3,
      fiberG: 0.1,
      sugarAlcoholG: 0.2,
    });

    const day = await getDay(db, date);
    expect(day.mealCarbDetails.lunch).toEqual({
      totalCarbsG: 31,
      fiberG: 12,
      sugarAlcoholG: 6,
      beforeSugarAlcoholsG: 20,
      netCarbsG: 16,
    });
    expect(day.meals.dinner[0]?.carbDetails).toMatchObject({ sugarAlcoholG: 0, netCarbsG: 0 });
    expect(day.meals.snack[0]?.carbDetails.netCarbsG).toBe(0);
    expect(day.carbDetails).toMatchObject({ totalCarbsG: 34.3, netCarbsG: 16 });
  });

  it('keeps an unresolved sugar alcohol subtotal separate and requires reported fiber', async () => {
    await logQuickAdd(db, { ...lunch, ...included, carbsG: 10, fiberG: 2 });
    await logQuickAdd(db, {
      ...lunch,
      includesFiber: true,
      carbsG: 10,
      fiberG: 4,
      sugarAlcoholG: 1,
    });
    let day = await getDay(db, date);
    expect(day.meals.lunch[0]?.carbDetails).toMatchObject({
      sugarAlcoholG: null,
      beforeSugarAlcoholsG: 8,
      netCarbsG: null,
    });
    expect(day.meals.lunch[1]?.carbDetails).toMatchObject({
      sugarAlcoholG: 1,
      beforeSugarAlcoholsG: 6,
      netCarbsG: null,
    });
    expect(day.carbDetails).toMatchObject({ beforeSugarAlcoholsG: 14, netCarbsG: null });

    await logQuickAdd(db, {
      ...lunch,
      ...included,
      mealType: 'snack',
      carbsG: 2,
      proteinG: 0,
      sugarAlcoholG: 0,
    });
    day = await getDay(db, date);
    expect(day.carbDetails).toMatchObject({ totalCarbsG: 22, fiberG: null, netCarbsG: null });
    expect(day.mealCarbDetails.snack).toMatchObject({
      fiberG: null,
      beforeSugarAlcoholsG: null,
      netCarbsG: null,
    });
    expect(day.mealReportedTotals.snack).toMatchObject({ proteinG: 0, fatG: null });
    expect(day.reportedTotals).toMatchObject({ proteinG: null, kcal: 450 });
  });

  it('does not promote legacy placeholder zeroes into known measurements', async () => {
    await logQuickAdd(db, { ...lunch, carbsG: 0, proteinG: 0 });
    db.$client
      .prepare("UPDATE diary_entries SET snapshot = json_remove(snapshot, '$.quickNutrition')")
      .run();
    const day = await getDay(db, date);
    expect(day.totals.carbsG).toBe(0);
    expect(day.reportedTotals).toMatchObject({ kcal: 150, carbsG: null, proteinG: null });
    expect(day.carbDetails).toMatchObject({ totalCarbsG: null, netCarbsG: null });
  });

  it('reads log-time amounts and source basis after a food refresh, quantity edit and day copy', async () => {
    const base = {
      source: 'usda',
      sourceRef: 'target-line-fixture',
      barcode: null,
      name: 'Fixture bar',
      brand: null,
      provenance: 'label',
      portions: [{ name: 'bar', grams: 50 }],
      searchText: '',
    } as const;
    const portions = [...base.portions];
    const mapped = foldNutrients([
      { id: 1008, name: 'Energy', unit: 'kcal', value: 300 },
      { id: 1005, name: 'Carbohydrate, by difference', unit: 'g', value: 26 },
      { id: 1079, name: 'Fiber, total dietary', unit: 'g', value: 11 },
      { id: 1086, name: 'Total sugar alcohols', unit: 'G', value: 4 },
    ]);
    const food = await upsertFood(db, { ...base, portions, ...mapped });
    const entry = await logFood(db, {
      date,
      foodId: food.id,
      mealType: 'lunch',
      quantity: { kind: 'portion', portionName: 'bar' },
    });
    const first = await getDay(db, date);
    expect(first.carbDetails).toMatchObject({ totalCarbsG: 13, fiberG: 5.5, netCarbsG: 5.5 });

    await upsertFood(db, {
      ...base,
      portions,
      nutrientCount: 1,
      per100g: { carbsG: 1, fiberG: 0 },
      micros: {},
    });
    expect((await getDay(db, date)).carbDetails).toEqual(first.carbDetails);
    await updateEntry(db, { id: entry.id, quantity: { kind: 'grams', grams: 100 } });
    const copy = '2026-12-03';
    await copyDay(db, { fromDate: date, toDate: copy });
    expect((await getDay(db, copy)).carbDetails).toEqual({
      totalCarbsG: 26,
      fiberG: 11,
      sugarAlcoholG: 4,
      beforeSugarAlcoholsG: 15,
      netCarbsG: 11,
    });
  });

  it('retains reported OFF polyols without assuming a mixed label source includes them', () => {
    expect(
      mapNutriments({ polyols_100g: 0, polyols_unit: 'g' }).micros[SUGAR_ALCOHOLS_KEY]?.value,
    ).toBe(0);
    expect(mapNutriments({ polyols_unit: 'g' }).micros[SUGAR_ALCOHOLS_KEY]).toBeUndefined();
  });
});

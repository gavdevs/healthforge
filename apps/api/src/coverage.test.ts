// The micronutrient coverage view (§2.6, AC3): seeded day with known foods —
// a lab-tier food carrying a deep vector and a label-tier food carrying only
// what its label had — with the percentages hand-checked against the shipped
// FDA Daily Values table, and the nutrient-count honesty pinned (uncarried
// nutrients report "not tracked", never a fake 0%).

import { addDays, todayKey } from '@healthforge/shared/utils';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from './db/client';
import { dayCoverage, weekCoverage } from './features/coverage/service';
import { logFood } from './features/diary/service';
import { upsertFood } from './features/foods/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const TODAY = todayKey();

describe('micronutrient coverage (P6, §2.6)', () => {
  let db: Db;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);

    // the lab-tier food: per-100g calcium 130 mg, iron 1.8 mg, selenium
    // 20 µg, plus core protein 20 / fiber 3 / sodium 100
    await upsertFood(db, {
      source: 'usda',
      sourceRef: 'fixture:lab-1',
      barcode: null,
      name: 'Lab fixture grain',
      brand: null,
      provenance: 'lab',
      nutrientCount: 10,
      per100g: { kcal: 120, proteinG: 20, carbsG: 5, fatG: 2, fiberG: 3, sodiumMg: 100 },
      micros: {
        calcium: { name: 'Calcium, Ca', unit: 'mg', value: 130 },
        iron: { name: 'Iron, Fe', unit: 'mg', value: 1.8 },
        selenium: { name: 'Selenium, Se', unit: 'µg', value: 20 },
      },
      portions: [],
      searchText: '',
    });

    // the label-tier food: a 4-field label — calcium only, nothing else
    await upsertFood(db, {
      source: 'off',
      sourceRef: 'fixture:label-1',
      barcode: null,
      name: 'Label fixture bar',
      brand: 'FixtureCo',
      provenance: 'label',
      nutrientCount: 4,
      per100g: { kcal: 300, proteinG: 10, carbsG: 40, fatG: 12 },
      micros: {
        calcium: { name: 'Calcium, Ca', unit: 'mg', value: 50 },
      },
      portions: [],
      searchText: 'FixtureCo',
    });

    await logFood(db, {
      date: TODAY,
      mealType: 'breakfast',
      foodId: 1,
      quantity: { kind: 'grams', grams: 200 },
    });
    await logFood(db, {
      date: TODAY,
      mealType: 'snack',
      foodId: 2,
      quantity: { kind: 'grams', grams: 100 },
    });
  });

  it("the day's tracked percentages match a hand-check of the reference table", () => {
    const day = dayCoverage(db, TODAY);
    expect(day.entryCount).toBe(2);
    const row = (key: string) => day.rows.find((r) => r.key === key);

    // protein: 20×2 + 10×1 = 50 g → exactly 100% of the 50 g DV
    expect(row('protein')).toMatchObject({
      amount: 50,
      dv: 50,
      pct: 100,
      carried: true,
      reportCount: 2,
      kind: 'goal',
    });
    // fiber: 3×2 = 6 g → 6/28 = 21.43%
    expect(row('fiber')?.amount).toBe(6);
    expect(row('fiber')?.pct).toBeCloseTo((6 / 28) * 100, 6);
    // sodium: 100×2 = 200 mg → 200/2300 = 8.70% (a limit, not a goal)
    expect(row('sodium')).toMatchObject({ amount: 200, kind: 'limit' });
    expect(row('sodium')?.pct).toBeCloseTo((200 / 2300) * 100, 6);
    // calcium: 130×2 + 50×1 = 310 mg → 310/1300 = 23.85%
    expect(row('calcium')).toMatchObject({ amount: 310, reportCount: 2 });
    expect(row('calcium')?.pct).toBeCloseTo((310 / 1300) * 100, 6);
    // iron: 1.8×2 = 3.6 mg → exactly 20% of the 18 mg DV
    expect(row('iron')).toMatchObject({ amount: 3.6, pct: 20, carried: true });
    // selenium: 20×2 = 40 µg → 40/85 = 47.06%
    expect(row('selenium')?.amount).toBe(40);
    expect(row('selenium')?.pct).toBeCloseTo((40 / 85) * 100, 6);

    // every reference nutrient is present — the shipped table is the row set
    expect(day.referenceCount).toBe(day.rows.length);
    expect(day.rows.length).toBeGreaterThanOrEqual(25);
  });

  it('label-tier honesty: an uncarried nutrient is "not tracked", never a fake 0%', () => {
    const day = dayCoverage(db, TODAY);
    const row = (key: string) => day.rows.find((r) => r.key === key);

    // nothing the foods carried had potassium — not tracked, not 0%
    expect(row('potassium')).toMatchObject({ amount: 0, pct: 0, carried: false, reportCount: 0 });
    // the label bar never carried fiber or sodium — but the lab grain did,
    // so the core trio stays carried
    expect(row('fiber')).toMatchObject({ carried: true, reportCount: 1 });

    // carried count: protein + fiber + sodium (core) + calcium + iron +
    // selenium — exactly what the seeded foods actually carried
    expect(day.carriedCount).toBe(6);
    expect(day.honestyNote).toContain('not tracked');
  });

  it('the week view averages per day — the same percentages, over the window', () => {
    const week = weekCoverage(db, TODAY);
    expect(week.basis).toBe('week');
    expect(week.window).toEqual({ start: addDays(TODAY, -6), end: TODAY, days: 7 });

    const day = dayCoverage(db, TODAY);
    const dayCalcium = day.rows.find((r) => r.key === 'calcium');
    const weekCalcium = week.rows.find((r) => r.key === 'calcium');
    // one logged day in a 7-day window → avg/day = 310/7
    expect(weekCalcium?.amount).toBeCloseTo(310 / 7, 6);
    // pct is linear: the week's percentage is the day's ÷ 7
    expect(weekCalcium?.pct).toBeCloseTo((dayCalcium?.pct ?? 0) / 7, 6);
    expect(week.entryCount).toBe(2);
    expect(weekCalcium?.reportCount).toBe(2);
    // carried flags survive the averaging
    expect(weekCalcium?.carried).toBe(true);
    expect(week.rows.find((r) => r.key === 'potassium')?.carried).toBe(false);
  });
});

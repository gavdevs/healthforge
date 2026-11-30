// Seed a scratch database for the P6 browser drive (card t_e8ee950c):
// the hand-checked synthetic week (weights, diary, plan) plus the P6 layer —
// water on three days, one closed 16:8 fast, and two foods with known
// micros logged TODAY so the coverage panel renders hand-checkable
// percentages against the shipped FDA Daily Values table.
//
//   pnpm --dir apps/api exec tsx ../../scripts/seed-p6-ui.ts [db-path]
//
// Hand-checks printed at the end; point it at a scratch database.
// Re-runs are deterministic: the seeded window's diary/water rows are
// cleared first, weigh-ins upsert per date, and the fast is upserted by
// delete-then-insert of the single row.

import { createDb, type Db, migrateDb } from '../apps/api/src/db/client';
import { diaryEntries, fasts, waterEntries } from '../apps/api/src/db/schema';
import { logFood, logQuickAdd } from '../apps/api/src/features/diary/service';
import { upsertFood } from '../apps/api/src/features/foods/service';
import { pushNutritionPlan } from '../apps/api/src/features/plans/service';
import { endFast, logWater, startFast } from '../apps/api/src/features/trackers/service';
import { logWeight } from '../apps/api/src/features/weight/service';
import { addDays, dateKeyToLocalMs, todayKey } from '../packages/shared/src/utils/index';

const dbPath = process.argv[2] ?? './data/p6-ui.db';
const db: Db = createDb(dbPath);
migrateDb(db, new URL('../apps/api/src/db/migrations', import.meta.url).pathname);

const today = todayKey();
const windowStart = addDays(today, -13);

await db.delete(diaryEntries);
await db.delete(waterEntries);
await db.delete(fasts);
console.log(`seeding the P6 UI fixture ${windowStart} → ${today} into ${dbPath}`);

for (let i = 0; i <= 14; i++) {
  await logWeight(db, { date: addDays(today, -14 + i), kg: 80 });
}
for (let i = 0; i < 14; i++) {
  await logQuickAdd(db, {
    date: addDays(windowStart, i),
    mealType: 'dinner',
    name: 'synthetic day',
    kcal: 2_500,
    proteinG: 120,
    carbsG: 260,
    fatG: 90,
    fiberG: 8,
    sugarG: 20,
    sodiumMg: 2_300,
  });
}
await pushNutritionPlan(
  db,
  {
    name: 'Cut week 1',
    weekStart: windowStart,
    targets: { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 },
    perDay: {},
    proteinFloorG: null,
    rateGoalKgPerWeek: -0.5,
    rationale: 'Moderate deficit from the flat-trend expenditure estimate.',
  },
  'coach',
);

// the coverage fixture: a lab-tier grain (deep vector) + a 4-field label bar
const grain = await upsertFood(db, {
  source: 'usda',
  sourceRef: 'p6:lab-grain',
  barcode: null,
  name: 'Rolled oats (lab)',
  brand: null,
  provenance: 'lab',
  nutrientCount: 10,
  per100g: { kcal: 379, proteinG: 13.2, carbsG: 67.7, fatG: 6.5, fiberG: 10.1, sodiumMg: 6 },
  micros: {
    calcium: { name: 'Calcium, Ca', unit: 'mg', value: 52 },
    iron: { name: 'Iron, Fe', unit: 'mg', value: 4.25 },
    magnesium: { name: 'Magnesium, Mg', unit: 'mg', value: 138 },
    potassium: { name: 'Potassium, K', unit: 'mg', value: 362 },
    zinc: { name: 'Zinc, Zn', unit: 'mg', value: 3.64 },
    selenium: { name: 'Selenium, Se', unit: 'µg', value: 28.9 },
    'vitamin-b6': { name: 'Vitamin B-6', unit: 'mg', value: 0.119 },
    folate: { name: 'Folate, total', unit: 'µg', value: 32 },
    thiamin: { name: 'Thiamin', unit: 'mg', value: 0.463 },
    riboflavin: { name: 'Riboflavin', unit: 'mg', value: 0.155 },
    niacin: { name: 'Niacin', unit: 'mg', value: 0.961 },
    'pantothenic-acid': { name: 'Pantothenic acid', unit: 'mg', value: 1.12 },
    'vitamin-e': { name: 'Vitamin E (alpha-tocopherol)', unit: 'mg', value: 0.42 },
    'vitamin-k': { name: 'Vitamin K (phylloquinone)', unit: 'µg', value: 2 },
  },
  portions: [{ name: '1 cup', grams: 40 }],
  searchText: '',
});
const bar = await upsertFood(db, {
  source: 'off',
  sourceRef: 'p6:label-bar',
  barcode: null,
  name: 'Protein bar (label)',
  brand: 'FixtureCo',
  provenance: 'label',
  nutrientCount: 4,
  per100g: { kcal: 357, proteinG: 33, carbsG: 33, fatG: 11 },
  micros: {
    calcium: { name: 'Calcium, Ca', unit: 'mg', value: 100 },
  },
  portions: [{ name: '1 bar', grams: 60 }],
  searchText: 'FixtureCo',
});
await logFood(db, {
  date: today,
  mealType: 'breakfast',
  foodId: grain.id,
  quantity: { kind: 'grams', grams: 100 },
});
await logFood(db, {
  date: today,
  mealType: 'snack',
  foodId: bar.id,
  quantity: { kind: 'grams', grams: 60 },
});

// the small trackers: water on three days + one closed 16:8 fast, all past
const isoLocal = (ms: number): string => {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
await logWater(db, { date: today, ml: 750 });
await logWater(db, { date: addDays(today, -1), ml: 1_500 });
await logWater(db, { date: addDays(today, -3), ml: 2_000 });
await startFast(db, {
  protocol: '16-8',
  startedAt: isoLocal(dateKeyToLocalMs(addDays(today, -2)) + 20 * 3_600_000),
});
await endFast(db, {
  endedAt: isoLocal(dateKeyToLocalMs(addDays(today, -1)) + 12 * 3_600_000),
});

console.log('expected on the Diary page:');
console.log('  water: 750 of 2,500 ml (tap +500 → 1,250) · presets 250/500/750');
console.log('  fasting: preset chips; one tap starts, the timer ticks, end → 16h history row');
console.log('  coverage (day, hand-checked):');
console.log('    protein  13.2 + 33×0.6 = 33.0 g  → 66% DV');
console.log('    fiber   10.1 g               → 36% DV');
console.log('    calcium 52 + 100×0.6 = 112 mg → 9% DV');
console.log('    iron    4.25 mg              → 24% DV');
console.log('    magnesium 138 mg            → 33% DV');
console.log('    potassium 362 mg             → 8% DV');
console.log('    selenium 28.9 µg             → 34% DV');
console.log('    vitamin D, B12, C: not tracked (neither food carried them)');
console.log('expected on the Check-in page:');
console.log('  water: avg 607 ml/day (4,250 over 7 days) vs the 2,500 ml goal');
console.log('  fasting: one window — 16:8, 16 h, (today−2) 20:00 → (today−1) 12:00');
process.exit(0);

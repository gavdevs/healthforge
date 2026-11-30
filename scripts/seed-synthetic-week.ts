// Seed the hand-checked synthetic week into a HealthForge database for live
// dashboard verification (card AC4): flat 80.0 kg weigh-ins every day, 2,500
// kcal logged each day of the trailing 14-day window, and the "Cut week 1"
// plan (2,400 kcal / 150 P / 200 C / 70 F, goal −0.5 kg/wk) active from the
// window start. Hand-checked expectations (see
// packages/shared/src/utils/engine.test.ts):
//   expenditure  = 2,500 kcal/day (Δtrend 0 → exactly the mean intake)
//   suggestion   = raw 2,060.44 → clamped to 2,100 by the ±300 cap
//                  (protein held 150 g; remaining 1,500 split 800:630 →
//                  carbs 209.79 g, fat 73.43 g)
//   adherence    = 7 rows, planned 2,400 vs actual 2,500, Δ +100
//
//   pnpm --dir apps/api exec tsx ../../scripts/seed-synthetic-week.ts [db-path]
//
// Re-runs are deterministic: diary rows inside the window are cleared first;
// weigh-ins upsert per date. Point it at a scratch database, not real data.

import { createDb, type Db, migrateDb } from '../apps/api/src/db/client';
import { diaryEntries } from '../apps/api/src/db/schema';
import { logQuickAdd } from '../apps/api/src/features/diary/service';
import { pushNutritionPlan } from '../apps/api/src/features/plans/service';
import { logWeight } from '../apps/api/src/features/weight/service';
import { addDays, todayKey } from '../packages/shared/src/utils/index';

const dbPath = process.argv[2] ?? './data/verify-scratch.db';
const db: Db = createDb(dbPath);
migrateDb(db, new URL('../apps/api/src/db/migrations', import.meta.url).pathname);

const today = todayKey();
const windowStart = addDays(today, -13);

// deterministic re-runs: clear the seeded window's diary rows
await db.delete(diaryEntries);
console.log(`seeding synthetic week ${windowStart} → ${today} into ${dbPath}`);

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
    fiberG: 0,
    sugarG: 0,
    sodiumMg: 0,
  });
}

const { plan, archived } = await pushNutritionPlan(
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
console.log(
  `plan ${plan.id} "${plan.name}" active (${archived === null ? 'first push' : `archived #${archived.id}`})`,
);
console.log('expected on the Check-in page:');
console.log('  trend 80.0 kg · rate 0.00 kg/week · expenditure 2500 kcal/day (100% logged)');
console.log('  suggestion: raw 2060.44 → cap → 2100 kcal · P 150 · C 209.8 · F 73.4');
console.log(
  '  adherence: 7 rows planned 2400 vs actual 2500 (Δ +100), flag adjustment_cap_applied',
);
process.exit(0);

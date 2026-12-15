// NFR-4 data ownership: the full JSON round-trip — export from a seeded
// scratch DB, import into a fresh one, and every domain comes back
// identical (diary day totals, weight trend, plan history, workout stats,
// recipe mappings, fasting, water — AC4). The photo fence runs on every
// export: metadata only, never bytes, verified by inspection of the
// serialized envelope.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EXPORT_VERSION_1 } from '@healthforge/shared/schemas';
import { addDays, dateKeyToLocalMs, NEWTONS_PER_KG, todayKey } from '@healthforge/shared/utils';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertArchiveLog } from './db/archive-fixture';
import { createDb, type Db, migrateDb } from './db/client';
import { recipeIngredientMap, recipes } from './db/schema';
import { exportAll, importAll } from './features/data/service';
import { getDay } from './features/diary/service';
import { createEquipment, listEquipment } from './features/equipment/service';
import { upsertFood } from './features/foods/service';
import { getNutritionPlans, pushNutritionPlan } from './features/plans/service';
import { ingestPhoto, setBodyMetric } from './features/progress/service';
import { setWaterConfig, setWeightUnit } from './features/settings/service';
import { createTimeOffWindow } from './features/timeoff/service';
import { endFast, listFasts, logWater, startFast, waterDay } from './features/trackers/service';
import { logWeight, weightSeries } from './features/weight/service';
import { pushWorkoutPlan, workoutsSummaryBlock } from './features/workouts/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const TODAY = todayKey();

/** ISO helper for deterministic fast timestamps. */
function isoLocal(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function seedScratchDb(db: Db, photosDir: string): Promise<void> {
  // settings (units, water goal)
  await setWeightUnit(db, 'lb');
  await setWaterConfig(db, { goalMl: 3_000 });

  // foods: a lab row, a custom row, and the recipe-provenance row
  await upsertFood(db, {
    source: 'usda',
    sourceRef: 'rt:lab-1',
    barcode: null,
    name: 'Round-trip grain',
    brand: null,
    provenance: 'lab',
    nutrientCount: 9,
    per100g: { kcal: 120, proteinG: 20, carbsG: 5, fatG: 2, fiberG: 3, sodiumMg: 100 },
    micros: { calcium: { name: 'Calcium, Ca', unit: 'mg', value: 130 } },
    portions: [{ name: '1 cup', grams: 40 }],
    searchText: '',
  });
  const recipeFood = await upsertFood(db, {
    source: 'recipe',
    sourceRef: 'mealforge:58',
    barcode: null,
    name: 'Winter Chili (mapped)',
    brand: null,
    provenance: 'recipe',
    nutrientCount: 7,
    per100g: { kcal: 165, proteinG: 12, carbsG: 9, fatG: 7, fiberG: 2, sodiumMg: 340 },
    micros: {},
    portions: [{ name: '1 portion', grams: 500 }],
    searchText: 'chili',
  });

  // the recipe mirror + the owner's mapping rows
  const insertedRecipe = await db
    .insert(recipes)
    .values({
      mealforgeRecipeId: 58,
      title: 'Winter Chili',
      servings: 5,
      cookedWeightGrams: 2_900,
      matchState: 'mapped',
      syncedAt: new Date(),
      foodId: recipeFood.id,
    })
    .returning({ id: recipes.id });
  const recipeId = insertedRecipe[0]?.id;
  if (recipeId === undefined) throw new Error('recipe insert returned no row');
  await db.insert(recipeIngredientMap).values([
    {
      recipeId,
      ingredientText: '1.5 lb ground beef',
      quantity: 1.5,
      unit: 'lb',
      sortOrder: 0,
      foodId: 1,
      grams: 680.39,
    },
    {
      recipeId,
      ingredientText: '2 can crushed tomatoes',
      quantity: 2,
      unit: 'can',
      sortOrder: 1,
      foodId: null,
      grams: null,
    },
  ]);

  // diary: a grams entry + a quick add, two days
  const { logFood, logQuickAdd } = await import('./features/diary/service');
  await logFood(db, {
    date: TODAY,
    mealType: 'breakfast',
    foodId: 1,
    quantity: { kind: 'grams', grams: 200 },
  });
  await logQuickAdd(db, {
    date: addDays(TODAY, -1),
    mealType: 'dinner',
    name: 'restaurant ramen',
    kcal: 650,
    proteinG: 25,
    carbsG: 80,
    fatG: 18,
    fiberG: 3,
    sugarG: 5,
    sodiumMg: 1_800,
  });

  // weight + body metrics + a real ingested photo
  await logWeight(db, { date: addDays(TODAY, -2), kg: 80.4 });
  await logWeight(db, { date: addDays(TODAY, -1), kg: 80.1 });
  await logWeight(db, { date: TODAY, kg: 79.9 });
  await setBodyMetric(db, { date: TODAY, metric: 'waist', value: 96.5 });
  await setBodyMetric(db, { date: TODAY, metric: 'bodyFatPct', value: 21.5 });
  const png = await sharp({
    create: { width: 12, height: 12, channels: 3, background: '#369' },
  })
    .png()
    .toBuffer();
  await ingestPhoto(db, photosDir, {
    date: TODAY,
    pose: 'front',
    buffer: png,
    contentType: 'image/png',
  });

  // plans: history with an archived predecessor (the second push archives
  // the first — the mealforge one-active pattern)
  await pushNutritionPlan(
    db,
    {
      name: 'RT week 0',
      weekStart: addDays(TODAY, -13),
      targets: { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 },
      perDay: {},
      proteinFloorG: null,
      rateGoalKgPerWeek: -0.5,
      rationale: 'the first week',
    },
    'coach',
  );
  await pushNutritionPlan(
    db,
    {
      name: 'RT week 1',
      weekStart: addDays(TODAY, -6),
      targets: { kcal: 2_500, proteinG: 160, carbsG: 210, fatG: 75 },
      perDay: {},
      proteinFloorG: 140,
      rateGoalKgPerWeek: -0.25,
      rationale: 'the active week',
    },
    'coach',
  );

  // time-off window
  await createTimeOffWindow(db, {
    startDate: addDays(TODAY, -4),
    endDate: addDays(TODAY, -3),
    label: 'trip',
    notes: null,
  });

  // workouts: a pushed block + a logged session against it
  const block = await pushWorkoutPlan(
    db,
    {
      name: 'RT block',
      startDate: addDays(TODAY, -6),
      weeks: [
        {
          label: 'W1',
          sessions: [
            {
              title: 'Push day',
              dayOffset: 0,
              exercises: [
                {
                  name: 'Barbell Bench Press',
                  exerciseId: 1,
                  sets: 4,
                  repTarget: '8-10',
                  rpeTarget: 8,
                },
              ],
            },
          ],
        },
      ],
      rationale: 'the round-trip block',
    },
    'coach',
  );
  insertArchiveLog(db, {
    date: addDays(TODAY, -6),
    planId: block.plan.id,
    weekIndex: 0,
    sessionIndex: 0,
    sessionTitle: 'Push day',
    exercises: [
      { name: 'Barbell Bench Press', exerciseId: 1, sets: [{ reps: 10, kg: 60, rpe: 8 }] },
    ],
    durationMin: 55,
    notes: 'solid',
  });

  // the small trackers: water across days + a closed fast
  await logWater(db, { date: TODAY, ml: 500 });
  await logWater(db, { date: TODAY, ml: 250 });
  await logWater(db, { date: addDays(TODAY, -1), ml: 1_500 });
  const fastStart = dateKeyToLocalMs(addDays(TODAY, -1)) + 20 * 3_600_000;
  const fastEnd = dateKeyToLocalMs(TODAY) + 12 * 3_600_000;
  await startFast(db, { protocol: '16-8', startedAt: isoLocal(fastStart) });
  await endFast(db, { endedAt: isoLocal(fastEnd) });
}

describe('export/import round-trip (NFR-4, AC4)', () => {
  let db1: Db;
  let photosDir: string;

  beforeEach(async () => {
    db1 = createDb(':memory:');
    migrateDb(db1, MIGRATIONS);
    photosDir = mkdtempSync(join(tmpdir(), 'hf-rt-photos-'));
    await seedScratchDb(db1, photosDir);
  });

  // the ingest wrote real files into the temp photos dir — never leaked
  afterEach(() => {
    rmSync(photosDir, { recursive: true, force: true });
  });

  it('exports metadata-only photos: no bytes anywhere in the envelope (the NFR-4 fence)', async () => {
    const envelope = exportAll(db1);
    const serialized = JSON.stringify(envelope);

    // by inspection: no data URLs, no long base64 runs, no bytes-shaped keys
    expect(serialized).not.toContain('data:image');
    expect(serialized).not.toMatch(/[A-Za-z0-9+/]{400,}/); // base64 blobs
    for (const banned of ['"bytes"', '"blob"', '"buffer"', '"dataUrl"']) {
      expect(serialized).not.toContain(banned);
    }

    // photo rows carry bare filenames only
    for (const row of envelope.tables.progress_photos) {
      expect(row.path).toMatch(/^[A-Za-z0-9_-]+\.jpg$/);
      expect(row.thumb_path).toMatch(/^[A-Za-z0-9_-]+-thumb\.jpg$/);
    }
    expect(envelope.tables.progress_photos.length).toBe(1);
    expect(envelope.note).toContain('metadata only');
  });

  it('round-trips into a fresh DB with every domain identical', async () => {
    const envelope1 = exportAll(db1);

    // --- import into a fresh, migrated DB ---
    const db2 = createDb(':memory:');
    migrateDb(db2, MIGRATIONS);
    const result = importAll(db2, JSON.parse(JSON.stringify(envelope1)));
    expect(result.totalRows).toBeGreaterThan(0);
    expect(result.inserted.water_entries).toBe(3);
    expect(result.inserted.fasts).toBe(1);
    expect(result.inserted.diary_entries).toBe(2);
    expect(result.inserted.progress_photos).toBe(1);
    expect(result.inserted.recipe_ingredient_map).toBe(2);

    // --- the strongest assertion: re-exporting the restored DB yields the
    // same tables byte-for-byte (ids preserved, snapshots intact) ---
    const envelope2 = exportAll(db2);
    expect(envelope2.format).toBe(envelope1.format);
    expect(envelope2.version).toBe(envelope1.version);
    expect(envelope2.tables).toEqual(envelope1.tables);

    // --- AC4's named domains, read through the same services the UI uses ---
    const dayBefore = await getDay(db1, TODAY);
    const dayAfter = await getDay(db2, TODAY);
    expect(dayAfter.totals).toEqual(dayBefore.totals);
    expect(dayAfter.microTotals).toEqual(dayBefore.microTotals);

    const trendBefore = await weightSeries(db1, 90);
    const trendAfter = await weightSeries(db2, 90);
    expect(trendAfter.entries).toEqual(trendBefore.entries);
    expect(trendAfter.trend.rateKgPerWeek).toBe(trendBefore.trend.rateKgPerWeek);

    expect(await getNutritionPlans(db2, 20)).toEqual(await getNutritionPlans(db1, 20));
    expect(workoutsSummaryBlock(db2, TODAY)).toEqual(workoutsSummaryBlock(db1, TODAY));

    const mapRows = (db: Db) =>
      db.$client
        .prepare('SELECT ingredient_text, food_id, grams FROM recipe_ingredient_map ORDER BY id')
        .all();
    expect(mapRows(db2)).toEqual(mapRows(db1));

    expect(await listFasts(db2)).toEqual(await listFasts(db1));
    expect(await waterDay(db2, TODAY)).toEqual(await waterDay(db1, TODAY));

    // settings ride along too
    const settingsBefore = db1.$client
      .prepare('SELECT key, value FROM settings ORDER BY key')
      .all();
    const settingsAfter = db2.$client.prepare('SELECT key, value FROM settings ORDER BY key').all();
    expect(settingsAfter).toEqual(settingsBefore);
  });

  it('refuses a non-envelope and a hand-mangled file, and a failed import rolls back', async () => {
    // not an export at all
    expect(() => importAll(db1, { hello: 'world' })).toThrow(/not a HealthForge export/);

    // a missing table refuses rather than silently dropping data
    const partial = JSON.parse(JSON.stringify(exportAll(db1))) as Record<string, unknown>;
    delete (partial.tables as Record<string, unknown>).fasts;
    expect(() => importAll(db1, partial)).toThrow();

    // a tampered child FK fails inside the transaction and rolls back —
    // the database keeps what it had before the attempt
    const db3 = createDb(':memory:');
    migrateDb(db3, MIGRATIONS);
    await logWater(db3, { date: TODAY, ml: 333 }); // the pre-import resident
    const tampered = JSON.parse(JSON.stringify(exportAll(db1))) as {
      tables: { diary_entries: Array<Record<string, unknown>> };
    };
    const victim = tampered.tables.diary_entries[0];
    if (victim === undefined) throw new Error('the seeded export carries no diary row');
    victim.food_id = 99_999; // no such food
    expect(() => importAll(db3, tampered)).toThrow(/FOREIGN KEY|foreign key/);
    const residents = db3.$client.prepare('SELECT COUNT(*) AS c FROM water_entries').get() as {
      c: number;
    };
    expect(residents.c).toBe(1); // rolled back to the resident row
    const diaryLeft = db3.$client.prepare('SELECT COUNT(*) AS c FROM diary_entries').get() as {
      c: number;
    };
    expect(diaryLeft.c).toBe(0); // nothing from the failed import landed
  });

  it('round-trips equipment (P18): a band spec survives export→import; v1 envelopes import', async () => {
    // a band with the research example's printed labeling
    const band = createEquipment(db1, {
      label: 'heavy band',
      kind: 'band',
      bandSpec: {
        minForceN: 15 * NEWTONS_PER_KG,
        maxForceN: 35 * NEWTONS_PER_KG,
        restLengthMm: 1_000,
        maxElongationMm: 2_500,
      },
    });

    const envelope1 = exportAll(db1);
    expect(envelope1.version).toBe(2);
    // the eight seeded inventory rows plus the band this test created
    expect(envelope1.tables.equipment).toHaveLength(9);

    const db2 = createDb(':memory:');
    migrateDb(db2, MIGRATIONS);
    const result = importAll(db2, JSON.parse(JSON.stringify(envelope1)));
    expect(result.inserted.equipment).toBe(9);

    // the restored band is byte-identical, read through the picker's path
    const restored = listEquipment(db2);
    expect(restored).toHaveLength(9);
    const restoredBand = restored.find((item) => item.label === 'heavy band');
    expect(restoredBand?.id).toBe(band.id); // ids preserved — logged stacks resolve
    expect(restoredBand?.bandSpec).toEqual(band.bandSpec);

    // a v1 envelope (pre-P18: no equipment key, version 1) still imports
    const v1 = JSON.parse(JSON.stringify(envelope1)) as {
      version: number;
      tables: Record<string, unknown>;
    };
    v1.version = EXPORT_VERSION_1;
    delete v1.tables.equipment;
    const db3 = createDb(':memory:');
    migrateDb(db3, MIGRATIONS);
    const v1Result = importAll(db3, v1);
    expect(v1Result.inserted.equipment).toBe(0);
    expect(v1Result.totalRows).toBeGreaterThan(0);

    // but a *v2* envelope missing the equipment table is corrupt, not old:
    // the refusal is explicit — no silent zero-equipment restore
    const mangled = JSON.parse(JSON.stringify(envelope1)) as {
      version: number;
      tables: Record<string, unknown> & { equipment?: unknown };
    };
    delete mangled.tables.equipment;
    expect(() => importAll(db2, mangled)).toThrow(/must carry the equipment table/);
  });
});

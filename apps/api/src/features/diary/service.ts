// The food diary (FR-1): day view, occasions, grams-first logging with the
// snapshot rule, quick-add, copy meal/day. Entries capture nutrition at log
// time — later food-DB edits never rewrite history (spec §5).

import type {
  CopyDayInput,
  CopyMealInput,
  Goals,
  LogFoodInput,
  MealType,
  QuickAddInput,
  UpdateEntryInput,
} from '@healthforge/shared/schemas';
import { MEAL_TYPES } from '@healthforge/shared/schemas';
import {
  addReported,
  type CarbDetails,
  carbDetails,
  type MacroTotals,
  type MicroVector,
  SUGAR_ALCOHOLS_KEY,
  scaleMicros,
  scalePer100g,
  sumCarbDetails,
  sumMicroVectors,
  sumTotals,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { refFor } from '../../db/refs';
import { deviceDeletedRefs, diaryEntries, type EntrySnapshot } from '../../db/schema';

import { bumpUsage, type FoodProvenance, type FoodRow, getFoodRow } from '../foods/service';
import { getActiveNutritionPlan, getLastCompletedPlan, planTargetsForDate } from '../plans/service';
import { getGoals } from '../settings/service';

type MealTotalsMap = Record<MealType, MacroTotals>;

type ReportedTotals = Record<'kcal' | 'proteinG' | 'carbsG' | 'fatG', number | null>;

interface KnownAmount {
  amount: number | null;
  count: number;
}

export type KnownNutrition = Record<
  keyof ReportedTotals | 'fiberG' | 'sugarAlcoholG',
  KnownAmount
> & {
  netCarbs: KnownAmount & { beforeSugarAlcoholsCount: number };
};

export interface DiaryEntryView {
  id: number;
  date: string;
  mealType: MealType;
  foodId: number | null;
  quantityKind: 'grams' | 'portion' | 'quick';
  grams: number | null;
  portionName: string | null;
  name: string;
  brand: string | null;
  provenance: FoodProvenance;
  nutrientCount: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  sugarG: number;
  sodiumMg: number;
}

interface DiaryNutritionEntryView extends DiaryEntryView {
  reportedTotals: ReportedTotals;
  carbDetails: CarbDetails;
}

export interface DayView {
  date: string;
  goals: Goals;
  /**
   * where the day's goals came from — the active plan wins (FR-8), then the
   * settings-level goals, and `none` when neither states a usable target. The
   * target line must say so rather than draw an empty scale: a missing
   * denominator is stated, never rendered as zero progress.
   */
  goalSource: 'plan' | 'settings' | 'none';
  planName: string | null;
  /** the most recently archived plan — named when the day falls back to settings */
  lastPlan: {
    id: number;
    name: string;
    weekStart: string;
    completedAt: number | null;
    completedReason: string | null;
  } | null;
  meals: Record<MealType, DiaryNutritionEntryView[]>;
  totals: MacroTotals;
  mealTotals: MealTotalsMap;
  microTotals: MicroVector;
  entryCount: number;
  reportedTotals: ReportedTotals;
  mealReportedTotals: Record<MealType, ReportedTotals>;
  carbDetails: CarbDetails;
  mealCarbDetails: Record<MealType, CarbDetails>;
  /** Reported subtotals; compare each count with the day or meal entry count. */
  knownNutrition: KnownNutrition;
  mealKnownNutrition: Record<MealType, KnownNutrition>;
}

interface EntryRow {
  id: number;
  date: string;
  meal_type: MealType;
  food_id: number | null;
  quantity_kind: 'grams' | 'portion' | 'quick';
  grams: number | null;
  portion_name: string | null;
  snapshot: EntrySnapshot;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sugar_g: number;
  sodium_mg: number;
}

const ENTRY_COLUMNS =
  'id, date, meal_type, food_id, quantity_kind, grams, portion_name, snapshot, kcal, protein_g, carbs_g, fat_g, fiber_g, sugar_g, sodium_mg';

function entryRows(db: Db, where: string, params: unknown[]): EntryRow[] {
  const raw = db.$client
    .prepare(
      `SELECT ${ENTRY_COLUMNS} FROM diary_entries WHERE ${where} ORDER BY created_at ASC, id ASC`,
    )
    .all(...params) as Array<EntryRow & { snapshot: unknown }>;
  // raw better-sqlite3 reads do not apply drizzle's JSON-mode parsing
  return raw.map((r) => ({ ...r, snapshot: parseSnapshot(r.snapshot) }));
}

/**
 * Does this goals object state any usable target? Zero and null both mean
 * "no target" here (a 0 kcal goal is not a denominator), so a day whose only
 * goals are absent reads as having none — which the target line states.
 */
function hasAnyTarget(goals: Goals): boolean {
  return [goals.kcal, goals.proteinG, goals.carbsG, goals.fatG].some(
    (value) => value != null && value > 0,
  );
}

function parseSnapshot(value: unknown): EntrySnapshot {
  if (typeof value !== 'string') return value as EntrySnapshot;
  try {
    return JSON.parse(value) as EntrySnapshot;
  } catch {
    return {
      name: '?',
      brand: null,
      provenance: 'user',
      nutrientCount: 0,
      per100g: null,
      micros: {},
    };
  }
}

function nutritionOf(
  row: EntryRow,
): Pick<DiaryNutritionEntryView, 'reportedTotals' | 'carbDetails'> {
  const snapshot = row.snapshot;
  const quick = row.quantity_kind === 'quick';
  const presence = quick ? snapshot.quickNutrition : snapshot.per100g;
  // An old quick add's zero may be the old form's default. A positive value
  // could only have been supplied; a new quick snapshot knows either way.
  const reported = (key: 'proteinG' | 'carbsG' | 'fatG' | 'fiberG', value: number) =>
    quick && !presence ? (value > 0 ? value : null) : presence?.[key] != null ? value : null;
  const reportedTotals = {
    kcal: quick || snapshot.per100g?.kcal != null ? row.kcal : null,
    proteinG: reported('proteinG', row.protein_g),
    carbsG: reported('carbsG', row.carbs_g),
    fatG: reported('fatG', row.fat_g),
  };
  const polyols = snapshot.micros[SUGAR_ALCOHOLS_KEY];
  const sugarAlcoholG = quick
    ? (snapshot.quickNutrition?.sugarAlcoholG ?? null)
    : polyols?.unit === 'g' && row.grams !== null
      ? (polyols.value * row.grams) / 100
      : null;
  return {
    reportedTotals,
    carbDetails: carbDetails(
      reportedTotals.carbsG,
      reported('fiberG', row.fiber_g),
      sugarAlcoholG,
      snapshot.carbohydrateBasis,
    ),
  };
}

function toView(row: EntryRow): DiaryEntryView {
  return {
    id: row.id,
    date: row.date,
    mealType: row.meal_type,
    foodId: row.food_id,
    quantityKind: row.quantity_kind,
    grams: row.grams,
    portionName: row.portion_name,
    name: row.snapshot.name,
    brand: row.snapshot.brand,
    provenance: row.snapshot.provenance,
    nutrientCount: row.snapshot.nutrientCount,
    kcal: row.kcal,
    proteinG: row.protein_g,
    carbsG: row.carbs_g,
    fatG: row.fat_g,
    fiberG: row.fiber_g,
    sugarG: row.sugar_g,
    sodiumMg: row.sodium_mg,
  };
}

export function getEntryDetail(db: Db, { id, date }: { id: number; date: string }) {
  const row = entryRows(db, 'date = ? AND id = ?', [date, id])[0];
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Logged food not found.' });
  const { per100g, quickNutrition, carbohydrateBasis, foodSource, capturedAt, micros } =
    row.snapshot;
  const quick = row.quantity_kind === 'quick';
  return {
    ...toView(row),
    ...nutritionOf(row),
    carbohydrateBasis: carbohydrateBasis ?? null,
    source: foodSource ?? null,
    sourceUrl: row.snapshot.sourceUrl ?? null,
    capturedAt: capturedAt ?? null,
    // Quick-add sugar defaults to zero even when omitted; only positive values
    // can be recovered. Sodium is presence-aware in newer snapshots.
    sugarsG: (quick ? row.sugar_g > 0 : per100g?.sugarG != null) ? row.sugar_g : null,
    sodiumReportedMg: (
      quick
        ? quickNutrition?.sodiumMg != null || row.sodium_mg > 0
        : per100g?.sodiumMg != null
    )
      ? row.sodium_mg
      : null,
    micros: row.grams !== null && per100g !== null ? scaleMicros(micros, row.grams) : {},
  };
}

function macroOf(row: EntryRow): MacroTotals {
  return {
    kcal: row.kcal,
    proteinG: row.protein_g,
    carbsG: row.carbs_g,
    fatG: row.fat_g,
    fiberG: row.fiber_g,
    sugarG: row.sugar_g,
    sodiumMg: row.sodium_mg,
  };
}

function emptyMeals(): Record<MealType, DiaryNutritionEntryView[]> {
  return {
    breakfast: [],
    lunch: [],
    dinner: [],
    snack: [],
  };
}

function emptyTotals(): MacroTotals {
  return { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0, sugarG: 0, sodiumMg: 0 };
}

function sumReportedTotals(items: Iterable<ReportedTotals>): ReportedTotals {
  const totals: ReportedTotals = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 };
  for (const item of items) {
    totals.kcal = addReported(totals.kcal, item.kcal);
    totals.proteinG = addReported(totals.proteinG, item.proteinG);
    totals.carbsG = addReported(totals.carbsG, item.carbsG);
    totals.fatG = addReported(totals.fatG, item.fatG);
  }
  return totals;
}

function emptyKnownNutrition(): KnownNutrition {
  return {
    kcal: { amount: null, count: 0 },
    proteinG: { amount: null, count: 0 },
    carbsG: { amount: null, count: 0 },
    fatG: { amount: null, count: 0 },
    fiberG: { amount: null, count: 0 },
    sugarAlcoholG: { amount: null, count: 0 },
    netCarbs: { amount: null, count: 0, beforeSugarAlcoholsCount: 0 },
  };
}

function addKnown(total: KnownAmount, amount: number | null, count = 1): void {
  if (amount === null) return;
  total.amount = (total.amount ?? 0) + amount;
  total.count += count;
}

function addEntryNutrition(
  known: KnownNutrition,
  { reportedTotals, carbDetails: carbs }: DiaryNutritionEntryView,
  basis: EntrySnapshot['carbohydrateBasis'],
): void {
  addKnown(known.kcal, reportedTotals.kcal);
  addKnown(known.proteinG, reportedTotals.proteinG);
  addKnown(known.carbsG, reportedTotals.carbsG);
  addKnown(known.fatG, reportedTotals.fatG);
  addKnown(known.fiberG, carbs.fiberG);
  addKnown(known.sugarAlcoholG, carbs.sugarAlcoholG);
  if (carbs.netCarbsG !== null) {
    addKnown(known.netCarbs, carbs.netCarbsG);
  } else if (
    carbs.beforeSugarAlcoholsG !== null &&
    (carbs.sugarAlcoholG === null || basis?.includesSugarAlcohols === undefined)
  ) {
    // Use the fiber-adjusted value only when the sugar alcohol adjustment is
    // unresolved, not when known inputs contradict the source carbohydrate total.
    addKnown(known.netCarbs, carbs.beforeSugarAlcoholsG);
    known.netCarbs.beforeSugarAlcoholsCount++;
  }
}

export async function getDay(db: Db, date: string): Promise<DayView> {
  const rows = entryRows(db, 'date = ?', [date]);
  const meals = emptyMeals();
  const mealTotals: MealTotalsMap = {
    breakfast: emptyTotals(),
    lunch: emptyTotals(),
    dinner: emptyTotals(),
    snack: emptyTotals(),
  };
  const mealKnownNutrition = {
    breakfast: emptyKnownNutrition(),
    lunch: emptyKnownNutrition(),
    dinner: emptyKnownNutrition(),
    snack: emptyKnownNutrition(),
  };
  const micros: MicroVector[] = [];

  for (const row of rows) {
    const entry = { ...toView(row), ...nutritionOf(row) };
    meals[row.meal_type].push(entry);
    addEntryNutrition(mealKnownNutrition[row.meal_type], entry, row.snapshot.carbohydrateBasis);
    mealTotals[row.meal_type] = sumTotals([mealTotals[row.meal_type]!, macroOf(row)]);
    // micros scale by grams from the log-time snapshot; quick entries have none
    if (row.quantity_kind !== 'quick' && row.grams !== null && row.snapshot.per100g !== null) {
      micros.push(scaleMicros(row.snapshot.micros, row.grams));
    }
  }

  const mealReportedTotals = {} as Record<MealType, ReportedTotals>;
  const mealCarbDetails = {} as Record<MealType, CarbDetails>;
  const loggedMealCarbs: CarbDetails[] = [];
  const knownNutrition = emptyKnownNutrition();
  for (const meal of MEAL_TYPES) {
    const entries = meals[meal];
    mealReportedTotals[meal] = sumReportedTotals(entries.map((entry) => entry.reportedTotals));
    const details = sumCarbDetails(entries.map((entry) => entry.carbDetails));
    mealCarbDetails[meal] = details;
    if (entries.length > 0) loggedMealCarbs.push(details);
    const known = mealKnownNutrition[meal];
    for (const key of Object.keys(known) as (keyof KnownNutrition)[]) {
      addKnown(knownNutrition[key], known[key].amount, known[key].count);
    }
    knownNutrition.netCarbs.beforeSugarAlcoholsCount += known.netCarbs.beforeSugarAlcoholsCount;
  }

  // the day's bar: the active plan's targets when it covers the date (FR-8),
  // else the settings-level goals (the P1 fallback). When neither states a
  // target the day has no denominator at all, and it says so instead of
  // drawing an empty scale — that silence is what hid the 2026-12-14 blank
  // diary until the numbers were read from the database.
  const plan = getActiveNutritionPlan(db);
  const planTargets = planTargetsForDate(plan, date);
  const settingsGoals = await getGoals(db);
  const goals: Goals =
    planTargets !== null
      ? {
          kcal: planTargets.kcal,
          proteinG: planTargets.proteinG,
          carbsG: planTargets.carbsG,
          fatG: planTargets.fatG,
        }
      : settingsGoals;
  const goalSource =
    planTargets !== null ? 'plan' : hasAnyTarget(settingsGoals) ? 'settings' : 'none';
  const completedPlan = getLastCompletedPlan(db);

  return {
    date,
    goals,
    goalSource,
    planName: planTargets !== null ? (plan?.name ?? `Plan ${plan?.id}`) : null,
    lastPlan:
      completedPlan === null
        ? null
        : {
            id: completedPlan.id,
            name: completedPlan.name ?? `Plan ${completedPlan.id}`,
            weekStart: completedPlan.weekStart,
            completedAt: completedPlan.completedAt,
            completedReason: completedPlan.completedReason,
          },
    meals,
    totals: sumTotals(Object.values(mealTotals)),
    mealTotals,
    microTotals: sumMicroVectors(micros),
    entryCount: rows.length,
    reportedTotals: sumReportedTotals(Object.values(mealReportedTotals)),
    mealReportedTotals,
    carbDetails: sumCarbDetails(loggedMealCarbs),
    mealCarbDetails,
    knownNutrition,
    mealKnownNutrition,
  };
}

function snapshotOfFood(food: FoodRow): EntrySnapshot {
  return {
    name: food.name,
    brand: food.brand,
    provenance: food.provenance,
    nutrientCount: food.nutrient_count,
    foodSource: { provider: food.source, reference: food.source_ref },
    sourceUrl: food.source_url,
    capturedAt: new Date().toISOString(),
    per100g: {
      kcal: food.kcal,
      proteinG: food.protein_g,
      carbsG: food.carbs_g,
      fatG: food.fat_g,
      fiberG: food.fiber_g,
      sugarG: food.sugar_g,
      sodiumMg: food.sodium_mg,
    },
    micros: food.micros,
    // USDA's mapped core carbs are explicitly carbohydrate by difference
    // (1005), which includes fiber and sugar alcohols. Other stored sources
    // don't establish the label convention; never assume from a value alone.
    carbohydrateBasis:
      food.source === 'usda' ? { includesFiber: true, includesSugarAlcohols: true } : undefined,
  };
}

/** Resolve a portion name (case-insensitive) against the food's portions. */
function resolvePortion(food: FoodRow, portionName: string): { name: string; grams: number } {
  const wanted = portionName.trim().toLowerCase();
  const portion = food.portions.find((p) => p.name.toLowerCase() === wanted);
  if (!portion) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `"${portionName}" is not one of this food's portions (${food.portions.map((p) => p.name).join(', ') || 'none'})`,
    });
  }
  return portion;
}

type NewDiaryEntry = typeof diaryEntries.$inferInsert;

/**
 * Insert diary rows and stamp each one's ref in the SAME transaction
 * (tasks.md §1b): the id exists only after the insert, so the ref is the second
 * statement of one transaction — no committed row can be left without a ref, and
 * there is no second round trip outside it.
 *
 * `created_at` is fixed once for the batch and written explicitly, so the value
 * the ref is derived from is the value the column holds — the same one migration
 * 0010 would read on a database that predates ref-at-write. The format itself
 * comes from `refFor` (`db/refs.ts`), the single definition the migration's SQL
 * is tested against.
 */
function insertEntriesWithRefs(db: Db, values: NewDiaryEntry[]): number[] {
  const at = new Date();
  const ms = at.getTime();
  return db.transaction((tx) => {
    const inserted = tx
      .insert(diaryEntries)
      .values(values.map((row) => ({ ...row, createdAt: at, updatedAt: at })))
      .returning({ id: diaryEntries.id })
      .all();
    if (inserted.length !== values.length) {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'entry insert returned no row',
      });
    }
    for (const row of inserted) {
      tx.update(diaryEntries)
        .set({ clientRef: refFor(row.id, ms) })
        .where(eq(diaryEntries.id, row.id))
        .run();
    }
    return inserted.map((row) => row.id);
  });
}

export async function logFood(db: Db, input: LogFoodInput): Promise<DiaryEntryView> {
  const food = getFoodRow(db, input.foodId);

  let grams: number;
  let portionName: string | null = null;
  if (input.quantity.kind === 'grams') {
    grams = input.quantity.grams;
  } else {
    const portion = resolvePortion(food, input.quantity.portionName);
    grams = portion.grams;
    portionName = portion.name;
  }

  const snapshot = snapshotOfFood(food);
  const totals = scalePer100g(snapshot.per100g ?? {}, grams);
  const [inserted] = insertEntriesWithRefs(db, [
    {
      date: input.date,
      mealType: input.mealType,
      foodId: food.id,
      quantityKind: input.quantity.kind,
      grams,
      portionName,
      snapshot,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      fiberG: totals.fiberG,
      sugarG: totals.sugarG,
      sodiumMg: totals.sodiumMg,
    },
  ]);
  if (inserted === undefined)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'entry insert returned no row' });

  await bumpUsage(db, food.id); // recents follow what you actually log

  return toView(entryById(db, inserted));
}

export async function logQuickAdd(db: Db, input: QuickAddInput): Promise<DiaryEntryView> {
  const snapshot: EntrySnapshot = {
    name: input.name,
    brand: null,
    provenance: 'user',
    nutrientCount: 0,
    per100g: null,
    capturedAt: new Date().toISOString(),
    micros: {},
    carbohydrateBasis: {
      includesFiber: input.includesFiber,
      includesSugarAlcohols: input.includesSugarAlcohols,
    },
    quickNutrition: {
      proteinG: input.proteinG,
      carbsG: input.carbsG,
      fatG: input.fatG,
      fiberG: input.fiberG,
      sodiumMg: input.sodiumMg,
      sugarAlcoholG: input.sugarAlcoholG,
    },
  };
  const result = insertEntriesWithRefs(db, [
    {
      date: input.date,
      mealType: input.mealType,
      foodId: null,
      quantityKind: 'quick',
      grams: null,
      portionName: null,
      snapshot,
      kcal: input.kcal,
      proteinG: input.proteinG ?? 0,
      carbsG: input.carbsG ?? 0,
      fatG: input.fatG ?? 0,
      fiberG: input.fiberG ?? 0,
      sugarG: input.sugarG,
      sodiumMg: input.sodiumMg ?? 0,
    },
  ]);
  const inserted = result[0];
  if (inserted === undefined)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'entry insert returned no row' });
  const row = entryById(db, inserted);
  return toView(row);
}

function entryById(db: Db, id: number): EntryRow {
  const row = entryRows(db, 'id = ?', [id])[0];
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: `diary entry ${id} not found` });
  return row;
}

export async function updateEntry(db: Db, input: UpdateEntryInput): Promise<DiaryEntryView> {
  const entry = entryById(db, input.id);
  if (input.mealType === undefined && input.quantity === undefined) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'nothing to update' });
  }

  let quantityKind = entry.quantity_kind;
  let grams = entry.grams;
  let portionName = entry.portion_name;
  let totals = macroOf(entry);

  if (input.quantity !== undefined) {
    if (entry.quantity_kind === 'quick') {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message:
          'quick entries carry totals directly — delete and re-add instead of editing a quantity',
      });
    }
    if (input.quantity.kind === 'grams') {
      quantityKind = 'grams';
      grams = input.quantity.grams;
      portionName = null;
    } else {
      const food = entry.food_id !== null ? getFoodRow(db, entry.food_id) : null;
      if (!food)
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'entry has no food to resolve portions from',
        });
      const portion = resolvePortion(food, input.quantity.portionName);
      quantityKind = 'portion';
      grams = portion.grams;
      portionName = portion.name;
    }
    // recompute from the LOG-TIME snapshot — current food values never
    // rewrite what the entry was logged against (snapshot rule)
    totals = scalePer100g(entry.snapshot.per100g ?? {}, grams ?? 0);
  }

  await db
    .update(diaryEntries)
    .set({
      mealType: input.mealType ?? entry.meal_type,
      quantityKind,
      grams,
      portionName,
      kcal: totals.kcal,
      proteinG: totals.proteinG,
      carbsG: totals.carbsG,
      fatG: totals.fatG,
      fiberG: totals.fiberG,
      sugarG: totals.sugarG,
      sodiumMg: totals.sodiumMg,
      updatedAt: new Date(),
    })
    .where(eq(diaryEntries.id, input.id));

  return toView(entryById(db, input.id));
}

export async function deleteEntry(db: Db, id: number): Promise<void> {
  const entry = entryById(db, id);
  // Lightfare sync (contract §device.days, reconcile rule 4): a row that carries
  // a ref leaves a tombstone, so a phone that still shows it is told the ref is
  // gone. Every row this server logs now carries one (db/refs.ts), so a delete on
  // the web propagates too; only a row with no ref at all leaves nothing behind.
  // The response is unchanged. One synchronous transaction — the delete and the
  // tombstone are one state change.
  db.transaction((tx) => {
    const row = tx
      .select({ clientRef: diaryEntries.clientRef, date: diaryEntries.date })
      .from(diaryEntries)
      .where(eq(diaryEntries.id, entry.id))
      .limit(1)
      .all()[0];
    tx.delete(diaryEntries).where(eq(diaryEntries.id, entry.id)).run();
    if (row?.clientRef != null) {
      // this server's clock: the delete happened here, not on the phone
      const deletedAt = Date.now();
      tx.insert(deviceDeletedRefs)
        .values({ clientRef: row.clientRef, date: row.date, deletedAt })
        .onConflictDoUpdate({
          target: [deviceDeletedRefs.profileId, deviceDeletedRefs.clientRef],
          set: { date: row.date, deletedAt },
        })
        .run();
    }
  });
}

async function copyEntries(
  db: Db,
  rows: EntryRow[],
  toDate: string,
  toMealType: MealType,
): Promise<number> {
  if (rows.length === 0) return 0;
  // each copy is a new row, so it gets its own ref at write time (§1b) — a
  // copied meal is pullable on the phone like anything else logged here
  const inserted = insertEntriesWithRefs(
    db,
    rows.map((r) => ({
      date: toDate,
      mealType: toMealType,
      foodId: r.food_id,
      quantityKind: r.quantity_kind,
      grams: r.grams,
      portionName: r.portion_name,
      snapshot: r.snapshot,
      kcal: r.kcal,
      proteinG: r.protein_g,
      carbsG: r.carbs_g,
      fatG: r.fat_g,
      fiberG: r.fiber_g,
      sugarG: r.sugar_g,
      sodiumMg: r.sodium_mg,
    })),
  );
  return inserted.length;
}

export async function copyMeal(db: Db, input: CopyMealInput): Promise<{ copied: number }> {
  const rows = entryRows(db, 'date = ? AND meal_type = ?', [input.fromDate, input.mealType]);
  const copied = await copyEntries(db, rows, input.toDate, input.mealType);
  return { copied };
}

export async function copyDay(db: Db, input: CopyDayInput): Promise<{ copied: number }> {
  const rows = entryRows(db, 'date = ?', [input.fromDate]);
  let copied = 0;
  for (const mealType of MEAL_TYPES) {
    const mealRows = rows.filter((r) => r.meal_type === mealType);
    copied += await copyEntries(db, mealRows, input.toDate, mealType);
  }
  return { copied };
}

export async function entryCountForDate(db: Db, date: string): Promise<number> {
  const row = db.$client
    .prepare('SELECT COUNT(*) AS c FROM diary_entries WHERE date = ?')
    .get(date) as { c: number };
  return row.c;
}

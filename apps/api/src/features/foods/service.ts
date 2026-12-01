// Foods service: the local cache + cache-on-selection (spec §2.2), custom
// foods (FR-3), recents/favorites, and the live-search merge. The FTS layer
// itself lives in fts.ts; this file owns the `foods` rows.

import type {
  CustomFoodInput,
  FoodCard,
  FoodPortionsResult,
  FoodProvenance,
  FoodSource,
  LiveFood,
  LiveSourceResult,
  Per100gValuesInput,
  Portion,
  UpdateCustomFoodInput,
} from '@healthforge/shared/schemas';
import type { MicroVector, Per100gValues } from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { foods } from '../../db/schema';
import { describeUnavailable, isRateLimit } from '../foodapi/availability';
import type { ApiFoodDraft, FoodApi, SourceOutcome } from '../foodapi/types';
import {
  BARCODE_RE,
  FOOD_COLUMNS,
  type FoodRow,
  type LocalSearchResult,
  parseFoodRow,
  searchFoodRows,
} from './fts';

export type { FoodRow } from './fts';
export type { FoodProvenance, FoodSource };

/** The external sources a live result / cache-on-selection can name. */
export type LiveSource = 'usda' | 'off' | 'fatsecret';

// ---- row mapping ----

function rowToPer100g(row: FoodRow): Per100gValues {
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

export function rowToCard(row: FoodRow): FoodCard {
  return {
    id: row.id,
    source: row.source,
    sourceRef: row.source_ref,
    barcode: row.barcode,
    name: row.name,
    brand: row.brand,
    provenance: row.provenance,
    nutrientCount: row.nutrient_count,
    per100g: rowToPer100g(row),
    portions: row.portions,
    isFavorite: row.is_favorite === 1,
    verified: row.verified === 1,
  };
}

// ---- writes ----

interface FoodInsertValues {
  source: FoodSource;
  sourceRef: string | null;
  barcode: string | null;
  name: string;
  brand: string | null;
  provenance: FoodProvenance;
  nutrientCount: number;
  per100g: Per100gValuesInput;
  micros: MicroVector;
  portions: Portion[];
  searchText: string;
}

/**
 * Insert-or-refresh a food row. Idempotent on (source, sourceRef): an
 * existing cache hit gets its nutrient data refreshed while usage stats
 * (isFavorite, useCount, lastUsedAt) are preserved — cache-on-selection
 * never duplicates and never forgets that you use a food.
 */
export async function upsertFood(db: Db, values: FoodInsertValues): Promise<FoodRow> {
  const result = await db
    .insert(foods)
    .values({
      source: values.source,
      sourceRef: values.sourceRef,
      barcode: values.barcode,
      name: values.name,
      brand: values.brand,
      provenance: values.provenance,
      nutrientCount: values.nutrientCount,
      kcal: values.per100g.kcal ?? null,
      proteinG: values.per100g.proteinG ?? null,
      carbsG: values.per100g.carbsG ?? null,
      fatG: values.per100g.fatG ?? null,
      fiberG: values.per100g.fiberG ?? null,
      sugarG: values.per100g.sugarG ?? null,
      sodiumMg: values.per100g.sodiumMg ?? null,
      micros: values.micros,
      portions: values.portions,
      searchText: values.searchText,
    })
    .onConflictDoUpdate({
      target: [foods.source, foods.sourceRef],
      set: {
        barcode: values.barcode,
        name: values.name,
        brand: values.brand,
        provenance: values.provenance,
        nutrientCount: values.nutrientCount,
        kcal: values.per100g.kcal ?? null,
        proteinG: values.per100g.proteinG ?? null,
        carbsG: values.per100g.carbsG ?? null,
        fatG: values.per100g.fatG ?? null,
        fiberG: values.per100g.fiberG ?? null,
        sugarG: values.per100g.sugarG ?? null,
        sodiumMg: values.per100g.sodiumMg ?? null,
        micros: values.micros,
        portions: values.portions,
        searchText: values.searchText,
        updatedAt: new Date(),
      },
    })
    .returning({ id: foods.id });
  const inserted = result[0];
  if (!inserted) throw new Error('foods upsert returned no row');
  return getFoodRow(db, inserted.id);
}

export function draftToInsertValues(draft: ApiFoodDraft): FoodInsertValues {
  return {
    source: draft.source,
    sourceRef: draft.sourceRef,
    barcode: draft.barcode,
    name: draft.name,
    brand: draft.brand,
    provenance: draft.provenance,
    nutrientCount: draft.nutrientCount,
    per100g: draft.per100g,
    micros: draft.micros,
    portions: draft.portions,
    searchText: draft.searchText,
  };
}

// ---- reads ----

export function getFoodRow(db: Db, id: number): FoodRow {
  const raw = db.$client.prepare(`SELECT ${FOOD_COLUMNS} FROM foods f WHERE f.id = ?`).get(id);
  if (!raw) throw new TRPCError({ code: 'NOT_FOUND', message: `food ${id} not found` });
  return parseFoodRow(raw);
}

export async function getCachedByRef(
  db: Db,
  source: LiveSource,
  sourceRef: string,
): Promise<FoodRow | null> {
  const rows = await db
    .select({ id: foods.id })
    .from(foods)
    .where(and(eq(foods.source, source), eq(foods.sourceRef, sourceRef)))
    .limit(1);
  if (rows.length === 0) return null;
  const hit = rows[0];
  return hit ? getFoodRow(db, hit.id) : null;
}

export async function searchLocal(
  db: Db,
  query: string,
  limit = 20,
): Promise<LocalSearchResult & { results: FoodCard[] }> {
  const found = searchFoodRows(db, query, limit);
  return { ...found, results: found.rows.map(rowToCard) };
}

function rawRows(db: Db, where: string, order: string, limit: number): FoodRow[] {
  const raw = db.$client
    .prepare(`SELECT ${FOOD_COLUMNS} FROM foods f WHERE ${where} ORDER BY ${order} LIMIT ?`)
    .all(limit);
  // raw better-sqlite3 reads do not apply drizzle's JSON-mode parsing —
  // without parseFoodRow the portions/micros columns ship as JSON strings
  // and the quantity sheet crashes on portions.map (review round 1)
  return (raw as unknown[]).map(parseFoodRow);
}

/** Foods you actually log, newest use first — the search sheet's empty state. */
export async function recents(db: Db, limit = 12): Promise<FoodCard[]> {
  return rawRows(db, 'f.last_used_at IS NOT NULL', 'f.last_used_at DESC', limit).map(rowToCard);
}

export async function favorites(db: Db, limit = 24): Promise<FoodCard[]> {
  return rawRows(db, 'f.is_favorite = 1', 'f.name COLLATE NOCASE ASC', limit).map(rowToCard);
}

export async function setFavorite(db: Db, id: number, favorite: boolean): Promise<FoodCard> {
  await db.update(foods).set({ isFavorite: favorite }).where(eq(foods.id, id));
  return rowToCard(getFoodRow(db, id));
}

/** Diary logging bumps recents: useCount + lastUsedAt. */
export async function bumpUsage(db: Db, id: number): Promise<void> {
  await db
    .update(foods)
    .set({
      useCount: sql`${foods.useCount} + 1`,
      lastUsedAt: new Date(),
    })
    .where(eq(foods.id, id));
}

// ---- cache-on-selection (FR-2) ----

export async function selectFood(
  db: Db,
  foodApi: FoodApi,
  input: { source: LiveSource; sourceRef: string },
): Promise<FoodCard> {
  const cached = await getCachedByRef(db, input.source, input.sourceRef);
  if (cached) return rowToCard(cached); // instant, zero network

  // USDA has a dedicated detail endpoint; OFF's product endpoint is both its
  // detail and its barcode lookup; FatSecret's food.get is its detail.
  const outcome: SourceOutcome<ApiFoodDraft | null> =
    input.source === 'usda'
      ? await foodApi.detailUsda(input.sourceRef)
      : input.source === 'off'
        ? await foodApi.barcodeOff(input.sourceRef)
        : await foodApi.detailFatsecret(input.sourceRef);

  if (!outcome.ok) {
    // P11: a failing source must not take the cache down with it. The row may
    // have been written by a concurrent select (or the pre-check raced a write);
    // if it is there now, it is still the owner's food.
    const fallback = await getCachedByRef(db, input.source, input.sourceRef);
    if (fallback) return rowToCard(fallback);
    throw new TRPCError({
      // a 429 is its own condition: the owner can act on it (wait / swap key),
      // unlike a generic upstream failure
      code: isRateLimit(outcome) ? 'TOO_MANY_REQUESTS' : 'BAD_GATEWAY',
      message: `${input.source} food ${input.sourceRef} is not cached locally and ${describeUnavailable(
        input.source,
        outcome,
      )}`,
    });
  }
  if (outcome.value === null) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `no ${input.source} food for ${input.sourceRef}`,
    });
  }
  const row = await upsertFood(db, draftToInsertValues(outcome.value));
  return rowToCard(row);
}

/**
 * P12: household portions for one live food — the search row's "+ portions"
 * tap. Deliberately lazy: the cache answers free, and only an uncached row
 * costs a single detail call (then it is cached like any selection, so both the
 * next expand and the eventual pick are instant). USDA's 30/hr DEMO_KEY is why
 * this is not folded into searchLive: one call per row the owner opens.
 *
 * An empty array is an honest answer — the source offers no named portion, and
 * the UI must say so and take grams rather than invent one.
 */
export async function foodPortions(
  db: Db,
  foodApi: FoodApi,
  input: { source: LiveSource; sourceRef: string },
): Promise<FoodPortionsResult> {
  const cached = await getCachedByRef(db, input.source, input.sourceRef);
  if (cached) {
    return {
      source: input.source,
      sourceRef: input.sourceRef,
      portions: cached.portions,
      cached: true,
    };
  }
  // Uncached: reuse the selection path so the detail fetch, the honest failure
  // messages (rate limit included), and the cache write are the same code.
  const card = await selectFood(db, foodApi, input);
  return {
    source: input.source,
    sourceRef: input.sourceRef,
    portions: card.portions,
    cached: false,
  };
}

/**
 * P11: an exact name+brand cached food from a DIFFERENT source. Surfaced only
 * after a select fails, so the owner can pick it explicitly — the no-auto-
 * matching fence stands: a suggestion, never a substitution. No fuzzy or
 * alias matching; case-insensitive equality only.
 */
export async function cachedAlternatives(
  db: Db,
  input: { name: string; brand?: string | null; excludeSource?: LiveSource; limit?: number },
): Promise<FoodCard[]> {
  const limit = input.limit ?? 3;
  const brand = input.brand?.trim() ?? '';
  const exclude = input.excludeSource ?? '';
  const raw = db.$client
    .prepare(
      `SELECT ${FOOD_COLUMNS} FROM foods f
       WHERE lower(trim(f.name)) = lower(trim(?))
         AND (
           (? <> '' AND lower(coalesce(f.brand, '')) = lower(?))
           OR (? = '' AND (f.brand IS NULL OR trim(f.brand) = ''))
         )
         AND (? = '' OR f.source <> ?)
       ORDER BY CASE f.provenance WHEN 'lab' THEN 0 WHEN 'label' THEN 1 WHEN 'recipe' THEN 2 ELSE 3 END, f.name
       LIMIT ?`,
    )
    .all(input.name.trim(), brand, brand, brand, exclude, exclude, limit) as unknown[];
  return raw.map(parseFoodRow).map(rowToCard);
}

// ---- live search merge (FR-2) ----

function draftToLiveFood(draft: ApiFoodDraft, cached: boolean): LiveFood {
  return {
    source: draft.source,
    sourceRef: draft.sourceRef,
    name: draft.name,
    brand: draft.brand,
    barcode: draft.barcode,
    provenance: draft.provenance,
    nutrientCount: draft.nutrientCount,
    per100g: draft.per100g,
    portions: draft.portions,
    cached,
  };
}

function rowToLiveFood(row: FoodRow): LiveFood {
  return {
    // callers filter to a live source; a user/recipe row never reaches here
    source: row.source as LiveSource,
    sourceRef: row.source_ref ?? '',
    name: row.name,
    brand: row.brand,
    barcode: row.barcode,
    provenance: row.provenance,
    nutrientCount: row.nutrient_count,
    per100g: rowToPer100g(row),
    portions: row.portions,
    cached: true,
  };
}

/**
 * P11: a source that cannot answer right now still owns its cached rows. The
 * local FTS index answers for it, marked `cached: true`, so a rate-limited
 * source never vanishes from the merged list — the owner can still pick and
 * log what they picked before.
 */
async function localFallbackForSource(
  db: Db,
  source: LiveSource,
  query: string,
): Promise<LiveFood[]> {
  const found = searchFoodRows(db, query, 20);
  return found.rows
    .filter((row) => row.source === source && row.source_ref !== null)
    .map(rowToLiveFood);
}

async function cachedRefs(db: Db, drafts: ApiFoodDraft[]): Promise<Set<string>> {
  const refs = drafts.map((d) => d.sourceRef);
  const out = new Set<string>();
  if (refs.length === 0) return out;
  const rows = await db
    .select({ source: foods.source, sourceRef: foods.sourceRef })
    .from(foods)
    .where(inArray(foods.sourceRef, refs));
  for (const r of rows) out.add(`${r.source}:${r.sourceRef}`);
  return out;
}

/** A barcode lookup, shaped as a draft list (null = not found, still an answer). */
async function barcodeDrafts(
  lookup: (code: string) => Promise<SourceOutcome<ApiFoodDraft | null>>,
  barcode: string,
): Promise<SourceOutcome<ApiFoodDraft[]>> {
  const res = await lookup(barcode);
  return res.ok
    ? { ok: true, value: res.value ? [res.value] : [] }
    : { ok: false, reason: res.reason };
}

export async function searchLive(
  db: Db,
  foodApi: FoodApi,
  query: string,
): Promise<LiveSourceResult[]> {
  const barcode = BARCODE_RE.test(query.trim());
  const trimmed = query.trim();
  const usdaPromise: Promise<SourceOutcome<ApiFoodDraft[]>> = barcode
    ? Promise.resolve({ ok: true as const, value: [] as ApiFoodDraft[] })
    : foodApi.searchUsda(query);

  const offPromise: Promise<SourceOutcome<ApiFoodDraft[]>> = barcode
    ? barcodeDrafts((code) => foodApi.barcodeOff(code), trimmed)
    : foodApi.searchOff(query);

  // FatSecret joins the text lane in parallel (it is keyed: absent = the
  // section never appears). A barcode is a *chain*: OFF first, FatSecret only
  // when OFF has no answer — never a duplicate lookup for a found product.
  const fatsecretPromise: Promise<SourceOutcome<ApiFoodDraft[]>> | null =
    foodApi.fatsecretEnabled && !barcode ? foodApi.searchFatsecret(query) : null;

  const [usda, off] = await Promise.all([usdaPromise, offPromise]);

  const shape = async (
    source: LiveSource,
    outcome: SourceOutcome<ApiFoodDraft[]>,
  ): Promise<LiveSourceResult> => {
    if (!outcome.ok) {
      // P11: the section stays, filled from the cache, and says why it is
      // degraded. A source vanishing behind a 429 is what made the mapping
      // sheet look broken.
      const fallback = await localFallbackForSource(db, source, query);
      return {
        source,
        available: false,
        unavailableReason: describeUnavailable(source, outcome),
        results: fallback,
      };
    }
    const cached = await cachedRefs(db, outcome.value);
    return {
      source,
      available: true,
      unavailableReason: null,
      results: outcome.value.map((d) =>
        draftToLiveFood(d, cached.has(`${d.source}:${d.sourceRef}`)),
      ),
    };
  };

  const results = [await shape('usda', usda), await shape('off', off)];

  if (fatsecretPromise !== null) {
    results.push(await shape('fatsecret', await fatsecretPromise));
  } else if (barcode && foodApi.fatsecretEnabled && (off.ok ? off.value.length === 0 : true)) {
    // OFF could not answer — the FatSecret rung of the chain gets a try and
    // reports honestly (a Basic key answers "missing scope" here).
    const fallback = await barcodeDrafts((code) => foodApi.barcodeFatsecret(code), trimmed);
    results.push(await shape('fatsecret', fallback));
  }

  return results;
}

// ---- custom foods (FR-3) ----

function countCoreValues(per100g: Per100gValuesInput): number {
  return Object.values(per100g).filter((v) => v !== null && v !== undefined && Number.isFinite(v))
    .length;
}

export async function createCustomFood(db: Db, input: CustomFoodInput): Promise<FoodCard> {
  const row = await upsertFood(db, {
    source: 'user',
    sourceRef: null,
    barcode: null,
    name: input.name,
    brand: input.brand ?? null,
    provenance: 'user',
    nutrientCount: countCoreValues(input.per100g),
    per100g: input.per100g,
    micros: {},
    portions: input.portions,
    searchText: (input.brand ?? '').trim(),
  });
  return rowToCard(row);
}

export async function updateCustomFood(db: Db, input: UpdateCustomFoodInput): Promise<FoodCard> {
  const existing = getFoodRow(db, input.id);
  if (existing.source !== 'user') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'only custom (user-created) foods are editable — API foods stay as fetched',
    });
  }
  // a plain UPDATE by id: user foods have no sourceRef, so the upsert's
  // (source, sourceRef) conflict target would never fire here
  await db
    .update(foods)
    .set({
      name: input.name,
      brand: input.brand ?? null,
      nutrientCount: countCoreValues(input.per100g),
      kcal: input.per100g.kcal ?? null,
      proteinG: input.per100g.proteinG ?? null,
      carbsG: input.per100g.carbsG ?? null,
      fatG: input.per100g.fatG ?? null,
      fiberG: input.per100g.fiberG ?? null,
      sugarG: input.per100g.sugarG ?? null,
      sodiumMg: input.per100g.sodiumMg ?? null,
      portions: input.portions,
      searchText: (input.brand ?? '').trim(),
      updatedAt: new Date(),
    })
    .where(eq(foods.id, input.id));
  return rowToCard(getFoodRow(db, input.id));
}

// Foods service: the local cache + cache-on-selection (spec §2.2), custom
// foods (FR-3), recents/favorites, and the live-search merge. The FTS layer
// itself lives in fts.ts; this file owns the `foods` rows.

import type {
  CustomFoodInputDraft,
  FoodCard,
  FoodPortionsResult,
  FoodProvenance,
  FoodSource,
  LiveFood,
  LiveSourceResult,
  PackBarcodeHit,
  Per100gValuesInput,
  Portion,
  UpdateCustomFoodInputDraft,
} from '@healthforge/shared/schemas';
import type { MicroVector, Per100gValues } from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { foods } from '../../db/schema';
import { describeUnavailable, isRateLimit } from '../foodapi/availability';
// the GTIN-13 padding helper lives with the adapter that needs it upstream;
// barcode resolution reuses it so both agree on the canonical form
import { toGtin13 } from '../foodapi/fatsecret';
import type { ApiFoodDraft, FoodApi, SourceOutcome } from '../foodapi/types';
import type { BundledFood, BundledPacks } from './bundled-loader';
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
    sourceUrl: row.source_url,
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
  /**
   * the citation a `label`-tier custom food carries; null for live sources and
   * for every caller that predates the column
   */
  sourceUrl?: string | null;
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
      sourceUrl: values.sourceUrl ?? null,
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
        sourceUrl: values.sourceUrl ?? null,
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
    // a live-source row has no vendor-page citation of its own
    sourceUrl: null,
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

/**
 * P14: a bundled catalog row, shaped as the live row the sheet already renders
 * (source + sourceRef identify it; selecting it caches it). `bundled: true`
 * is what the UI badges as "bundled — on-device".
 */
export function bundledToLiveFood(food: BundledFood): LiveFood {
  return {
    source: 'usda',
    sourceRef: food.fdcId,
    name: food.name,
    brand: food.brand,
    barcode: null,
    provenance: 'lab',
    nutrientCount: food.nutrientCount,
    per100g: food.per100g,
    portions: food.portions,
    cached: false,
    bundled: true,
    micros: food.micros,
  };
}

/**
 * Cache-first search, extended by P14: cached/custom/recipe rows first
 * (unchanged), then rows from the verified on-device catalog. Zero network.
 * A cached USDA row of the same fdcId wins its slot; the bundled row is not
 * repeated for it.
 */
export async function searchLocal(
  db: Db,
  query: string,
  limit = 20,
  packs?: BundledPacks | null,
): Promise<LocalSearchResult & { results: FoodCard[]; bundled: LiveFood[] }> {
  const found = searchFoodRows(db, query, limit);
  const cachedRefs = new Set(
    found.rows.filter((r) => r.source === 'usda' && r.source_ref !== null).map((r) => r.source_ref),
  );
  const bundled =
    packs?.status.foodIndex.state === 'serving'
      ? packs
          .search(query, limit)
          .filter((f) => !cachedRefs.has(f.fdcId))
          .map(bundledToLiveFood)
      : [];
  const results = found.rows.map((row) => {
    const card = rowToCard(row);
    // user-authored rows are the ones the sheet echoes back, so a custom
    // food's vector rides on its card. Cached USDA/OFF rows stay lean —
    // 20 results × 58 micros is real payload for a list nobody opened yet.
    return row.source === 'user' ? { ...card, micros: row.micros } : card;
  });
  return { ...found, results, bundled };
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
  packs?: BundledPacks | null,
): Promise<FoodCard> {
  const cached = await getCachedByRef(db, input.source, input.sourceRef);
  if (cached) return rowToCard(cached); // instant, zero network

  // P14: a bundled USDA row is selected without any network — the verified
  // artifact is authoritative for its own fdcId, and the ordinary idempotent
  // upsert makes it an ordinary cached row from then on.
  if (input.source === 'usda' && packs?.status.foodIndex.state === 'serving') {
    const bundled = packs.detail(input.sourceRef);
    if (bundled !== null) {
      const row = await upsertFood(db, {
        source: 'usda',
        sourceRef: bundled.fdcId,
        barcode: null,
        name: bundled.name,
        brand: bundled.brand,
        provenance: 'lab',
        nutrientCount: bundled.nutrientCount,
        per100g: bundled.per100g,
        micros: bundled.micros,
        portions: bundled.portions,
        // the artifact's own FTS text (aliases/common names), so caching a
        // bundled row never narrows what it matches once picked
        searchText: bundled.searchText,
        sourceUrl: null,
      });
      return rowToCard(row);
    }
  }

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

// ---- barcode resolution, one product (P9) ----

/**
 * One rung of the barcode chain as it actually answered. `available: false`
 * means the source was configured but could not answer (rate limit, outage,
 * missing scope) — distinct from "not attempted", which never gets a rung.
 */
export interface BarcodeAttempt {
  source: 'off' | 'fatsecret';
  available: boolean;
  reason: string | null;
}

/**
 * P9: a barcode resolves to ONE best food, not a list.
 *
 *   local cache (foods.barcode, zero network) → FatSecret (GTIN-13; a 12-digit
 *   UPC-A is padded) → Open Food Facts only when FatSecret has no answer.
 *
 * The order is the owner's decision (2026-12-01): FatSecret is the first source
 * of truth, USDA and OFF are backups. OFF-first was the old rule only because
 * FatSecret's barcode rung needed Premier; Premier Free is granted, and
 * FatSecret's US packaged-food coverage is the better first hop. For a found
 * product no further lookup happens — FatSecret's `find-by-id/v3` answers with
 * the food object including its `servings`, so the serving vector arrives in the
 * one call and a second `food.get` would be a duplicate request.
 *
 * A miss is an answer, not an error: `found: false` carries the honest note
 * that offers a custom food. No third source is invented.
 *
 * `cache: true` (web scan, typed barcode, MCP lookup_barcode) writes the found
 * product through the same idempotent upsert as cache-on-selection, so the row
 * is loggable by id at once and the next scan of that box is offline-instant.
 * `cache: false` is the read-only shape `searchLive` needs for its barcode
 * section — a search must not write.
 */
export interface BarcodeResolution {
  barcode: string;
  /** the GTIN-13 sent upstream (8- and 12-digit codes are padded) */
  gtin13: string | null;
  found: boolean;
  via: 'cache' | 'pack' | 'off' | 'fatsecret' | null;
  /** the cached row: always set on a cache hit, and on a live hit with cache: true */
  food: FoodCard | null;
  /** the live product when cache: false — the caller decides whether to write */
  draft: ApiFoodDraft | null;
  /**
   * P14: a GTIN-pack answer — name, brand, kcal per serving, serving
   * description only. Never zeros for macros the pack does not carry.
   */
  pack: PackBarcodeHit | null;
  /** true when the pack answered and no macro vector exists yet */
  packOnly: boolean;
  attempts: BarcodeAttempt[];
  note: string | null;
}

const BARCODE_NOT_FOUND_NOTE =
  'no product for that barcode in FatSecret or Open Food Facts — add it as a custom food from its label, or log a quick entry with the numbers you know';

/**
 * A product with no nutrition at all is not an answer you can log: OFF carries
 * non-food items (a shower gel has a barcode and no nutriments), and a sparse
 * label entry can be all nulls. The rung is skipped and the next one tried;
 * `nutrientCount` is the honest test (a real all-zero food — water, diet soda —
 * still counts its zero values).
 */
function hasNutrition(draft: ApiFoodDraft | null): draft is ApiFoodDraft {
  return draft !== null && draft.nutrientCount > 0;
}

/**
 * The barcode chain shared by the web scan affordance, typed barcode entry and
 * the MCP `lookup_barcode` tool. `searchLive` keeps its own section-shaped
 * barcode view (P8): same rungs, same adapters, but a search returns sections
 * and never writes.
 */
/**
 * Hop 0 of every barcode chain: the local cache, in both the scanned form and
 * the canonical GTIN-13 form a draft is stored as. One helper, because a
 * second chain that matched only the exact digits would spend a live call on
 * a UPC-A scan whose row is cached as EAN-13.
 */
function cachedBarcodeRows(db: Db, digits: string): FoodRow[] {
  const exact = searchFoodRows(db, digits);
  if (exact.barcodeExact) return exact.rows;
  const gtin13 = toGtin13(digits);
  return gtin13 === null || gtin13 === digits ? [] : searchFoodRows(db, gtin13).rows;
}

export async function resolveBarcode(
  db: Db,
  foodApi: FoodApi,
  barcode: string,
  opts: { cache?: boolean; packs?: BundledPacks | null; skipPack?: boolean } = {},
): Promise<BarcodeResolution> {
  const shouldCache = opts.cache ?? true;
  const digits = barcode.replace(/\D/g, '');
  const empty: BarcodeResolution = {
    barcode: digits,
    gtin13: null,
    found: false,
    via: null,
    food: null,
    draft: null,
    pack: null,
    packOnly: false,
    attempts: [],
    note: null,
  };

  if (!BARCODE_RE.test(digits)) {
    return { ...empty, note: `not a barcode — a product code is 8–14 digits` };
  }
  // the same padding the adapter applies for FatSecret; GTIN-13 is also the
  // canonical form stored in foods.barcode, so UPC-A and EAN-13 agree
  const gtin13 = toGtin13(digits);

  // hop 0: the local cache — repeat scans must never hit the network
  const cached = cachedBarcodeRows(db, digits)[0];
  if (cached) {
    return {
      ...empty,
      gtin13,
      found: true,
      via: 'cache',
      food: rowToCard(cached),
    };
  }

  // hop 1 (P14): the GTIN pack — after the cache, before any live source. It
  // answers with what a label said and nothing more; `skipPack` continues the
  // live chain on demand ("fetch full macros").
  const packHit = opts.skipPack ? null : (opts.packs?.gtins?.lookup(digits) ?? null);
  if (packHit !== null) {
    return {
      ...empty,
      gtin13,
      found: true,
      via: 'pack',
      pack: packHit,
      packOnly: true,
      note: 'kcal only — no macro data (USDA Branded pack); continue to the live sources for full macros',
    };
  }

  const attempts: BarcodeAttempt[] = [];
  const done = async (
    draft: ApiFoodDraft,
    via: 'off' | 'fatsecret',
  ): Promise<BarcodeResolution> => {
    // the product code IS the identity here, so it is stored even when the
    // source's own draft left the column empty (FatSecret's food.get does)
    const withBarcode: ApiFoodDraft = { ...draft, barcode: gtin13 ?? digits };
    if (!shouldCache) {
      return { ...empty, gtin13, found: true, via, draft: withBarcode, attempts };
    }
    const row = await upsertFood(db, draftToInsertValues(withBarcode));
    return { ...empty, gtin13, found: true, via, food: rowToCard(row), attempts };
  };

  // hop 1: FatSecret, GTIN-13 padded — the first source of truth. Absent keys
  // are not a failed rung: the chain simply starts at OFF.
  let fatsecretShell: ApiFoodDraft | null = null;
  if (foodApi.fatsecretEnabled) {
    const fatsecret = await foodApi.barcodeFatsecret(digits);
    attempts.push({
      source: 'fatsecret',
      available: fatsecret.ok,
      reason: fatsecret.ok ? null : describeUnavailable('fatsecret', fatsecret),
    });
    if (fatsecret.ok && hasNutrition(fatsecret.value)) return done(fatsecret.value, 'fatsecret');
    if (fatsecret.ok && fatsecret.value !== null) fatsecretShell = fatsecret.value;
  }

  // hop 2: Open Food Facts — reached only when FatSecret has no loggable answer
  // for the code (unknown product, or a product with no nutrition at all).
  const off = await foodApi.barcodeOff(digits);
  attempts.push({
    source: 'off',
    available: off.ok,
    reason: off.ok ? null : describeUnavailable('off', off),
  });
  if (off.ok && hasNutrition(off.value)) return done(off.value, 'off');
  // OFF knows the code but carries no nutrition for it — often a non-food item
  const offShell = off.ok && off.value !== null ? off.value : null;

  // a product exists but nobody has its nutrition: name it, and offer the label
  const shell = fatsecretShell ?? offShell;
  const note =
    shell === null
      ? BARCODE_NOT_FOUND_NOTE
      : `a product matches that barcode (${shell.name}${shell.brand ? ` — ${shell.brand}` : ''}) but no source carries its nutrition — add it as a custom food from the label, or log a quick entry with the numbers you know`;

  return { ...empty, gtin13, attempts, note };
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
  packs?: BundledPacks | null,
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
  // P14: a bundled row's portions ride the artifact — no detail call, no
  // invented sizes; an empty list stays the honest "type grams".
  if (input.source === 'usda' && packs?.status.foodIndex.state === 'serving') {
    const bundled = packs.detail(input.sourceRef);
    if (bundled !== null) {
      return {
        source: input.source,
        sourceRef: input.sourceRef,
        portions: bundled.portions,
        cached: true,
      };
    }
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
  packs?: BundledPacks | null,
): Promise<LiveSourceResult[]> {
  const trimmed = query.trim();
  const barcode = BARCODE_RE.test(trimmed);

  // P14: a barcode's offline hops answer BEFORE any promise is created, so a
  // code the cache or the verified pack already answers spends no live call.
  // Both end the section list rather than filling it: the cache's rows are the
  // caller's local results already, and the spec forbids any search procedure
  // from returning pack rows (the pack is a product lookup, not a search).
  if (barcode && (cachedBarcodeRows(db, trimmed).length > 0 || packs?.gtins?.lookup(trimmed))) {
    return [];
  }

  // Source order is the owner's law (P9): fatsecret → usda → off. FatSecret is
  // the first source of truth and its text search is attempted first whenever
  // the key exists (absent keys = the section never appears); USDA and OFF are
  // backups. A barcode is a *chain* instead: FatSecret first, OFF only when
  // FatSecret has no answer — never a duplicate lookup for a found product.
  const fatsecretPromise: Promise<SourceOutcome<ApiFoodDraft[]>> | null = foodApi.fatsecretEnabled
    ? barcode
      ? barcodeDrafts((code) => foodApi.barcodeFatsecret(code), trimmed)
      : foodApi.searchFatsecret(query)
    : null;

  const usdaPromise: Promise<SourceOutcome<ApiFoodDraft[]>> = barcode
    ? Promise.resolve({ ok: true as const, value: [] as ApiFoodDraft[] })
    : foodApi.searchUsda(query);

  const offTextPromise: Promise<SourceOutcome<ApiFoodDraft[]>> | null = barcode
    ? null
    : foodApi.searchOff(query);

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

  // P14 identity collapse: a bundled USDA row answers for its own fdcId, so a
  // live USDA row with the same sourceRef is dropped — the food is shown once,
  // marked "bundled — on-device". Cross-source rows are untouched (P11).
  // A barcode is a chain, never a catalog lookup.
  const bundledRefs =
    !barcode && packs?.status.foodIndex.state === 'serving'
      ? new Set(packs.search(trimmed, 20).map((f) => f.fdcId))
      : new Set<string>();
  const collapse = (sections: LiveSourceResult[]): LiveSourceResult[] =>
    bundledRefs.size === 0
      ? sections
      : sections.map((section) =>
          section.source === 'usda'
            ? { ...section, results: section.results.filter((r) => !bundledRefs.has(r.sourceRef)) }
            : section,
        );

  const fatsecretOutcome = fatsecretPromise === null ? null : await fatsecretPromise;

  if (barcode) {
    // The online rungs are the same ones resolveBarcode runs (FatSecret first,
    // OFF only when FatSecret has no answer). A rung answers only when it
    // carries nutrition (the same rule
    // resolveBarcode applies): a product with no numbers cannot be logged, so
    // it is not an answer and OFF is still asked. One code, at most one row.
    const fatsecretDraft = fatsecretOutcome?.ok ? (fatsecretOutcome.value[0] ?? null) : null;
    const fatsecretAnswered = hasNutrition(fatsecretDraft);
    const fatsecretSection: SourceOutcome<ApiFoodDraft[]> =
      fatsecretOutcome !== null && fatsecretOutcome.ok && !fatsecretAnswered
        ? { ok: true, value: [] }
        : (fatsecretOutcome ?? { ok: true, value: [] });

    const offOutcome = fatsecretAnswered
      ? null
      : await barcodeDrafts((code) => foodApi.barcodeOff(code), trimmed);

    const sections: LiveSourceResult[] = [];
    if (fatsecretOutcome !== null) sections.push(await shape('fatsecret', fatsecretSection));
    sections.push(await shape('usda', await usdaPromise));
    if (offOutcome !== null) sections.push(await shape('off', offOutcome));
    return collapse(sections);
  }

  const results: LiveSourceResult[] = [];
  if (fatsecretOutcome !== null) results.push(await shape('fatsecret', fatsecretOutcome));
  results.push(await shape('usda', await usdaPromise));
  if (offTextPromise !== null) results.push(await shape('off', await offTextPromise));
  return collapse(results);
}

// ---- custom foods (FR-3) ----

function countCoreValues(per100g: Per100gValuesInput): number {
  return Object.values(per100g).filter((v) => v !== null && v !== undefined && Number.isFinite(v))
    .length;
}

const LABEL_NEEDS_CITATION =
  'provenance "label" requires a sourceUrl — cite the vendor nutrition page';

/**
 * The `clientRef`-keyed write result: the card plus whether this call inserted
 * the row (`true`) or refreshed an existing one (`false`). Write-path only —
 * the flag never rides a read.
 */
export type CustomFoodWriteResult = FoodCard & { created: boolean };

/** The row a `clientRef` already owns, or null — the retry-safe create's key. */
async function userRefRow(db: Db, clientRef: string): Promise<FoodRow | null> {
  const rows = await db
    .select({ id: foods.id })
    .from(foods)
    .where(and(eq(foods.source, 'user'), eq(foods.sourceRef, clientRef)))
    .limit(1);
  const hit = rows[0];
  return hit ? getFoodRow(db, hit.id) : null;
}

export async function createCustomFood(
  db: Db,
  input: CustomFoodInputDraft,
): Promise<CustomFoodWriteResult> {
  const micros = input.micros ?? {};
  const portions = input.portions ?? [];
  const provenance = input.provenance ?? 'user';
  const sourceUrl = input.sourceUrl ?? null;
  // refuse before any write: a label-tier row without its citation is not data
  // the owner can check, and the schema cannot be the only fence (direct callers)
  if (provenance === 'label' && (sourceUrl === null || sourceUrl.trim() === '')) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: LABEL_NEEDS_CITATION });
  }
  // a clientRef makes the create idempotent on the EXISTING (source, source_ref)
  // index: upsertFood's onConflictDoUpdate target arbitrates the retry, and the
  // pre-read only says whether this call created the row.
  const clientRef = input.clientRef ?? null;
  const existing = clientRef !== null ? await userRefRow(db, clientRef) : null;
  const row = await upsertFood(db, {
    source: 'user',
    sourceRef: clientRef,
    barcode: null,
    name: input.name,
    brand: input.brand ?? null,
    provenance,
    // core values plus micros, the same rule the live sources use
    nutrientCount: countCoreValues(input.per100g) + Object.keys(micros).length,
    per100g: input.per100g,
    micros,
    portions,
    searchText: (input.brand ?? '').trim(),
    sourceUrl,
  });
  return { ...rowToCard(row), micros: row.micros, created: existing === null };
}

export async function updateCustomFood(
  db: Db,
  input: UpdateCustomFoodInputDraft,
): Promise<FoodCard> {
  const existing = getFoodRow(db, input.id);
  if (existing.source !== 'user') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'only custom (user-created) foods are editable — API foods stay as fetched',
    });
  }
  // the ref is the food's identity: a payload may repeat the stored value but
  // never move it (a new ref would silently create a second food next time)
  if (input.clientRef !== undefined && input.clientRef !== existing.source_ref) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'clientRef is immutable — it was set when the food was created',
    });
  }
  // absent means "keep what is stored": a client that predates micros must not
  // erase a vector it never knew about, and an omitted provenance must not
  // demote a stored label row
  const micros = input.micros ?? existing.micros;
  const provenance = input.provenance ?? existing.provenance;
  const sourceUrl = input.sourceUrl ?? existing.source_url;
  // the URL may come from storage, so the merged row — not just the payload —
  // is what the label rule must pass before the UPDATE
  if (provenance === 'label' && (sourceUrl === null || sourceUrl.trim() === '')) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: LABEL_NEEDS_CITATION });
  }
  // a plain UPDATE by id: user foods have no sourceRef, so the upsert's
  // (source, sourceRef) conflict target would never fire here
  await db
    .update(foods)
    .set({
      name: input.name,
      brand: input.brand ?? null,
      provenance,
      sourceUrl,
      nutrientCount: countCoreValues(input.per100g) + Object.keys(micros).length,
      kcal: input.per100g.kcal ?? null,
      proteinG: input.per100g.proteinG ?? null,
      carbsG: input.per100g.carbsG ?? null,
      fatG: input.per100g.fatG ?? null,
      fiberG: input.per100g.fiberG ?? null,
      sugarG: input.per100g.sugarG ?? null,
      sodiumMg: input.per100g.sodiumMg ?? null,
      micros,
      portions: input.portions ?? existing.portions,
      searchText: (input.brand ?? '').trim(),
      updatedAt: new Date(),
    })
    .where(eq(foods.id, input.id));
  const row = getFoodRow(db, input.id);
  return { ...rowToCard(row), micros: row.micros };
}

// Local food search over the FTS5 indexes (migration 0002), raw SQL beside
// drizzle (spec §4). Cache-first: this module never touches the network.
//
// Stages, cheapest first:
//   0. exact barcode (plain indexed lookup)
//   1. unicode61 prefix match — "chick*" per token, bm25 relevance with
//      name/brand/searchText weights, provenance tier ordered first
//      (lab > label > user, spec §2.1)
//   2. trigram substring match for tokens FTS missed (≥3 chars)
//   3. typo net — trigram-OR recall of the query's trigrams, then a bounded
//      edit-distance filter ("chikcen" → "chicken breast")

import type { FoodProvenance, FoodSource } from '@healthforge/shared/schemas';
import type { Db } from '../../db/client';

export type { FoodProvenance, FoodSource };

export interface FoodRow {
  id: number;
  profile_id: number;
  source: FoodSource;
  source_ref: string | null;
  barcode: string | null;
  name: string;
  brand: string | null;
  provenance: FoodProvenance;
  nutrient_count: number;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  sugar_g: number | null;
  sodium_mg: number | null;
  micros: Record<string, { name: string; unit: string; value: number }>;
  portions: Array<{ name: string; grams: number }>;
  source_url: string | null;
  verified: number;
  search_text: string;
  is_favorite: number;
  use_count: number;
  last_used_at: number | null;
}

const TIER_SQL = "CASE f.provenance WHEN 'lab' THEN 0 WHEN 'label' THEN 1 ELSE 2 END";

export const FOOD_COLUMNS =
  'f.id, f.profile_id, f.source, f.source_ref, f.barcode, f.name, f.brand, f.provenance, ' +
  'f.nutrient_count, f.kcal, f.protein_g, f.carbs_g, f.fat_g, f.fiber_g, f.sugar_g, f.sodium_mg, ' +
  'f.micros, f.portions, f.source_url, f.verified, f.search_text, f.is_favorite, f.use_count, f.last_used_at';

export const BARCODE_RE = /^\d{8,14}$/;

/** Split a query into FTS-safe unicode word tokens. */
export function tokenizeQuery(query: string): string[] {
  return (query.match(/[\p{L}\p{N}]+/gu) ?? []).map((t) => t.toLowerCase());
}

function prefixMatchExpr(tokens: string[]): string | null {
  if (tokens.length === 0) return null;
  // implicit AND across tokens; each token is a prefix term
  return tokens.map((t) => `${t}*`).join(' ');
}

function trigramsOf(token: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 3 <= token.length; i++) out.push(token.slice(i, i + 3));
  return out;
}

function trigramMatchExpr(tokens: string[]): string | null {
  const eligible = tokens.filter((t) => t.length >= 3);
  if (eligible.length === 0) return null;
  return eligible.join(' ');
}

function trigramOrExpr(tokens: string[]): string | null {
  const grams = new Set<string>();
  for (const t of tokens) {
    for (const g of trigramsOf(t)) grams.add(g);
  }
  if (grams.size === 0) return null;
  return [...grams].join(' OR ');
}

/** Bounded Levenshtein (early exit): distance, or null when > max. */
export function boundedLevenshtein(a: string, b: string, max: number): number | null {
  if (Math.abs(a.length - b.length) > max) return null;
  if (a === b) return 0;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let best = cur[0]!;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.codePointAt(i - 1) === b.codePointAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (cur[j]! < best) best = cur[j]!;
    }
    if (best > max) return null; // row minimum already exceeds the bound
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]!;
  }
  const final = prev[b.length]!;
  return final > max ? null : final;
}

/** Name-token best-distance score for typo ranking (null = no token close). */
function typoScore(row: FoodRow, tokens: string[]): number | null {
  const nameTokens = tokenizeQuery(row.name);
  let total = 0;
  for (const q of tokens) {
    const allowed = q.length >= 7 ? 2 : q.length >= 4 ? 1 : 0;
    if (allowed === 0) continue;
    let best: number | null = null;
    for (const nt of nameTokens) {
      const d = boundedLevenshtein(q, nt, allowed);
      if (d !== null && (best === null || d < best)) best = d;
    }
    if (best === null) return null; // some query token matches nothing closely
    total += best;
  }
  return total;
}

function rowsBySql(db: Db, sql: string, params: unknown[]): FoodRow[] {
  const raw = db.$client.prepare(sql).all(...params) as unknown[];
  // raw better-sqlite3 reads do not apply drizzle's JSON-mode parsing
  return raw.map(parseFoodRow);
}

function parseJson(value: unknown, fallback: unknown): unknown {
  if (typeof value !== 'string') return value ?? fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/** Fix up a raw better-sqlite3 row into the FoodRow shape (JSON columns parsed). */
export function parseFoodRow(raw: unknown): FoodRow {
  const r = raw as FoodRow & { micros: unknown; portions: unknown };
  return {
    ...r,
    micros: parseJson(r.micros, {}) as FoodRow['micros'],
    portions: parseJson(r.portions, []) as FoodRow['portions'],
  };
}

function byBarcode(db: Db, barcode: string): FoodRow[] {
  return rowsBySql(db, `SELECT ${FOOD_COLUMNS} FROM foods f WHERE f.barcode = ? LIMIT 5`, [
    barcode,
  ]);
}

function byPrefix(db: Db, match: string, limit: number): FoodRow[] {
  return rowsBySql(
    db,
    `SELECT ${FOOD_COLUMNS} FROM food_fts ft JOIN foods f ON f.id = ft.rowid
     WHERE food_fts MATCH ?
     ORDER BY ${TIER_SQL}, bm25(food_fts, 10.0, 3.0, 1.0)
     LIMIT ?`,
    [match, limit],
  );
}

function byTrigram(db: Db, match: string, limit: number): FoodRow[] {
  return rowsBySql(
    db,
    `SELECT ${FOOD_COLUMNS} FROM food_fts_trigram ft JOIN foods f ON f.id = ft.rowid
     WHERE food_fts_trigram MATCH ?
     ORDER BY ${TIER_SQL}, bm25(food_fts_trigram)
     LIMIT ?`,
    [match, limit],
  );
}

export interface LocalSearchResult {
  barcodeExact: boolean;
  rows: FoodRow[];
}

/**
 * The local cache search. Zero network. Results are deduped across stages
 * with earlier stages keeping their rank position.
 */
export function searchFoodRows(db: Db, query: string, limit = 20): LocalSearchResult {
  const trimmed = query.trim();
  if (trimmed.length === 0) return { barcodeExact: false, rows: [] };
  const tokens = tokenizeQuery(trimmed);

  // stage 0: exact barcode
  if (BARCODE_RE.test(trimmed)) {
    const exact = byBarcode(db, trimmed);
    if (exact.length > 0) return { barcodeExact: true, rows: exact };
  }

  const seen = new Set<number>();
  const rows: FoodRow[] = [];
  const push = (candidates: FoodRow[]): void => {
    for (const r of candidates) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      rows.push(r);
      if (rows.length >= limit) return;
    }
  };

  // stage 1: unicode61 prefix
  const prefixExpr = prefixMatchExpr(tokens);
  if (prefixExpr) push(byPrefix(db, prefixExpr, limit));

  // stage 2: trigram substring for what prefix missed
  if (rows.length < limit) {
    const triExpr = trigramMatchExpr(tokens);
    if (triExpr) push(byTrigram(db, triExpr, limit * 2));
  }

  // stage 3: typo net — OR the query's trigrams for recall, filter by
  // bounded edit distance against name tokens, rank by distance then tier
  if (rows.length < limit) {
    const orExpr = trigramOrExpr(tokens);
    if (orExpr) {
      const candidates = byTrigram(db, orExpr, limit * 4).filter((r) => !seen.has(r.id));
      const scored: Array<{ row: FoodRow; score: number }> = [];
      for (const r of candidates) {
        const score = typoScore(r, tokens);
        if (score !== null) scored.push({ row: r, score });
      }
      scored.sort(
        (a, b) =>
          a.score - b.score ||
          (a.row.provenance === b.row.provenance ? 0 : a.row.provenance === 'lab' ? -1 : 1) ||
          a.row.name.localeCompare(b.row.name),
      );
      push(scored.map((s) => s.row));
    }
  }

  return { barcodeExact: false, rows };
}

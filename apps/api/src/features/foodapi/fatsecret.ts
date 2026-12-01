// FatSecret Platform API client (P8, spec §2.2): the third food source, behind
// FATSECRET_CLIENT_KEY / FATSECRET_CLIENT_SECRET. Empty keys = the source is
// disabled, not broken — exactly the USDA_API_KEY pattern.
//
// Documented shape (platform.fatsecret.com/docs, read 2026-11-30; Premier
// Free granted 2026-12-01 and re-probed live from the dev box):
//   * OAuth 2.0 client-credentials: POST oauth.fatsecret.com/connect/token with
//     HTTP Basic client_id:client_secret and a form body of
//     `grant_type=client_credentials&scope=premier barcode`; the token lives
//     24 h. Premier features ride on the `premier` scope — `autocomplete` and
//     `categories` are *not* scopes (they answer 400 invalid_scope); a Basic
//     token cannot request `barcode` at all. fatsecret requires token requests
//     from a pre-registered IP, so this is a server-side source only (never a
//     browser call).
//   * food search: GET /rest/foods/search/v2|v3?search_expression=…&format=json.
//     v3 is the default (P9, live-probed 2026-12-01); FATSECRET_SEARCH_PATH
//     overrides it, including back to v1.
//   * one food: GET /rest/food/v3?food_id=… — the full serving vector.
//   * barcode: GET /rest/food/barcode/find-by-id/v3?barcode=<GTIN-13>. Premier-
//     scoped: on a Basic key this answers error 14 "Missing scope", which this
//     client reports as an honest unavailable reason rather than a result.
//
// Data quirks handled here: JSON collapses single-element arrays into bare
// objects (`food`, `serving`) — every collection goes through oneOrMany; every
// nutrient arrives as a *string*; sodium is already milligrams (unlike OFF);
// values are per *serving*, so they are rescaled to per-100 g using the
// serving's metric_serving_amount (g, or oz converted at 28.3495 g/oz).
// fatsecret is label-tier data (spec §2.1) whether food_type says Brand or
// Generic.

import type { Portion } from '@healthforge/shared/schemas';
import type { MicroVector, Per100gValues } from '@healthforge/shared/utils';
import { z } from 'zod';

import { CANONICAL_MICROS, normalizeUnit } from './nutrientKeys';
import type { RequestLog } from './requestLog';
import type { ApiFoodDraft, SourceOutcome } from './types';

const DEFAULT_BASE = 'https://platform.fatsecret.com';
const DEFAULT_TOKEN_URL = 'https://oauth.fatsecret.com/connect/token';
// P9 search-path decision (live-probed 2026-12-01 on a Premier key): default
// to v3, not v1. v1 is Basic-only and its `food_description` is a serving-basis
// string ("Per 1 can - Calories: 140kcal …"), which is deliberately never
// rescaled — so on a 4-query × 5-row sample none of 20 v1 rows carried a
// per-100 g value, while 18 of 20 v3 rows carried a gram/oz serving that maps.
// v3 therefore gives the search row real per-100 g values, named portions and
// micros, which also answers the P12 "+ portions" expand without a detail call.
// The `food.get` detail call on selection STAYS: the search payload is the
// search-page serving subset (often a single serving, sometimes ml-only, where
// no gram basis exists), so it is a preview, not the authoritative vector.
const DEFAULT_SEARCH_PATH = '/rest/foods/search/v3';
/** fatsecret's own scope name for the barcode + Premier dataset features */
const TOKEN_SCOPE = 'premier barcode';
const DEFAULT_FOOD_PATH = '/rest/food/v3';
const DEFAULT_BARCODE_PATH = '/rest/food/barcode/find-by-id/v3';
const MAX_RESULTS = 8;
const GRAMS_PER_OZ = 28.3495;
/** refresh this long before the token's stated expiry */
const TOKEN_MARGIN_MS = 60_000;

// ---- response schemas (tolerant: fatsecret sends numbers as strings) ----

const numericString = z.union([z.string(), z.number()]).nullish();

const ServingSchema = z.object({
  serving_id: numericString,
  serving_description: z.string().nullish(),
  metric_serving_amount: numericString,
  metric_serving_unit: z.string().nullish(),
  measurement_description: z.string().nullish(),
  calories: numericString,
  carbohydrate: numericString,
  protein: numericString,
  fat: numericString,
  saturated_fat: numericString,
  polyunsaturated_fat: numericString,
  monounsaturated_fat: numericString,
  trans_fat: numericString,
  cholesterol: numericString,
  sodium: numericString,
  potassium: numericString,
  fiber: numericString,
  sugar: numericString,
  added_sugars: numericString,
  vitamin_a: numericString,
  vitamin_c: numericString,
  vitamin_d: numericString,
  calcium: numericString,
  iron: numericString,
});
type Serving = z.infer<typeof ServingSchema>;

const FoodSchema = z.object({
  food_id: numericString,
  food_name: z.string().nullish(),
  food_type: z.string().nullish(),
  brand_name: z.string().nullish(),
  food_url: z.string().nullish(),
  /** v1 search: "Per 100g - Calories: 21kcal | Fat: 0.16g | …" */
  food_description: z.string().nullish(),
  servings: z
    .object({
      serving: oneOrMany(ServingSchema).nullish(),
    })
    .nullish(),
});
type Food = z.infer<typeof FoodSchema>;

// v1 search answers {foods:{food:[…]}}; the newer versions nest the same list
// under foods_search.results — accept both rather than pinning one shape.
const SearchResponseSchema = z.object({
  foods: z.object({ food: oneOrMany(FoodSchema).nullish() }).nullish(),
  foods_search: z
    .object({
      total_results: numericString,
      page_number: numericString,
      results: z.object({ food: oneOrMany(FoodSchema).nullish() }).nullish(),
    })
    .nullish(),
});

const FoodResponseSchema = z.object({ food: FoodSchema.nullish() });

const TokenResponseSchema = z.object({
  access_token: z.string(),
  token_type: z.string().nullish(),
  expires_in: numericString,
});

const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.union([z.number(), z.string()]).nullish(),
    message: z.string().nullish(),
  }),
});

/** fatsecret's JSON drops the array wrapper for a single element. */
function oneOrMany<T extends z.ZodTypeAny>(schema: T) {
  return z.union([z.array(schema), schema]).transform((v) => (Array.isArray(v) ? v : [v]));
}

/**
 * A wrong path / blocked IP can also answer with fatsecret's HTML "Platform
 * Error" page (HTTP 200 or 302). That page must never reach JSON.parse, and
 * its presence is worth naming in the reason the UI shows.
 */
function isPlatformErrorHtml(text: string): boolean {
  return /An error occurred while processing your request/i.test(text);
}

function platformRequestId(html: string): string | null {
  const match = /Request ID[^0-9a-zA-Z]*([0-9a-zA-Z-]{8,})/i.exec(html);
  return match?.[1] ?? null;
}

function toNum(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

// ---- nutrient mapping ----

interface MicroField {
  field: keyof Serving;
  key: string;
  name: string;
  unit: string;
}

/** The 19 documented nutrient fields minus the seven core values. */
const MICRO_FIELDS: readonly MicroField[] = [
  { field: 'saturated_fat', key: 'saturated-fat', name: 'Saturated fat', unit: 'g' },
  {
    field: 'polyunsaturated_fat',
    key: 'polyunsaturated-fat',
    name: 'Polyunsaturated fat',
    unit: 'g',
  },
  {
    field: 'monounsaturated_fat',
    key: 'monounsaturated-fat',
    name: 'Monounsaturated fat',
    unit: 'g',
  },
  { field: 'trans_fat', key: 'trans-fat', name: 'Trans fat', unit: 'g' },
  { field: 'cholesterol', key: 'cholesterol', name: 'Cholesterol', unit: 'mg' },
  { field: 'potassium', key: 'potassium', name: 'Potassium, K', unit: 'mg' },
  { field: 'vitamin_a', key: 'vitamin-a', name: 'Vitamin A', unit: 'µg' },
  { field: 'vitamin_c', key: 'vitamin-c', name: 'Vitamin C, total ascorbic acid', unit: 'mg' },
  { field: 'vitamin_d', key: 'vitamin-d', name: 'Vitamin D (D2 + D3)', unit: 'µg' },
  { field: 'calcium', key: 'calcium', name: 'Calcium, Ca', unit: 'mg' },
  { field: 'iron', key: 'iron', name: 'Iron, Fe', unit: 'mg' },
  { field: 'added_sugars', key: 'added-sugars', name: 'Added sugars', unit: 'g' },
];

const CANONICAL_BY_KEY = new Map(CANONICAL_MICROS.map((m) => [m.key as string, m]));

/** Gram basis of a serving, or null when the serving carries no metric weight. */
function gramBasis(serving: Serving): number | null {
  const amount = toNum(serving.metric_serving_amount);
  if (amount === null || amount <= 0) return null;
  const unit = serving.metric_serving_unit?.trim().toLowerCase();
  if (unit === 'g') return amount;
  if (unit === 'oz') return amount * GRAMS_PER_OZ;
  return null;
}

/**
 * Map one serving onto per-100 g values + the micro vector. Values arrive per
 * serving and are scaled by 100 / serving grams.
 */
export function mapServing(serving: Serving): {
  per100g: Per100gValues;
  micros: MicroVector;
  nutrientCount: number;
  grams: number;
} | null {
  const grams = gramBasis(serving);
  if (grams === null) return null;
  const factor = 100 / grams;

  const per100g: Per100gValues = {};
  const micros: MicroVector = {};
  let coreCount = 0;

  const takeCore = (field: keyof Serving, target: keyof Per100gValues): void => {
    const value = toNum(serving[field]);
    if (value === null) return;
    per100g[target] = Math.round(value * factor * 1000) / 1000;
    coreCount += 1;
  };
  // sodium arrives in milligrams already (OFF's grams trap does not apply)
  takeCore('calories', 'kcal');
  takeCore('protein', 'proteinG');
  takeCore('carbohydrate', 'carbsG');
  takeCore('fat', 'fatG');
  takeCore('fiber', 'fiberG');
  takeCore('sugar', 'sugarG');
  takeCore('sodium', 'sodiumMg');

  for (const micro of MICRO_FIELDS) {
    const value = toNum(serving[micro.field]);
    if (value === null) continue;
    const scaled = Math.round(value * factor * 1000) / 1000;
    const canonical = CANONICAL_BY_KEY.get(micro.key);
    if (canonical && normalizeUnit(canonical.unit) === normalizeUnit(micro.unit)) {
      micros[canonical.key] = { name: canonical.usdaName, unit: canonical.unit, value: scaled };
    } else {
      micros[`fatsecret:${micro.key}`] = { name: micro.name, unit: micro.unit, value: scaled };
    }
  }

  return { per100g, micros, nutrientCount: coreCount + Object.keys(micros).length, grams };
}

function firstNonEmpty(...values: Array<string | null | undefined>): string | null {
  for (const v of values) {
    if (v && v.trim().length > 0) return v.trim();
  }
  return null;
}

/**
 * v1 search carries only `food_description` — a compact per-100 g string:
 *   "Per 100g - Calories: 21kcal | Fat: 0.16g | Carbs: 4.37g | Protein: 0.79g"
 * It is a *preview* (no micros, no portions); the authoritative vector still
 * comes from food.get on selection. Servings-based descriptions ("Per 1/2
 * cup") are NOT per-100 g and are deliberately not parsed into per-100 g.
 */
export function parseFoodDescription(description: string): {
  per100g: Per100gValues;
  nutrientCount: number;
} {
  const per100g: Per100gValues = {};
  const match = /^per\s*100\s*g\b/i.exec(description.trim());
  if (match === null) return { per100g, nutrientCount: 0 };
  let count = 0;
  const take = (label: string, unit: string, key: keyof Per100gValues): void => {
    const hit = new RegExp(`${label}\\s*:\\s*([\\d.]+)\\s*${unit}`, 'i').exec(description);
    if (hit === null) return;
    const value = Number(hit[1]);
    if (!Number.isFinite(value)) return;
    per100g[key] = value;
    count += 1;
  };
  take('calories', 'kcal', 'kcal');
  take('fat', 'g', 'fatG');
  take('carbs', 'g', 'carbsG');
  take('protein', 'g', 'proteinG');
  return { per100g, nutrientCount: count };
}

/** Map a fatsecret food onto the draft the cache-on-selection path stores. */
export function foodToDraft(food: Food): ApiFoodDraft | null {
  const foodId = food.food_id != null ? String(food.food_id).trim() : '';
  const name = firstNonEmpty(food.food_name);
  if (foodId.length === 0 || name === null) return null;

  const servings = food.servings?.serving ?? [];
  // the first gram-denominated serving is the per-100 g basis; every other
  // gram serving becomes a named portion
  let mapped: ReturnType<typeof mapServing> = null;
  const portions: Portion[] = [];
  for (const serving of servings) {
    const candidate = mapServing(serving);
    if (candidate === null) continue;
    mapped ??= candidate;
    const label = serving.serving_description?.trim();
    if (label && label.length > 0) {
      portions.push({ name: label.slice(0, 64), grams: Math.round(candidate.grams * 10) / 10 });
    }
    if (portions.length >= 20) break;
  }
  const basis =
    mapped ??
    (food.food_description != null
      ? { ...parseFoodDescription(food.food_description), micros: {}, portions: [] }
      : { per100g: {}, micros: {}, nutrientCount: 0 });

  const brand = firstNonEmpty(food.brand_name);
  return {
    source: 'fatsecret',
    sourceRef: foodId,
    name: name.slice(0, 200),
    brand: brand?.slice(0, 120) ?? null,
    barcode: null,
    provenance: 'label',
    per100g: basis.per100g,
    micros: basis.micros,
    portions,
    nutrientCount: basis.nutrientCount,
    searchText: [brand ?? '', food.food_type ?? ''].join(' ').trim(),
  };
}

// ---- client ----

export interface FatSecretClientDeps {
  clientKey: string;
  clientSecret: string;
  /** API host root (default https://platform.fatsecret.com) */
  baseUrl?: string;
  /** token endpoint (default https://oauth.fatsecret.com/connect/token) */
  tokenUrl?: string;
  searchPath?: string;
  foodPath?: string;
  barcodePath?: string;
  /** localization region for search/barcode (default US — the Basic dataset) */
  region?: string;
  timeoutMs: number;
  log: RequestLog;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

type HttpOutcome =
  | { ok: true; status: number; json: unknown }
  | { ok: false; status: number | null; reason: string; json: unknown };

/** Barcodes are GTIN-13 upstream: UPC-A gains a leading zero, EAN-8 five. */
export function toGtin13(barcode: string): string | null {
  const digits = barcode.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 14) return null;
  return digits.length > 13 ? digits.slice(-13) : digits.padStart(13, '0');
}

function apiError(json: unknown): { code: string; message: string } | null {
  const parsed = ErrorEnvelopeSchema.safeParse(json);
  if (!parsed.success) return null;
  const code = parsed.data.error.code;
  return {
    code: code === null || code === undefined ? '' : String(code),
    message: parsed.data.error.message?.trim() ?? '',
  };
}

/** A fatsecret error envelope → the human reason a source result carries. */
function errorReason(outcome: Extract<HttpOutcome, { ok: false }>): string {
  const err = apiError(outcome.json);
  if (err === null) return outcome.reason;
  // code 21 is the one failure a self-hoster can actually act on
  if (err.code === '21') {
    const ip = /'([^']+)'/.exec(err.message)?.[1];
    return `FatSecret rejected this server's IP${ip ? ` (${ip})` : ''} — add the instance's public IP to the app's whitelist on platform.fatsecret.com`;
  }
  const detail = err.message.length > 0 ? err.message : 'unknown error';
  return `FatSecret error ${err.code || '?'}: ${detail}`;
}

export class FatSecretClient {
  private token: { value: string; expiresAt: number } | null = null;
  private tokenInFlight: Promise<SourceOutcome<string>> | null = null;

  constructor(private readonly deps: FatSecretClientDeps) {}

  private get fetchImpl(): typeof fetch {
    return this.deps.fetchImpl ?? fetch;
  }

  private get now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private url(path: string, params: Record<string, string>): string {
    const base = (this.deps.baseUrl ?? DEFAULT_BASE).replace(/\/$/, '');
    const qs = new URLSearchParams(params).toString();
    return `${base}${path}?${qs}`;
  }

  private async httpJson(
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ): Promise<HttpOutcome> {
    const startedAt = Date.now();
    const method = init.method;
    try {
      const res = await this.fetchImpl(url, {
        method,
        headers: { accept: 'application/json', ...init.headers },
        ...(init.body !== undefined ? { body: init.body } : {}),
        signal: AbortSignal.timeout(this.deps.timeoutMs),
      });
      const text = await res.text();
      let json: unknown = null;
      let reason: string;
      if (isPlatformErrorHtml(text)) {
        // never JSON.parse the error page; name it instead
        const id = platformRequestId(text);
        reason = `FatSecret returned its HTML error page${id ? ` (request ${id})` : ''}`;
      } else {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        reason = res.status >= 400 ? `HTTP ${res.status}` : 'non-JSON response';
      }
      const ok = res.ok && json !== null;
      this.deps.log.record({
        source: 'fatsecret',
        method,
        url,
        status: res.status,
        ok,
        durationMs: Date.now() - startedAt,
        error: ok ? null : reason,
      });
      return ok
        ? { ok: true, status: res.status, json }
        : { ok: false, status: res.status, reason, json };
    } catch (err) {
      const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      this.deps.log.record({
        source: 'fatsecret',
        method,
        url,
        status: null,
        ok: false,
        durationMs: Date.now() - startedAt,
        error: reason,
      });
      return { ok: false, status: null, reason, json: null };
    }
  }

  /**
   * Client-credentials token, cached until shortly before expiry and shared
   * across concurrent callers (one token request per window, not per query).
   */
  private accessToken(): Promise<SourceOutcome<string>> {
    if (this.token !== null && this.token.expiresAt > this.now) {
      return Promise.resolve({ ok: true, value: this.token.value });
    }
    this.tokenInFlight ??= this.requestToken().finally(() => {
      this.tokenInFlight = null;
    });
    return this.tokenInFlight;
  }

  private async requestToken(): Promise<SourceOutcome<string>> {
    const basic = Buffer.from(`${this.deps.clientKey}:${this.deps.clientSecret}`).toString(
      'base64',
    );
    const res = await this.httpJson(this.deps.tokenUrl ?? DEFAULT_TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        scope: TOKEN_SCOPE,
      }).toString(),
    });
    if (!res.ok) {
      const err = apiError(res.json);
      return {
        ok: false,
        reason:
          err === null
            ? `FatSecret token request failed (${res.reason})`
            : `FatSecret token request failed: ${err.message || err.code}`,
      };
    }
    const envelope = apiError(res.json);
    if (envelope !== null) {
      return {
        ok: false,
        reason: `FatSecret token request failed: ${envelope.message || `error ${envelope.code}`}`,
      };
    }
    const parsed = TokenResponseSchema.safeParse(res.json);
    if (!parsed.success) {
      return { ok: false, reason: 'unrecognized FatSecret token response' };
    }
    const expiresIn = toNum(parsed.data.expires_in) ?? 3600;
    this.token = {
      value: parsed.data.access_token,
      expiresAt: this.now + Math.max(0, expiresIn * 1000 - TOKEN_MARGIN_MS),
    };
    return { ok: true, value: parsed.data.access_token };
  }

  /** Drop the cached token — the retry path after a 401 / error 13. */
  private invalidateToken(): void {
    this.token = null;
  }

  private async authorized(url: string, retried = false): Promise<HttpOutcome> {
    const token = await this.accessToken();
    if (!token.ok) {
      return { ok: false, status: null, reason: token.reason, json: null };
    }
    const res = await this.httpJson(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${token.value}` },
    });
    // an expired/invalid token is a 401 or error 13: refresh once, then retry
    if (!res.ok && !retried) {
      const err = apiError(res.json);
      if (res.status === 401 || err?.code === '13') {
        this.invalidateToken();
        return this.authorized(url, true);
      }
    }
    return res;
  }

  /** A fatsecret API-level error envelope (HTTP 200 + `{error:{...}}`). */
  private apiFailure(json: unknown, status: number | null, reason: string): string | null {
    if (apiError(json) === null) return null;
    return errorReason({ ok: false, status, reason, json });
  }

  async search(query: string): Promise<SourceOutcome<ApiFoodDraft[]>> {
    // v3 takes the same search_expression/max_results/format as v1 (live-probed)
    // and adds the `servings` block; v1 remains reachable via
    // FATSECRET_SEARCH_PATH for a Basic key
    const url = this.url(this.deps.searchPath ?? DEFAULT_SEARCH_PATH, {
      search_expression: query,
      max_results: String(MAX_RESULTS),
      format: 'json',
    });
    const res = await this.authorized(url);
    if (!res.ok) return { ok: false, reason: errorReason(res) };
    // fatsecret signals API errors in a 200 body, not only in the status line
    const envelope = this.apiFailure(res.json, res.status, 'api error');
    if (envelope !== null) return { ok: false, reason: envelope };
    const parsed = SearchResponseSchema.safeParse(res.json);
    if (!parsed.success) return { ok: false, reason: 'unrecognized FatSecret search response' };
    const foods = parsed.data.foods?.food ?? parsed.data.foods_search?.results?.food ?? [];
    const drafts = foods.map(foodToDraft).filter((d): d is ApiFoodDraft => d !== null);
    return { ok: true, value: drafts };
  }

  async detail(foodId: string): Promise<SourceOutcome<ApiFoodDraft>> {
    const url = this.url(this.deps.foodPath ?? DEFAULT_FOOD_PATH, {
      food_id: foodId,
      format: 'json',
    });
    const res = await this.authorized(url);
    if (!res.ok) return { ok: false, reason: errorReason(res) };
    const envelope = this.apiFailure(res.json, res.status, 'api error');
    if (envelope !== null) return { ok: false, reason: envelope };
    const parsed = FoodResponseSchema.safeParse(res.json);
    if (!parsed.success) return { ok: false, reason: 'unrecognized FatSecret food response' };
    const draft = parsed.data.food ? foodToDraft(parsed.data.food) : null;
    if (draft === null) return { ok: false, reason: `no FatSecret food for ${foodId}` };
    return { ok: true, value: draft };
  }

  async barcode(barcode: string): Promise<SourceOutcome<ApiFoodDraft | null>> {
    const gtin = toGtin13(barcode);
    if (gtin === null) return { ok: false, reason: `not a barcode: ${barcode}` };
    const url = this.url(this.deps.barcodePath ?? DEFAULT_BARCODE_PATH, {
      barcode: gtin,
      region: this.deps.region ?? 'US',
      format: 'json',
    });
    const res = await this.authorized(url);
    if (!res.ok) {
      // "not found" is an answer; a missing scope (Basic keys) is not
      if (res.status === 404 || /not\s*found|no\s+food/i.test(errorReason(res))) {
        return { ok: true, value: null };
      }
      return { ok: false, reason: errorReason(res) };
    }
    const envelope = this.apiFailure(res.json, res.status, 'api error');
    if (envelope !== null) {
      if (/not\s*found|no\s+food/i.test(envelope)) return { ok: true, value: null };
      return { ok: false, reason: envelope };
    }
    const parsed = FoodResponseSchema.safeParse(res.json);
    if (!parsed.success) return { ok: false, reason: 'unrecognized FatSecret barcode response' };
    const draft = parsed.data.food ? foodToDraft(parsed.data.food) : null;
    return { ok: true, value: draft };
  }
}

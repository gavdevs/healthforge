// Open Food Facts client (spec §2.2): no key, ODbL database queried live at
// search time (their sanctioned use), never bulk-downloaded.
//
// Endpoint chain, live-observed 2026-11-29: the modern search endpoints
// (api/v2/search, api/v3/search) were answering 503 while the legacy
// cgi/search.pl answered 200 — so search tries v2 first (documented API,
// fields support) and falls back to the legacy endpoint on failure/hiccups.
// Barcode goes to api/v3/product first (fast, working) with a v2 fallback.
//
// OFF quirks handled here: `sodium_100g` is in GRAMS (×1000 → mg); energy may
// arrive only as kJ (÷4.184 → kcal); serving_quantity becomes a "serving"
// portion; unit fields (`<key>_unit`) ride along with every micro so day
// totals never lie about units.

import type { Portion } from '@healthforge/shared/schemas';
import {
  type MicroVector,
  type Per100gValues,
  SUGAR_ALCOHOLS_KEY,
} from '@healthforge/shared/utils';
import { z } from 'zod';

import { fetchJson } from './http';
import { normalizeUnit, OFF_EXTRA_MICRO_KEYS, OFF_MICRO_BY_KEY } from './nutrientKeys';
import type { RequestLog } from './requestLog';
import type { ApiFoodDraft, SourceOutcome } from './types';

const KJ_PER_KCAL = 4.184;

const ProductSchema = z.object({
  code: z.string().nullish(),
  product_name: z.string().nullish(),
  generic_name: z.string().nullish(),
  brands: z.string().nullish(),
  serving_size: z.string().nullish(),
  serving_quantity: z.number().nullish(),
  nutriments: z.record(z.string(), z.unknown()).default({}),
});

// v2/v3 search and the legacy cgi endpoint agree on {products: [...]}; v2 adds
// a status field. Barcode v3/v2 share {product} — note v3's status is a
// string ("success"/"product_not_found") where v2's is a number, and v3
// carries `errors`.
const SearchResponseSchema = z.object({
  status: z.unknown().nullish(),
  products: z.array(ProductSchema).default([]),
});

const BarcodeResponseSchema = z.object({
  code: z.string().nullish(),
  // v2: number; v3: string — presence is what matters, not the type
  status: z.union([z.number(), z.string()]).nullish(),
  errors: z.array(z.unknown()).nullish(),
  product: ProductSchema.nullish(),
});

const SEARCH_FIELDS =
  'code,product_name,brands,generic_name,nutriments,serving_size,serving_quantity';

const EXTRA_MICRO_KEY_SET = new Set(OFF_EXTRA_MICRO_KEYS);

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

function firstNonEmpty(...values: Array<string | null | undefined>): string | null {
  for (const v of values) {
    if (v && v.trim().length > 0) return v.trim();
  }
  return null;
}

/** Map an OFF product's nutriments into core values + the micro vector. */
export function mapNutriments(nutriments: Record<string, unknown>): {
  per100g: Per100gValues;
  micros: MicroVector;
  nutrientCount: number;
} {
  const per100g: Per100gValues = {};
  const micros: MicroVector = {};
  let coreCount = 0;

  const set = (key: keyof Per100gValues, raw: unknown): void => {
    const v = num(raw);
    if (v !== null) {
      per100g[key] = v;
      coreCount += 1;
    }
  };

  // energy: prefer kcal; fall back to kJ entries (÷4.184)
  const kcal = num(nutriments['energy-kcal_100g']);
  if (kcal !== null) {
    per100g.kcal = kcal;
    coreCount += 1;
  } else {
    const kj = num(nutriments['energy-kj_100g']) ?? num(nutriments.energy_100g);
    if (kj !== null) {
      per100g.kcal = Math.round((kj / KJ_PER_KCAL) * 10) / 10;
      coreCount += 1;
    }
  }
  set('proteinG', nutriments.proteins_100g);
  set('carbsG', nutriments.carbohydrates_100g);
  set('fatG', nutriments.fat_100g);
  set('fiberG', nutriments.fiber_100g);
  set('sugarG', nutriments.sugars_100g);
  // OFF sodium is grams — the classic trap; convert to mg
  const sodiumG = num(nutriments.sodium_100g);
  if (sodiumG !== null) {
    per100g.sodiumMg = sodiumG * 1000;
    coreCount += 1;
  }

  const polyols = num(nutriments.polyols_100g);
  if (polyols !== null && nutriments.polyols_unit === 'g') {
    micros[SUGAR_ALCOHOLS_KEY] = { name: 'Sugar alcohols', unit: 'g', value: polyols };
  }

  // micros: canonical keys (unit-checked) + the curated extras, units from
  // `<key>_unit`; junk estimate keys (nova, ecoscore, fruits-vegetables-*)
  // are excluded by construction — only the allowlists above are read.
  const consider = new Set<string>([...OFF_MICRO_BY_KEY.keys(), ...EXTRA_MICRO_KEY_SET]);
  for (const key of consider) {
    const value = num(nutriments[`${key}_100g`]);
    if (value === null) continue;
    const unitRaw = nutriments[`${key}_unit`];
    const unit = typeof unitRaw === 'string' && unitRaw.trim().length > 0 ? unitRaw.trim() : null;
    if (unit === null) continue;
    const canonical = OFF_MICRO_BY_KEY.get(key);
    if (canonical && normalizeUnit(unit) === normalizeUnit(canonical.unit)) {
      micros[canonical.key] = { name: canonical.usdaName, unit: canonical.unit, value };
    } else {
      micros[`off:${key}`] = { name: key.replace(/-/g, ' '), unit, value };
    }
  }

  return { per100g, micros, nutrientCount: coreCount + Object.keys(micros).length };
}

export function productToDraft(p: z.infer<typeof ProductSchema>): ApiFoodDraft | null {
  const code = p.code?.trim();
  const name = firstNonEmpty(p.product_name, p.generic_name);
  if (!code || !name) return null;

  const { per100g, micros, nutrientCount } = mapNutriments(p.nutriments);
  const portions: Portion[] = [];
  const servingGrams = num(p.serving_quantity);
  if (servingGrams !== null && servingGrams > 0) {
    const label = p.serving_size?.trim();
    portions.push({
      name: label && label.length > 0 ? `serving, ${label}`.slice(0, 64) : 'serving',
      grams: servingGrams,
    });
  }

  return {
    source: 'off',
    sourceRef: code,
    name: name.slice(0, 200),
    brand: firstNonEmpty(p.brands)?.slice(0, 120) ?? null,
    barcode: code,
    provenance: 'label',
    per100g,
    micros,
    portions,
    nutrientCount,
    // the barcode rides in searchText too so FTS finds it from the query box
    searchText: [p.brands ?? '', p.generic_name ?? '', code].join(' ').trim(),
  };
}

export interface OffClientDeps {
  /** country host, e.g. https://us.openfoodfacts.org */
  baseUrl: string;
  /** last-resort host when the country host is having a 503 wave */
  fallbackBase?: string;
  timeoutMs: number;
  log: RequestLog;
  fetchImpl?: typeof fetch;
}

/**
 * OFF's endpoints flap host-by-host (observed live 2026-11-29: the country
 * host 503-waved while world answered, and an hour earlier the reverse), so
 * search walks a host × endpoint chain, one attempt per rung — the next rung
 * IS the retry. Barcode walks the same shape over the product endpoints.
 */
function searchUrls(query: string, hosts: string[]): string[] {
  const terms = encodeURIComponent(query);
  return hosts.flatMap((base) => [
    `${base}/api/v2/search?search_terms=${terms}&fields=${SEARCH_FIELDS}&page_size=8`,
    `${base}/cgi/search.pl?search_terms=${terms}&json=1&page_size=8`,
  ]);
}

function barcodeUrls(code: string, hosts: string[]): string[] {
  const enc = encodeURIComponent(code);
  return hosts.flatMap((base) => [
    `${base}/api/v3/product/${enc}.json?fields=${SEARCH_FIELDS}`,
    `${base}/api/v2/product/${enc}.json?fields=${SEARCH_FIELDS}`,
  ]);
}

export class OffClient {
  constructor(private readonly deps: OffClientDeps) {}

  private get fetchImpl(): typeof fetch {
    return this.deps.fetchImpl ?? fetch;
  }

  private get hosts(): string[] {
    const world = this.deps.fallbackBase ?? 'https://world.openfoodfacts.org';
    return this.deps.baseUrl === world ? [world] : [this.deps.baseUrl, world];
  }

  async search(query: string): Promise<SourceOutcome<ApiFoodDraft[]>> {
    let lastReason = 'OFF search unavailable';
    for (const url of searchUrls(query, this.hosts)) {
      const res = await fetchJson(url, {
        source: 'off',
        log: this.deps.log,
        timeoutMs: this.deps.timeoutMs,
        fetchImpl: this.fetchImpl,
        maxRetries: 0, // the next rung in the chain is the retry
      });
      if (res.ok) {
        const parsed = SearchResponseSchema.safeParse(res.json);
        if (parsed.success) {
          const drafts = parsed.data.products
            .map(productToDraft)
            .filter((d): d is ApiFoodDraft => d !== null);
          return { ok: true, value: drafts };
        }
        lastReason = 'unrecognized OFF search response';
      } else {
        lastReason = res.reason;
      }
    }
    return { ok: false, reason: `OFF search endpoints all failed (last: ${lastReason})` };
  }

  async barcode(code: string): Promise<SourceOutcome<ApiFoodDraft | null>> {
    let lastReason = 'OFF barcode lookup unavailable';
    for (const url of barcodeUrls(code, this.hosts)) {
      const res = await fetchJson(url, {
        source: 'off',
        log: this.deps.log,
        timeoutMs: this.deps.timeoutMs,
        fetchImpl: this.fetchImpl,
        maxRetries: 0,
      });
      if (!res.ok) {
        lastReason = res.reason;
        continue;
      }
      const parsed = BarcodeResponseSchema.safeParse(res.json);
      if (!parsed.success) {
        lastReason = 'unrecognized OFF product response';
        continue;
      }
      const product = parsed.data.product;
      if (!product) return { ok: true, value: null }; // not found is an answer
      return { ok: true, value: productToDraft(product) }; // thin products yield null honestly
    }
    return { ok: false, reason: `OFF product endpoints all failed (last: ${lastReason})` };
  }
}

// USDA FoodData Central client (spec §2.2). Public-domain data, free key
// (DEMO_KEY works for dev: 30 req/hour, 50/day — noted in .env.example).
//
// Transport: nodeJson (node:http(s) with the DoH-aware lookup) because this
// box's OS resolver cannot resolve api.nal.usda.gov — OS-first, DoH fallback,
// cached per-process (see http.ts/doh.ts).
//
// Data types → provenance: Foundation / SR Legacy / Survey (FNDDS) are
// analytical (lab); Branded / Market Acquisition are label data. Foundation
// foods often carry only the Atwater energy entries (2047/2048 kcal), so
// energy resolves by preference [1008, 2047, 2048].

import type { Portion } from '@healthforge/shared/schemas';
import {
  type MicroVector,
  type Per100gValues,
  SUGAR_ALCOHOLS_KEY,
} from '@healthforge/shared/utils';
import { z } from 'zod';

import type { DoHResolver } from './doh';
import { nodeJson } from './http';
import { normalizeUnit, USDA_MICRO_BY_ID } from './nutrientKeys';
import type { RequestLog } from './requestLog';
import type { ApiFoodDraft, SourceOutcome } from './types';

export const USDA_LAB_DATA_TYPES = new Set(['Foundation', 'SR Legacy', 'Survey (FNDDS)']);

export interface UsdaClientDeps {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  log: RequestLog;
  doh: DoHResolver;
}

// ---- response schemas (tolerant: label data is sparse, unknown keys strip) ----

const SearchNutrientSchema = z.object({
  nutrientId: z.number().int(),
  nutrientName: z.string(),
  unitName: z.string().nullish(),
  value: z.number().nullish(),
});

const SearchFoodSchema = z.object({
  fdcId: z.number().int(),
  description: z.string(),
  dataType: z.string(),
  brandOwner: z.string().nullish(),
  brandName: z.string().nullish(),
  gtinUpc: z.string().nullish(),
  ingredients: z.string().nullish(),
  // string in search responses, {id, description} object in detail responses
  foodCategory: z.unknown().nullish(),
  commonNames: z.string().nullish(),
  additionalDescriptions: z.string().nullish(),
  foodNutrients: z.array(SearchNutrientSchema).default([]),
});

const SearchResponseSchema = z.object({
  foods: z.array(SearchFoodSchema).default([]),
});

const DetailNutrientSchema = z.object({
  nutrient: z.object({
    id: z.number().int(),
    name: z.string(),
    unitName: z.string().nullish(),
  }),
  amount: z.number().nullish(),
});

const DetailPortionSchema = z.object({
  portionDescription: z.string().nullish(),
  modifier: z.string().nullish(),
  gramWeight: z.number().nullish(),
});

const DetailResponseSchema = z.object({
  fdcId: z.number().int(),
  description: z.string(),
  dataType: z.string().nullish(),
  brandOwner: z.string().nullish(),
  gtinUpc: z.string().nullish(),
  servingSize: z.number().nullish(),
  servingSizeUnit: z.string().nullish(),
  householdServingFullText: z.string().nullish(),
  ingredients: z.string().nullish(),
  // string in search responses, {id, description} object in detail responses
  foodCategory: z.unknown().nullish(),
  foodNutrients: z.array(DetailNutrientSchema).default([]),
  foodPortions: z.array(DetailPortionSchema).default([]),
});

/** foodCategory arrives as a string (search) or an object (detail). */
function categoryText(category: unknown): string {
  if (typeof category === 'string') return category;
  if (category !== null && typeof category === 'object') {
    const desc = (category as { description?: unknown }).description;
    if (typeof desc === 'string') return desc;
  }
  return '';
}

// ---- nutrient extraction ----

/** FDC nutrient ids for the core per-100g columns (energy prefers 1008). */
const CORE_IDS = {
  kcal: [1008, 2047, 2048],
  proteinG: [1003],
  carbsG: [1005],
  fatG: [1004],
  fiberG: [1079],
  sugarG: [2000],
  sodiumMg: [1093],
} as const;

const CORE_ID_SET = new Set<number>(Object.values(CORE_IDS).flat());

interface FlatNutrient {
  id: number;
  name: string;
  unit: string | null;
  value: number;
}

/** Fold nutrients into core per-100g values + the micro vector. */
export function foldNutrients(nutrients: readonly FlatNutrient[]): {
  per100g: Per100gValues;
  micros: MicroVector;
  nutrientCount: number;
} {
  const per100g: Per100gValues = {};
  const micros: MicroVector = {};
  let coreCount = 0;

  const takeCore = (field: keyof typeof CORE_IDS, target: keyof Per100gValues): void => {
    if (per100g[target] !== undefined) return;
    for (const id of CORE_IDS[field]) {
      const hit = nutrients.find((n) => n.id === id && Number.isFinite(n.value));
      if (hit) {
        per100g[target] = hit.value;
        coreCount += 1;
        return;
      }
    }
  };

  takeCore('kcal', 'kcal');
  takeCore('proteinG', 'proteinG');
  takeCore('carbsG', 'carbsG');
  takeCore('fatG', 'fatG');
  takeCore('fiberG', 'fiberG');
  takeCore('sugarG', 'sugarG');
  takeCore('sodiumMg', 'sodiumMg');

  for (const n of nutrients) {
    if (CORE_ID_SET.has(n.id)) continue;
    if (!Number.isFinite(n.value)) continue;
    const unit = n.unit ?? '';
    if (
      n.value >= 0 &&
      normalizeUnit(unit) === 'g' &&
      /^(?:total sugar alcohols?|sugar alcohols?(?:, total)?)$/i.test(n.name.trim())
    ) {
      micros[SUGAR_ALCOHOLS_KEY] = { name: 'Sugar alcohols', unit: 'g', value: n.value };
      continue;
    }
    const canonical = USDA_MICRO_BY_ID.get(n.id);
    if (canonical && normalizeUnit(unit) === normalizeUnit(canonical.unit)) {
      micros[canonical.key] = { name: canonical.usdaName, unit: canonical.unit, value: n.value };
    } else {
      micros[`usda:${n.id}`] = { name: n.name, unit: unit || 'g', value: n.value };
    }
  }

  return { per100g, micros, nutrientCount: coreCount + Object.keys(micros).length };
}

function provenanceForDataType(dataType: string): 'lab' | 'label' {
  return USDA_LAB_DATA_TYPES.has(dataType) ? 'lab' : 'label';
}

function portionsFromDetail(detail: z.infer<typeof DetailResponseSchema>): Portion[] {
  const out: Portion[] = [];
  for (const p of detail.foodPortions) {
    const grams = p.gramWeight;
    if (grams === null || grams === undefined || !Number.isFinite(grams) || grams <= 0) continue;
    const name = p.portionDescription ?? p.modifier ?? `${grams} g`;
    if (name.trim().length === 0) continue;
    out.push({ name: name.trim().slice(0, 64), grams });
  }
  const serving = detail.servingSize;
  if (serving !== null && serving !== undefined && Number.isFinite(serving) && serving > 0) {
    const household = detail.householdServingFullText?.trim();
    out.push({
      name: household && household.length > 0 ? household.slice(0, 64) : 'serving',
      grams: serving,
    });
  }
  return out.slice(0, 20);
}

// ---- client ----

export type { SourceOutcome } from './types';

export class UsdaClient {
  readonly enabled = true;

  constructor(private readonly deps: UsdaClientDeps) {}

  private url(path: string): string {
    return `${this.deps.baseUrl}${path}`;
  }

  async search(query: string): Promise<SourceOutcome<ApiFoodDraft[]>> {
    const url = this.url(`/fdc/v1/foods/search?api_key=${encodeURIComponent(this.deps.apiKey)}`);
    const res = await nodeJson(url, {
      source: 'usda',
      log: this.deps.log,
      doh: this.deps.doh,
      method: 'POST',
      body: {
        query,
        pageSize: 8,
        dataType: ['Foundation', 'SR Legacy', 'Survey (FNDDS)', 'Branded'],
      },
      timeoutMs: this.deps.timeoutMs,
    });
    if (!res.ok) return { ok: false, reason: res.reason, status: res.status, code: res.code };
    const parsed = SearchResponseSchema.safeParse(res.json);
    if (!parsed.success) return { ok: false, reason: 'unrecognized USDA search response' };

    const drafts: ApiFoodDraft[] = parsed.data.foods.map((f) => {
      const nutrients: FlatNutrient[] = f.foodNutrients
        .filter((n) => n.value !== null && n.value !== undefined)
        .map((n) => ({
          id: n.nutrientId,
          name: n.nutrientName,
          unit: n.unitName ?? null,
          value: n.value as number,
        }));
      const { per100g, micros, nutrientCount } = foldNutrients(nutrients);
      const searchText = [
        f.brandOwner ?? '',
        f.brandName ?? '',
        f.gtinUpc ?? '',
        categoryText(f.foodCategory),
        f.commonNames ?? '',
        f.additionalDescriptions ?? '',
      ]
        .join(' ')
        .trim();
      return {
        source: 'usda' as const,
        sourceRef: String(f.fdcId),
        name: f.description,
        brand: f.brandOwner ?? f.brandName ?? null,
        barcode: f.gtinUpc ?? null,
        provenance: provenanceForDataType(f.dataType),
        per100g,
        micros,
        portions: [],
        nutrientCount,
        searchText,
      };
    });
    // lab tier above label tier (spec §2.1), API relevance order within tier
    drafts.sort((a, b) => (a.provenance === b.provenance ? 0 : a.provenance === 'lab' ? -1 : 1));
    return { ok: true, value: drafts };
  }

  async detail(fdcId: string): Promise<SourceOutcome<ApiFoodDraft>> {
    const url = this.url(
      `/fdc/v1/food/${encodeURIComponent(fdcId)}?api_key=${encodeURIComponent(this.deps.apiKey)}`,
    );
    const res = await nodeJson(url, {
      source: 'usda',
      log: this.deps.log,
      doh: this.deps.doh,
      timeoutMs: this.deps.timeoutMs,
    });
    if (!res.ok) return { ok: false, reason: res.reason, status: res.status, code: res.code };
    const parsed = DetailResponseSchema.safeParse(res.json);
    if (!parsed.success) return { ok: false, reason: 'unrecognized USDA detail response' };
    const d = parsed.data;

    const nutrients: FlatNutrient[] = d.foodNutrients
      .filter((n) => n.amount !== null && n.amount !== undefined)
      .map((n) => ({
        id: n.nutrient.id,
        name: n.nutrient.name,
        unit: n.nutrient.unitName ?? null,
        value: n.amount as number,
      }));
    const { per100g, micros, nutrientCount } = foldNutrients(nutrients);
    const searchText = [
      d.brandOwner ?? '',
      d.gtinUpc ?? '',
      categoryText(d.foodCategory),
      d.ingredients ?? '',
    ]
      .join(' ')
      .trim();

    return {
      ok: true,
      value: {
        source: 'usda',
        sourceRef: String(d.fdcId),
        name: d.description,
        brand: d.brandOwner ?? null,
        barcode: d.gtinUpc ?? null,
        provenance: provenanceForDataType(d.dataType ?? ''),
        per100g,
        micros,
        portions: portionsFromDetail(d),
        nutrientCount,
        searchText,
      },
    };
  }
}

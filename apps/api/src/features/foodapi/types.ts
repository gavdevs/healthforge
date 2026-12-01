import type { Portion } from '@healthforge/shared/schemas';
import type { MicroVector, Per100gValues } from '@healthforge/shared/utils';

import type { ExternalCall } from './requestLog';

/**
 * A food as an API presents it, ready to be written to `foods` on selection.
 * Search-level drafts carry whatever the search response offered (USDA
 * search nutrients are a subset); `detail*` drafts carry the full vector.
 */
export interface ApiFoodDraft {
  source: 'usda' | 'off' | 'fatsecret';
  sourceRef: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  provenance: 'lab' | 'label';
  per100g: Per100gValues;
  micros: MicroVector;
  portions: Portion[];
  nutrientCount: number;
  searchText: string;
}

/**
 * A failure, with enough structure to tell a rate limit from a network error.
 * `status` is the HTTP status when the upstream answered; `code` is the
 * upstream's own error code when its body carried one (USDA's
 * `{"error":{"code":"OVER_RATE_LIMIT"}}`).
 */
export interface SourceFailure {
  reason: string;
  status?: number | null;
  code?: string | null;
}

export type SourceOutcome<T> = { ok: true; value: T } | ({ ok: false } & SourceFailure);

export interface FoodApi {
  /** false when USDA_API_KEY is unset — the source is disabled, not broken */
  usdaEnabled: boolean;
  searchUsda(query: string): Promise<SourceOutcome<ApiFoodDraft[]>>;
  /** authoritative full-nutrient fetch — the cache-on-selection source */
  detailUsda(fdcId: string): Promise<SourceOutcome<ApiFoodDraft>>;
  searchOff(query: string): Promise<SourceOutcome<ApiFoodDraft[]>>;
  /** null = product not found (a valid outcome for a barcode) */
  barcodeOff(barcode: string): Promise<SourceOutcome<ApiFoodDraft | null>>;
  /** false when FATSECRET_CLIENT_ID/SECRET are unset — disabled, not broken */
  fatsecretEnabled: boolean;
  searchFatsecret(query: string): Promise<SourceOutcome<ApiFoodDraft[]>>;
  detailFatsecret(foodId: string): Promise<SourceOutcome<ApiFoodDraft>>;
  /** Premier-scoped upstream: a Basic key answers "missing scope" honestly */
  barcodeFatsecret(barcode: string): Promise<SourceOutcome<ApiFoodDraft | null>>;
  externalCalls(): ExternalCall[];
}

export interface FoodApiOptions {
  env?: NodeJS.ProcessEnv;
  log?: import('./requestLog').RequestLog;
  doh?: import('./doh').DoHResolver;
  fetchImpl?: typeof fetch;
}

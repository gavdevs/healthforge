// The FoodApi the tRPC context carries. Tests build one with env pointing at
// local mock servers (or leave sources disabled); production reads the real
// env (USDA_API_KEY optional — without it live generic search is OFF-only,
// spec NFR-8).

import { createDohResolver, type DoHOptions, type DoHResolver } from './doh';
import { OffClient, type OffClientDeps } from './off';
import { type ExternalCall, RequestLog } from './requestLog';
import type { ApiFoodDraft, FoodApi, FoodApiOptions, SourceOutcome } from './types';
import { UsdaClient } from './usda';

export type { ExternalCall } from './requestLog';
export { RequestLog } from './requestLog';
export type { ApiFoodDraft, FoodApi, SourceOutcome } from './types';

const DEFAULT_USDA_BASE = 'https://api.nal.usda.gov';

function offBaseFor(country: string): string {
  const sub = country.trim().toLowerCase() || 'world';
  return `https://${sub}.openfoodfacts.org`;
}

export function createFoodApi(opts: FoodApiOptions = {}): FoodApi {
  const env = opts.env ?? process.env;
  const log = opts.log ?? new RequestLog();
  const dohOpts: DoHOptions = {};
  if (opts.fetchImpl) dohOpts.fetchImpl = opts.fetchImpl;
  const doh: DoHResolver = opts.doh ?? createDohResolver(dohOpts);
  const timeoutMs = (key: string): number => {
    const raw = Number(env[key]);
    return Number.isFinite(raw) && raw > 0 ? raw : 3000;
  };

  const usdaKey = env.USDA_API_KEY?.trim() ?? '';
  const usdaBase = (env.USDA_API_BASE?.trim() ?? DEFAULT_USDA_BASE).replace(/\/$/, '');
  const usda =
    usdaKey.length > 0
      ? new UsdaClient({
          apiKey: usdaKey,
          baseUrl: usdaBase,
          timeoutMs: timeoutMs('USDA_TIMEOUT_MS'),
          log,
          doh,
        })
      : null;

  const offDeps: OffClientDeps = {
    baseUrl: (env.OFF_BASE?.trim() ?? offBaseFor(env.OFF_COUNTRY ?? 'us')).replace(/\/$/, ''),
    timeoutMs: timeoutMs('OFF_TIMEOUT_MS'),
    log,
  };
  if (env.OFF_FALLBACK_BASE?.trim())
    offDeps.fallbackBase = env.OFF_FALLBACK_BASE.trim().replace(/\/$/, '');
  if (opts.fetchImpl) offDeps.fetchImpl = opts.fetchImpl;
  const off = new OffClient(offDeps);

  const disabled = (reason: string): SourceOutcome<never> => ({ ok: false, reason });

  return {
    usdaEnabled: usda !== null,

    async searchUsda(query: string): Promise<SourceOutcome<ApiFoodDraft[]>> {
      if (!usda)
        return disabled('USDA is disabled — set USDA_API_KEY to enable live generic-food search');
      return usda.search(query);
    },

    async detailUsda(fdcId: string): Promise<SourceOutcome<ApiFoodDraft>> {
      if (!usda) return disabled('USDA is disabled — set USDA_API_KEY to enable it');
      return usda.detail(fdcId);
    },

    searchOff: (query: string) => off.search(query),
    barcodeOff: (code: string) => off.barcode(code),

    externalCalls: (): ExternalCall[] => log.recent(),
  };
}

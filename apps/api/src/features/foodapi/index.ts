// The FoodApi the tRPC context carries. Tests build one with env pointing at
// local mock servers (or leave sources disabled); production reads the real
// env (USDA_API_KEY optional — without it live generic search is OFF-only,
// spec NFR-8; FatSecret optional — without FATSECRET_CLIENT_ID/SECRET the
// source is absent entirely and the live surface is byte-identical to P7).

import { createDohResolver, type DoHOptions, type DoHResolver } from './doh';
import { FatSecretClient, type FatSecretClientDeps } from './fatsecret';
import { OffClient, type OffClientDeps } from './off';
import { type ExternalCall, RequestLog } from './requestLog';
import type { ApiFoodDraft, FoodApi, FoodApiOptions, SourceOutcome } from './types';
import { UsdaClient } from './usda';

export type { ExternalCall } from './requestLog';
export { RequestLog } from './requestLog';
export type { ApiFoodDraft, FoodApi, SourceOutcome } from './types';

const DEFAULT_USDA_BASE = 'https://api.nal.usda.gov';
const DEFAULT_FATSECRET_BASE = 'https://platform.fatsecret.com';
const DEFAULT_FATSECRET_TOKEN_URL = 'https://oauth.fatsecret.com/connect/token';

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

  // FatSecret is a keyed source like USDA: both halves of the credential must
  // be present, and its absence removes the source instead of degrading it —
  // an unset instance's live surface stays exactly what P7 shipped.
  const fatsecretKey = (env.FATSECRET_CLIENT_ID ?? env.FATSECRET_CLIENT_KEY ?? '').trim();
  const fatsecretSecret = env.FATSECRET_CLIENT_SECRET?.trim() ?? '';
  const fatsecretDeps: FatSecretClientDeps = {
    clientKey: fatsecretKey,
    clientSecret: fatsecretSecret,
    baseUrl: (env.FATSECRET_BASE?.trim() ?? DEFAULT_FATSECRET_BASE).replace(/\/$/, ''),
    tokenUrl: env.FATSECRET_OAUTH_URL?.trim() ?? DEFAULT_FATSECRET_TOKEN_URL,
    timeoutMs: timeoutMs('FATSECRET_TIMEOUT_MS'),
    log,
  };
  if (env.FATSECRET_SEARCH_PATH?.trim())
    fatsecretDeps.searchPath = env.FATSECRET_SEARCH_PATH.trim();
  if (env.FATSECRET_REGION?.trim()) fatsecretDeps.region = env.FATSECRET_REGION.trim();
  if (opts.fetchImpl) fatsecretDeps.fetchImpl = opts.fetchImpl;
  const fatsecret =
    fatsecretKey.length > 0 && fatsecretSecret.length > 0
      ? new FatSecretClient(fatsecretDeps)
      : null;

  const disabled = (reason: string): SourceOutcome<never> => ({ ok: false, reason });
  const fatsecretOff = (): SourceOutcome<never> =>
    disabled(
      'FatSecret is disabled — set FATSECRET_CLIENT_ID (or FATSECRET_CLIENT_KEY) and FATSECRET_CLIENT_SECRET to enable it',
    );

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

    fatsecretEnabled: fatsecret !== null,

    async searchFatsecret(query: string): Promise<SourceOutcome<ApiFoodDraft[]>> {
      if (!fatsecret) return fatsecretOff();
      return fatsecret.search(query);
    },

    async detailFatsecret(foodId: string): Promise<SourceOutcome<ApiFoodDraft>> {
      if (!fatsecret) return fatsecretOff();
      return fatsecret.detail(foodId);
    },

    async barcodeFatsecret(barcode: string): Promise<SourceOutcome<ApiFoodDraft | null>> {
      if (!fatsecret) return fatsecretOff();
      return fatsecret.barcode(barcode);
    },

    externalCalls: (): ExternalCall[] => log.recent(),
  };
}

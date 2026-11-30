import { lookup } from 'node:dns';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { createFoodApi } from './index';
import { RequestLog } from './requestLog';

// Live-API tests are opt-in (RUN_LIVE_API_TESTS=1) — CI and normal `pnpm test`
// never touch the network. The USDA suite additionally skips gracefully when
// the API host is unresolvable and no USDA_API_BASE override is set (the
// board-comment requirement: a broken resolver must not fail the suite).

const LIVE = process.env.RUN_LIVE_API_TESTS === '1';

const dnsLookup = promisify(lookup) as (
  host: string,
) => Promise<{ address: string; family: number }>;

async function usdaHostResolvable(): Promise<boolean> {
  if (process.env.USDA_API_BASE) return true; // pinned override — just try it
  try {
    await dnsLookup('api.nal.usda.gov');
    return true;
  } catch {
    return false; // the known unresolvable-host case → skip, don't fail
  }
}

describe('live USDA FDC (opt-in, skip-if-unresolvable)', () => {
  it('searches and selects with the DoH fallback path when the OS resolver cannot see the host', async (ctx) => {
    if (!LIVE) return ctx.skip('RUN_LIVE_API_TESTS is not set');
    if (!(await usdaHostResolvable())) {
      return ctx.skip('api.nal.usda.gov is unresolvable and USDA_API_BASE is unset');
    }
    const api = createFoodApi({
      env: { USDA_API_KEY: process.env.USDA_API_KEY ?? 'DEMO_KEY' },
      log: new RequestLog(),
    });
    expect(api.usdaEnabled).toBe(true);

    const search = await api.searchUsda('cottage cheese');
    expect(search.ok).toBe(true);
    if (search.ok) {
      expect(search.value.length).toBeGreaterThan(0);
      expect(search.value[0]!.provenance).toBe('lab');
    }

    // select the top hit — the authoritative detail fetch (full vector)
    if (search.ok && search.value[0]) {
      const detail = await api.detailUsda(search.value[0].sourceRef);
      expect(detail.ok).toBe(true);
      if (detail.ok) {
        expect(detail.value.nutrientCount).toBeGreaterThan(20);
      }
    }
  }, 20_000);
});

describe('live Open Food Facts (opt-in)', () => {
  it('resolves a real barcode over the v3 endpoint', async (ctx) => {
    if (!LIVE) return ctx.skip('RUN_LIVE_API_TESTS is not set');
    const api = createFoodApi({ log: new RequestLog() });
    const res = await api.barcodeOff('3017620422003'); // Nutella
    expect(res.ok).toBe(true);
    if (res.ok && res.value) {
      expect(res.value.per100g.kcal).toBeGreaterThan(400);
      expect(res.value.per100g.sodiumMg).toBeGreaterThan(0);
    }
  }, 20_000);
});

import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createFoodApi } from './index';
import type { ExternalCall } from './requestLog';
import { RequestLog } from './requestLog';
import { HTML_503, jsonResponse, type MockServer, startMockServer } from './testHelpers';
import { foldNutrients, UsdaClient } from './usda';

const FIXTURES = new URL('./fixtures', import.meta.url).pathname;

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(`${FIXTURES}/${name}`, 'utf8')) as unknown;
}

describe('USDA client (mock server, real sockets)', () => {
  let server: MockServer;
  let log: RequestLog;
  let client: UsdaClient;

  beforeAll(async () => {
    server = await startMockServer((req) => {
      if (req.url.startsWith('/fdc/v1/foods/search')) {
        const body = JSON.parse(req.body ?? '{}') as { query?: string };
        if (body.query === 'retry-me') {
          // first attempt 503, retry succeeds — proves the backoff retry
          const attempts = server.requests.filter(
            (r) => r.url.startsWith('/fdc/v1/foods/search') && r.body?.includes('retry-me'),
          ).length;
          return attempts <= 1
            ? HTML_503
            : jsonResponse(200, fixture('usda-search-foundation.json'));
        }
        if (body.query === 'branded') return jsonResponse(200, fixture('usda-search-branded.json'));
        return jsonResponse(200, fixture('usda-search-foundation.json'));
      }
      if (req.url.startsWith('/fdc/v1/food/2759004')) {
        return jsonResponse(200, fixture('usda-detail-foundation.json'));
      }
      if (req.url.startsWith('/fdc/v1/food/2705747')) {
        return jsonResponse(200, fixture('usda-detail-fndds.json'));
      }
      if (req.url.startsWith('/fdc/v1/food/2026852')) {
        return jsonResponse(200, fixture('usda-detail-branded.json'));
      }
      if (req.url.startsWith('/fdc/v1/food/')) {
        return jsonResponse(200, fixture('usda-detail-foundation.json'));
      }
      return { status: 404, body: '{}' };
    });
    log = new RequestLog();
    client = new UsdaClient({
      apiKey: 'TEST_KEY',
      baseUrl: server.url,
      timeoutMs: 1000,
      log,
      doh: { resolve: async () => null, cachedFor: () => undefined },
    });
  });

  afterAll(async () => {
    await server.close();
  });

  it('maps search results with lab provenance and sorts lab above label', async () => {
    const res = await client.search('chicken breast');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const first = res.value[0]!;
    expect(first.source).toBe('usda');
    expect(first.sourceRef).toBe('2759004');
    expect(first.provenance).toBe('lab');
    expect(first.name).toContain('chicken breast');
    // search-level nutrients fold into core values where present
    expect(first.nutrientCount).toBeGreaterThan(0);
  });

  it('maps branded (label-tier) search results with barcode and kcal', async () => {
    const res = await client.search('branded');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const nutella = res.value.find((d) => d.sourceRef === '2026852')!;
    expect(nutella.provenance).toBe('label');
    expect(nutella.barcode).toBe('009800800124');
    expect(nutella.per100g.kcal).toBeCloseTo(519, 6);
    expect(nutella.per100g.sodiumMg).toBeCloseTo(250, 6);
  });

  it('fetches the full detail vector: Foundation energy via Atwater 2047', async () => {
    const res = await client.detail('2759004');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.provenance).toBe('lab');
    expect(res.value.per100g.kcal).toBeCloseTo(100.296, 3);
    expect(res.value.per100g.proteinG).toBeCloseTo(16.4375, 3);
    expect(res.value.nutrientCount).toBeGreaterThan(50);
    // the full vector rides along as micros with canonical keys
    // (this lunchmeat has no calcium, but it does carry B vitamins)
    expect(res.value.micros['vitamin-b6']?.value).toBeCloseTo(0.2388, 4);
    expect(res.value.micros['vitamin-b12']?.unit).toBe('µg');
  });

  it('maps FNDDS foodPortions to named portions', async () => {
    const res = await client.detail('2705747');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const cup = res.value.portions.find((p) => p.name === '1 cup');
    expect(cup?.grams).toBeCloseTo(226, 6);
  });

  it('maps branded servingSize to a serving portion', async () => {
    const res = await client.detail('2026852');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.portions.some((p) => p.grams === 52)).toBe(true);
    expect(res.value.provenance).toBe('label');
  });

  it('retries once on 503 and records both attempts in the request log', async () => {
    const retryLog = new RequestLog();
    const retryClient = new UsdaClient({
      apiKey: 'TEST_KEY',
      baseUrl: server.url,
      timeoutMs: 1000,
      log: retryLog,
      doh: { resolve: async () => null, cachedFor: () => undefined },
    });
    const res = await retryClient.search('retry-me');
    expect(res.ok).toBe(true);
    const searchCalls: ExternalCall[] = retryLog
      .recent()
      .filter((c) => c.url.includes('foods/search'));
    expect(searchCalls.length).toBe(2);
    expect(searchCalls.every((c) => c.source === 'usda')).toBe(true);
  });

  it('fails honestly on a JSON error body (FDC 429s are valid JSON, not an empty success)', async () => {
    const quota = await startMockServer(() => ({
      status: 429,
      body: JSON.stringify({ error: { code: 'OVER_RATE_LIMIT', message: 'Rate limit exceeded' } }),
    }));
    try {
      const quotaLog = new RequestLog();
      const quotaClient = new UsdaClient({
        apiKey: 'TEST_KEY',
        baseUrl: quota.url,
        timeoutMs: 1000,
        log: quotaLog,
        doh: { resolve: async () => null, cachedFor: () => undefined },
      });
      const res = await quotaClient.search('chicken breast');
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.reason).toMatch(/HTTP 429/);
      // 429 is not retryable — one attempt, no quota burn
      expect(quotaLog.recent().length).toBe(1);
    } finally {
      await quota.close();
    }
  });

  it('fails honestly on timeout without retrying', async () => {
    // spun-up server that never answers this route
    const dead = await startMockServer(() => ({ status: 200, body: '{}', respond: false }));
    try {
      const deadClient = new UsdaClient({
        apiKey: 'TEST_KEY',
        baseUrl: dead.url,
        timeoutMs: 200,
        log,
        doh: { resolve: async () => null, cachedFor: () => undefined },
      });
      const res = await deadClient.search('chicken breast');
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.reason).toMatch(/timeout/i);
    } finally {
      await dead.close();
    }
  }, 10_000);
});

describe('foldNutrients', () => {
  it('canonicalizes common micros and namespaces the rest by USDA id', () => {
    const { per100g, micros } = foldNutrients([
      { id: 1008, name: 'Energy', unit: 'kcal', value: 165 },
      { id: 1003, name: 'Protein', unit: 'G', value: 31 },
      { id: 1087, name: 'Calcium, Ca', unit: 'MG', value: 15 }, // unit case mismatch is fine
      { id: 1090, name: 'Magnesium, Mg', unit: 'mg', value: 29 },
      { id: 9999, name: 'Something exotic', unit: 'µg', value: 1.2 },
    ]);
    expect(per100g.kcal).toBe(165);
    expect(per100g.proteinG).toBe(31);
    expect(micros.calcium).toEqual({ name: 'Calcium, Ca', unit: 'mg', value: 15 });
    expect(micros.magnesium).toEqual({ name: 'Magnesium, Mg', unit: 'mg', value: 29 });
    expect(micros['usda:9999']).toEqual({ name: 'Something exotic', unit: 'µg', value: 1.2 });
  });

  it('demotes canonical pairs to source-ns keys when the unit disagrees', () => {
    const { micros } = foldNutrients([{ id: 1087, name: 'Calcium, Ca', unit: 'g', value: 0.5 }]);
    expect(micros.calcium).toBeUndefined();
    expect(micros['usda:1087']?.value).toBe(0.5);
  });

  it('prefers energy 1008 over the Atwater entries', () => {
    const { per100g } = foldNutrients([
      { id: 2047, name: 'Energy (Atwater General Factors)', unit: 'kcal', value: 200 },
      { id: 1008, name: 'Energy', unit: 'kcal', value: 195 },
    ]);
    expect(per100g.kcal).toBe(195);
  });
});

describe('createFoodApi gating', () => {
  it('disables USDA when the key is unset (NFR-8: OFF-only still works)', async () => {
    const api = createFoodApi({
      env: { USDA_API_KEY: '', OFF_BASE: 'http://127.0.0.1:9' },
      log: new RequestLog(),
      doh: { resolve: async () => null, cachedFor: () => undefined },
    });
    expect(api.usdaEnabled).toBe(false);
    const search = await api.searchUsda('chicken breast');
    expect(search.ok).toBe(false);
    if (search.ok) return;
    expect(search.reason).toMatch(/USDA_API_KEY/);
    const detail = await api.detailUsda('123');
    expect(detail.ok).toBe(false);
  });
});

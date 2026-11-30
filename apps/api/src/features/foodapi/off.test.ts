import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mapNutriments, OffClient } from './off';
import { RequestLog } from './requestLog';
import { HTML_503, jsonResponse, type MockServer, startMockServer } from './testHelpers';

const FIXTURES = new URL('./fixtures', import.meta.url).pathname;

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(`${FIXTURES}/${name}`, 'utf8')) as unknown;
}

describe('OFF client (mock server, real sockets)', () => {
  let server: MockServer;
  let log: RequestLog;
  let client: OffClient;

  beforeAll(async () => {
    server = await startMockServer((req) => {
      // v2 search: 503 (the live behavior observed 2026-11-29) unless explicitly
      // asked to succeed; legacy cgi search carries the load
      if (req.url.startsWith('/api/v2/search')) {
        const ok = req.url.includes('search_terms=healthy');
        return ok ? jsonResponse(200, fixture('off-search-v2.json')) : HTML_503;
      }
      if (req.url.startsWith('/cgi/search.pl')) {
        return jsonResponse(200, fixture('off-search-legacy.json'));
      }
      if (req.url.startsWith('/api/v3/product/')) {
        if (req.url.includes('9999999999999')) {
          // not found is an answer, not an error
          return jsonResponse(200, {
            code: '9999999999999',
            errors: [{ code: 'product_not_found' }],
          });
        }
        if (req.url.includes('7777777777777')) return HTML_503;
        return jsonResponse(200, fixture('off-product-v3.json'));
      }
      if (req.url.startsWith('/api/v2/product/')) {
        return jsonResponse(200, fixture('off-product-v3.json'));
      }
      return { status: 404, body: '{}' };
    });
    log = new RequestLog();
    client = new OffClient({ baseUrl: server.url, timeoutMs: 1000, log });
  });

  afterAll(async () => {
    await server.close();
  });

  it('falls back from a 503ing v2 search to the legacy endpoint and maps products', async () => {
    const res = await client.search('chicken breast');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.length).toBeGreaterThan(0);
    const hits = server.requests.map((r) => r.url.split('?')[0]);
    expect(hits).toContain('/api/v2/search');
    expect(hits).toContain('/cgi/search.pl');
    const first = res.value[0]!;
    expect(first.source).toBe('off');
    expect(first.provenance).toBe('label');
    expect(first.barcode).toBe(first.sourceRef);
    expect(first.per100g.proteinG).toBeGreaterThan(0);
  });

  it('parses a healthy v2 search response directly', async () => {
    const res = await client.search('healthy');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.length).toBeGreaterThan(0);
  });

  it('barcode lookup maps Nutella: kcal 539, sodium 0.0428 g → 42.8 mg', async () => {
    const res = await client.barcode('3017620422003');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).not.toBeNull();
    const draft = res.value!;
    expect(draft.name).toBe('Nutella');
    expect(draft.brand).toContain('Ferrero');
    expect(draft.per100g.kcal).toBeCloseTo(539, 6);
    expect(draft.per100g.carbsG).toBeCloseTo(57.5, 6);
    expect(draft.per100g.sodiumMg).toBeCloseTo(42.8, 6);
    // saturated-fat matches the canonical unit → shared key
    expect(draft.micros['saturated-fat']?.value).toBeCloseTo(10.6, 4);
    // salt is not canonical → namespaced key with its own unit
    expect(draft.micros['off:salt']?.value).toBeCloseTo(0.107, 6);
    expect(draft.micros['off:salt']?.unit).toBe('g');
  });

  it('walks the host chain: country 503s fall through to the world host', async () => {
    // the country host 503s every search rung; the world host answers
    const country = await startMockServer(() => HTML_503);
    const world = await startMockServer((req) => {
      if (req.url.startsWith('/api/v2/search'))
        return jsonResponse(200, fixture('off-search-v2.json'));
      return HTML_503;
    });
    try {
      const chained = new OffClient({
        baseUrl: country.url,
        fallbackBase: world.url,
        timeoutMs: 1000,
        log,
      });
      const res = await chained.search('chicken breast');
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value.length).toBeGreaterThan(0);
      // two rungs burned on the country host before world answered
      expect(country.requests.length).toBe(2);
      const worldPaths = world.requests.map((r) => r.url.split('?')[0]);
      expect(worldPaths).toContain('/api/v2/search');
    } finally {
      await country.close();
      await world.close();
    }
  });

  it('reports honestly when every rung in the chain fails', async () => {
    const deadA = await startMockServer(() => HTML_503);
    const deadB = await startMockServer(() => HTML_503);
    try {
      const deadClient = new OffClient({
        baseUrl: deadA.url,
        fallbackBase: deadB.url,
        timeoutMs: 300,
        log,
      });
      const res = await deadClient.search('chicken breast');
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.reason).toMatch(/all failed/i);
      // one attempt per rung: v2 + legacy on each of the two hosts
      expect(deadA.requests.length + deadB.requests.length).toBe(4);
    } finally {
      await deadA.close();
      await deadB.close();
    }
  });

  it('barcode not found is a valid null, not an error', async () => {
    const res = await client.barcode('9999999999999');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toBeNull();
  });

  it('barcode falls back from v3 to v2 when v3 503s', async () => {
    const res = await client.barcode('7777777777777');
    expect(res.ok).toBe(true);
    const paths = server.requests.map((r) => r.url.split('?')[0]);
    expect(paths).toContain('/api/v3/product/7777777777777.json');
    expect(paths).toContain('/api/v2/product/7777777777777.json');
  });
});

describe('mapNutriments edge cases', () => {
  it('derives kcal from kJ when kcal is missing', () => {
    // 2252 kJ / 4.184 = 538.24 → one decimal
    const { per100g } = mapNutriments({ 'energy-kj_100g': 2252, 'energy-kj_unit': 'kJ' });
    expect(per100g.kcal).toBeCloseTo(538.2, 1);
  });

  it('treats missing/invalid label fields as absent, not zero', () => {
    const { per100g, nutrientCount } = mapNutriments({
      proteins_100g: 5,
      carbohydrates_100g: 'not a number',
    });
    expect(per100g.proteinG).toBe(5);
    expect(per100g.carbsG).toBeUndefined();
    expect(per100g.kcal).toBeUndefined();
    expect(nutrientCount).toBe(1);
  });

  it('skips micros without a unit field rather than guessing one', () => {
    const { micros } = mapNutriments({ calcium_100g: 80 }); // no calcium_unit
    expect(micros.calcium).toBeUndefined();
    expect(micros['off:calcium']).toBeUndefined();
  });
});

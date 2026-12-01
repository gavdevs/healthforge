// P11 food-search resilience: a rate-limited source must degrade into the
// local cache, not vanish. Fixtures + local mock sockets only — CI never calls
// the live USDA API.
//
//   AC1  a previously cached USDA food selects successfully while USDA 429s
//   AC2  that cached row still appears in searchLive (marked cached) and is
//        selectable
//   AC3  an uncached USDA select while 429ing fails with the rate-limit message
//        naming the key tier — not a generic 502
//   AC6  429 is not retried in a loop (exactly one upstream attempt per call)
//   AC4d cross-source suggestion: an exact name+brand cached food from another
//        source is offered, never substituted

import { readFileSync } from 'node:fs';

import { TRPCError } from '@trpc/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from './db/client';
import { createFoodApi, type FoodApi } from './features/foodapi';
import { describeUnavailable, isRateLimit } from './features/foodapi/availability';
import { jsonResponse, type MockServer, startMockServer } from './features/foodapi/testHelpers';
import { cachedAlternatives, searchLive, selectFood } from './features/foods/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const FIXTURES = new URL('./features/foodapi/fixtures', import.meta.url).pathname;

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(`${FIXTURES}/${name}`, 'utf8')) as unknown;
}

const FATSECRET_TOKEN = {
  access_token: 'stub-token',
  token_type: 'Bearer',
  expires_in: 86400,
};

const RATE_LIMIT_BODY = JSON.stringify({
  error: { code: 'OVER_RATE_LIMIT', message: 'Rate limit exceeded' },
});

interface Harness {
  db: Db;
  usda: MockServer;
  fatsecret: MockServer;
  foodApi: FoodApi;
  /** flip USDA between healthy and rate-limited without restarting the server */
  setUsda(mode: 'ok' | '429'): void;
  close(): Promise<void>;
}

async function harness(): Promise<Harness> {
  let usdaMode: 'ok' | '429' = 'ok';
  const usda = await startMockServer((req) => {
    if (usdaMode === '429') return { status: 429, body: RATE_LIMIT_BODY };
    if (req.url.startsWith('/fdc/v1/foods/search')) {
      return jsonResponse(200, fixture('usda-search-foundation.json'));
    }
    if (req.url.startsWith('/fdc/v1/food/2759004')) {
      return jsonResponse(200, fixture('usda-detail-foundation.json'));
    }
    return { status: 404, body: '{}' };
  });
  const fatsecret = await startMockServer((req) => {
    if (req.url.startsWith('/connect/token')) return jsonResponse(200, FATSECRET_TOKEN);
    if (req.url.startsWith('/rest/foods/search/v1')) {
      return jsonResponse(200, fixture('fatsecret-search.json'));
    }
    if (req.url.startsWith('/rest/food/v3'))
      return jsonResponse(200, fixture('fatsecret-food.json'));
    return { status: 404, body: '{}' };
  });

  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);

  const foodApi = createFoodApi({
    env: {
      USDA_API_KEY: 'TEST_KEY',
      USDA_API_BASE: usda.url,
      OFF_BASE: 'http://127.0.0.1:9',
      OFF_FALLBACK_BASE: 'http://127.0.0.1:9',
      FATSECRET_BASE: fatsecret.url,
      FATSECRET_OAUTH_URL: `${fatsecret.url}/connect/token`,
      FATSECRET_CLIENT_KEY: 'test-key',
      FATSECRET_CLIENT_SECRET: 'test-secret',
    },
    doh: { resolve: async () => null, cachedFor: () => undefined },
  });

  return {
    db,
    usda,
    fatsecret,
    foodApi,
    setUsda: (mode) => {
      usdaMode = mode;
    },
    close: async () => {
      await Promise.all([usda.close(), fatsecret.close()]);
    },
  };
}

describe('rate-limit fallback (P11)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await harness();
  });

  afterAll(async () => {
    await h.close();
  });

  beforeEach(() => {
    h.setUsda('ok');
  });

  it('explains a 429 as the free-key tier, not a mystery outage', () => {
    const failure = { reason: 'HTTP 429', status: 429, code: 'OVER_RATE_LIMIT' };
    expect(isRateLimit(failure)).toBe(true);
    expect(describeUnavailable('usda', failure)).toMatch(/rate limit/i);
    expect(describeUnavailable('usda', failure)).toMatch(/DEMO_KEY/);
    expect(describeUnavailable('usda', failure)).toMatch(/1,000/);
    // a plain network failure is still called what it is
    expect(describeUnavailable('usda', { reason: 'ECONNREFUSED' })).toMatch(/unavailable/i);
  });

  it('selects a cached USDA food while USDA is rate-limited, with zero new calls', async () => {
    const first = await selectFood(h.db, h.foodApi, { source: 'usda', sourceRef: '2759004' });
    expect(first.source).toBe('usda');
    expect(first.provenance).toBe('lab');

    const before = h.usda.requests.length;
    h.setUsda('429');
    const again = await selectFood(h.db, h.foodApi, { source: 'usda', sourceRef: '2759004' });
    expect(again.id).toBe(first.id);
    expect(again.per100g.kcal).toBe(first.per100g.kcal);
    // the cache answered; no USDA call was even attempted
    expect(h.usda.requests.length).toBe(before);
  });

  it('still surfaces the cached USDA row in search while the live lane 429s', async () => {
    h.setUsda('429');
    const sections = await searchLive(h.db, h.foodApi, 'chicken breast');
    const usda = sections.find((s) => s.source === 'usda');
    expect(usda).toBeDefined();
    expect(usda?.available).toBe(false);
    expect(usda?.unavailableReason).toMatch(/rate limit/i);
    const cached = usda?.results.find((r) => r.sourceRef === '2759004');
    expect(cached).toBeDefined();
    expect(cached?.cached).toBe(true);
    expect(cached?.provenance).toBe('lab');

    // and the surfaced row is genuinely selectable (cache-on-select hits the cache)
    const card = await selectFood(h.db, h.foodApi, { source: 'usda', sourceRef: '2759004' });
    expect(card.source).toBe('usda');
  });

  it('fails an uncached USDA select honestly, naming the tier limit', async () => {
    h.setUsda('429');
    const before = h.usda.requests.length;
    let error: unknown = null;
    try {
      await selectFood(h.db, h.foodApi, { source: 'usda', sourceRef: '9999999' });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(TRPCError);
    const trpc = error as TRPCError;
    expect(trpc.code).toBe('TOO_MANY_REQUESTS');
    expect(trpc.message).toMatch(/not cached locally/i);
    expect(trpc.message).toMatch(/rate limit/i);
    expect(trpc.message).toMatch(/1,000/);
    // AC6: one attempt, no retry storm
    expect(h.usda.requests.length - before).toBe(1);
  });

  it('offers an exact name+brand cached food from another source after a failed select', async () => {
    // cache a FatSecret food whose name/brand we can then look up
    const fatsecret = await selectFood(h.db, h.foodApi, {
      source: 'fatsecret',
      sourceRef: '34121',
    });
    const alternatives = await cachedAlternatives(h.db, {
      name: fatsecret.name,
      brand: fatsecret.brand,
      excludeSource: 'usda',
    });
    expect(alternatives.map((a) => a.id)).toContain(fatsecret.id);
    // the same source is never offered back to itself
    const selfOnly = await cachedAlternatives(h.db, {
      name: fatsecret.name,
      brand: fatsecret.brand,
      excludeSource: 'fatsecret',
    });
    expect(selfOnly.some((a) => a.id === fatsecret.id)).toBe(false);
  });

  it('keeps the barcode chain single-product and FatSecret-first (P9)', async () => {
    // OFF is unreachable in this harness and FatSecret does not know the code,
    // so the barcode lane reports both rungs honestly and produces no duplicates
    const sections = await searchLive(h.db, h.foodApi, '3017620422003');
    const sources = sections.map((s) => s.source);
    expect(sources).toEqual(['fatsecret', 'usda', 'off']);
    for (const section of sections) {
      const refs = section.results.map((r) => `${r.source}:${r.sourceRef}`);
      expect(new Set(refs).size).toBe(refs.length);
    }
  });
});

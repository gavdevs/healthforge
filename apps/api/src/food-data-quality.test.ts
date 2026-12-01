// P8 food-data-quality suite: the three-source live merge and the OFF→FatSecret
// barcode chain, against local mock servers (real sockets, zero live calls).
//
//   AC2  keys set → usda + off + fatsecret sections, each tagged by source
//        keys unset → the live surface is exactly the two P7 sections
//   AC3  the local/diary path is untouched (covered by the suites next door)
//   AC4  a barcode walks OFF first; FatSecret answers only when OFF cannot
//   +    cache-on-selection of a FatSecret result writes per-100 g values and
//        is idempotent (one detail call for two selects)

import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from './db/client';
import { createFoodApi, type FoodApi } from './features/foodapi';
import { jsonResponse, type MockServer, startMockServer } from './features/foodapi/testHelpers';
import { searchLive, searchLocal, selectFood } from './features/foods/service';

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

interface Harness {
  db: Db;
  usda: MockServer;
  off: MockServer;
  fatsecret: MockServer;
  foodApi: FoodApi;
  close(): Promise<void>;
}

/**
 * Three mock servers behind one FoodApi. `fatsecretKeys: false` leaves the
 * credential unset — the graceful/absent case.
 */
async function harness(
  opts: { fatsecretKeys?: boolean; offBarcode?: 'hit' | 'missing' } = {},
): Promise<Harness> {
  const fatsecretKeys = opts.fatsecretKeys ?? true;
  const offBarcode = opts.offBarcode ?? 'hit';

  const usda = await startMockServer((req) => {
    if (req.url.startsWith('/fdc/v1/foods/search')) {
      return jsonResponse(200, fixture('usda-search-foundation.json'));
    }
    return { status: 404, body: '{}' };
  });
  const off = await startMockServer((req) => {
    if (req.url.startsWith('/api/v2/search'))
      return jsonResponse(200, fixture('off-search-v2.json'));
    if (req.url.startsWith('/api/v3/product/')) {
      return offBarcode === 'hit'
        ? jsonResponse(200, fixture('off-product-v3.json'))
        : jsonResponse(200, { code: '3017620422003', errors: [{ code: 'product_not_found' }] });
    }
    if (req.url.startsWith('/api/v2/product/')) {
      return offBarcode === 'hit'
        ? jsonResponse(200, fixture('off-product-v3.json'))
        : jsonResponse(200, { code: '3017620422003', errors: [{ code: 'product_not_found' }] });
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
    if (req.url.startsWith('/rest/food/barcode/find-by-id/v3')) {
      return jsonResponse(200, fixture('fatsecret-food.json'));
    }
    return { status: 404, body: '{}' };
  });

  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);

  const env: NodeJS.ProcessEnv = {
    USDA_API_KEY: 'TEST_KEY',
    USDA_API_BASE: usda.url,
    OFF_BASE: off.url,
    OFF_FALLBACK_BASE: off.url,
    FATSECRET_BASE: fatsecret.url,
    FATSECRET_OAUTH_URL: `${fatsecret.url}/connect/token`,
  };
  if (fatsecretKeys) {
    env.FATSECRET_CLIENT_KEY = 'test-key';
    env.FATSECRET_CLIENT_SECRET = 'test-secret';
  }

  const foodApi = createFoodApi({
    env,
    doh: { resolve: async () => null, cachedFor: () => undefined },
  });

  return {
    db,
    usda,
    off,
    fatsecret,
    foodApi,
    close: async () => {
      await Promise.all([usda.close(), off.close(), fatsecret.close()]);
    },
  };
}

describe('three-source live merge (P8)', () => {
  let on: Harness;
  let offOnly: Harness;

  beforeAll(async () => {
    on = await harness({ fatsecretKeys: true });
    offOnly = await harness({ fatsecretKeys: false });
  });

  afterAll(async () => {
    await on.close();
    await offOnly.close();
  });

  it('merges usda + off + fatsecret, each section tagged by its source', async () => {
    const live = await searchLive(on.db, on.foodApi, 'canned diced tomatoes');
    expect(live.map((s) => s.source)).toEqual(['usda', 'off', 'fatsecret']);
    for (const section of live) expect(section.available).toBe(true);

    const fatsecret = live.find((s) => s.source === 'fatsecret')!;
    expect(fatsecret.results.length).toBe(2);
    expect(fatsecret.results[0]?.source).toBe('fatsecret');
    expect(fatsecret.results[0]?.sourceRef).toBe('34121');
    expect(fatsecret.results[0]?.provenance).toBe('label');
    expect(fatsecret.results[0]?.per100g.kcal).toBeCloseTo(21, 6);
    expect(fatsecret.results.every((r) => r.cached === false)).toBe(true);
  });

  it('without FatSecret keys the live surface is exactly the two P7 sections', async () => {
    const live = await searchLive(offOnly.db, offOnly.foodApi, 'canned diced tomatoes');
    expect(live.map((s) => s.source)).toEqual(['usda', 'off']);
    expect(offOnly.foodApi.fatsecretEnabled).toBe(false);
    // and no fatsecret traffic was attempted at all
    expect(offOnly.fatsecret.requests.length).toBe(0);
  });

  it('cache-on-selection stores the FatSecret food with per-100 g values, once', async () => {
    const card = await selectFood(on.db, on.foodApi, { source: 'fatsecret', sourceRef: '34121' });
    expect(card.source).toBe('fatsecret');
    expect(card.provenance).toBe('label');
    expect(card.per100g.kcal).toBeCloseTo(21, 6);
    expect(card.per100g.sodiumMg).toBeCloseTo(9, 6);
    expect(card.portions.map((p) => p.name)).toContain('1 cup');

    const detailCalls = on.fatsecret.requests.filter((r) =>
      r.url.startsWith('/rest/food/v3'),
    ).length;
    const again = await selectFood(on.db, on.foodApi, { source: 'fatsecret', sourceRef: '34121' });
    expect(again.id).toBe(card.id);
    expect(on.fatsecret.requests.filter((r) => r.url.startsWith('/rest/food/v3')).length).toBe(
      detailCalls,
    );

    // it is now searchable offline, like any cached food
    const local = await searchLocal(on.db, 'diced tomatoes');
    expect(local.results.some((r) => r.id === card.id)).toBe(true);

    // the live merge marks it cached instead of duplicating it
    const live = await searchLive(on.db, on.foodApi, 'canned diced tomatoes');
    const hit = live
      .find((s) => s.source === 'fatsecret')
      ?.results.find((r) => r.sourceRef === '34121');
    expect(hit?.cached).toBe(true);
  });

  it('barcode: OFF answers first and FatSecret is never consulted', async () => {
    const before = on.fatsecret.requests.filter((r) => r.url.includes('/barcode/')).length;
    const live = await searchLive(on.db, on.foodApi, '3017620422003');
    const off = live.find((s) => s.source === 'off')!;
    expect(off.results.some((r) => r.sourceRef === '3017620422003')).toBe(true);
    // no duplicate fatsecret rung for a product OFF already found
    expect(live.some((s) => s.source === 'fatsecret')).toBe(false);
    expect(on.fatsecret.requests.filter((r) => r.url.includes('/barcode/')).length).toBe(before);
  });
});

describe('live FatSecret (opt-in, skip without keys — never in CI)', () => {
  const LIVE = process.env.RUN_LIVE_API_TESTS === '1';
  const hasKeys =
    (process.env.FATSECRET_CLIENT_ID ?? process.env.FATSECRET_CLIENT_KEY ?? '').length > 0 &&
    (process.env.FATSECRET_CLIENT_SECRET ?? '').length > 0;

  it('answers a real search from an empty local store (the P8 bug report, live)', async (ctx) => {
    if (!LIVE) return ctx.skip('RUN_LIVE_API_TESTS is not set');
    if (!hasKeys) return ctx.skip('no FatSecret keys in the environment');

    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    const foodApi = createFoodApi({ env: { ...process.env } });
    expect(foodApi.fatsecretEnabled).toBe(true);

    const live = await searchLive(db, foodApi, 'canned diced tomatoes');
    const fatsecret = live.find((s) => s.source === 'fatsecret');
    // a whitelisted egress gets results; a non-whitelisted one gets a named
    // reason — either way the lane is honest, so assert the shape not the count
    expect(fatsecret).toBeDefined();
    if (fatsecret?.available === true) {
      expect(fatsecret.results.length).toBeGreaterThan(0);
      expect(fatsecret.results[0]?.source).toBe('fatsecret');
      // evidence for the card: name + per-100 g preview from the live API
      for (const r of fatsecret.results.slice(0, 3)) {
        console.log(
          `[live fatsecret] ${r.name} | id=${r.sourceRef} | kcal/100g=${r.per100g.kcal ?? 'n/a'} | n=${r.nutrientCount}`,
        );
      }
      // cache-on-selection against the live API: the detail call fills the
      // vector a v1 search preview cannot carry
      const target = fatsecret.results.find((r) => r.per100g.kcal == null) ?? fatsecret.results[0]!;
      const card = await selectFood(db, foodApi, {
        source: 'fatsecret',
        sourceRef: target.sourceRef,
      });
      expect(card.source).toBe('fatsecret');
      expect(card.nutrientCount).toBeGreaterThan(0);
      console.log(
        `[live fatsecret] selected ${card.name} → kcal/100g=${card.per100g.kcal ?? 'n/a'} protein=${card.per100g.proteinG ?? 'n/a'} sodium=${card.per100g.sodiumMg ?? 'n/a'} n=${card.nutrientCount} portions=${card.portions
          .map((p) => p.name)
          .slice(0, 3)
          .join(' / ')}`,
      );
    } else {
      expect(fatsecret?.unavailableReason).toBeTruthy();
      // eslint-disable-next-line no-console
      console.log(`[live fatsecret] unavailable: ${fatsecret?.unavailableReason}`);
    }
  }, 30_000);
});

describe('barcode chain: OFF → FatSecret (P8 AC4)', () => {
  it('falls through to FatSecret when OFF has no product, and the result is selectable', async () => {
    const h = await harness({ fatsecretKeys: true, offBarcode: 'missing' });
    try {
      const live = await searchLive(h.db, h.foodApi, '012345678905');
      const fatsecret = live.find((s) => s.source === 'fatsecret');
      expect(fatsecret).toBeDefined();
      expect(fatsecret?.available).toBe(true);
      expect(fatsecret?.results[0]?.source).toBe('fatsecret');
      // the UPC-A walking the chain was padded to GTIN-13 for fatsecret
      const call = h.fatsecret.requests.find((r) => r.url.includes('/barcode/'));
      expect(call?.url).toContain('barcode=0012345678905');

      const card = await selectFood(h.db, h.foodApi, {
        source: 'fatsecret',
        sourceRef: fatsecret!.results[0]!.sourceRef,
      });
      expect(card.per100g.kcal).toBeCloseTo(21, 6);
    } finally {
      await h.close();
    }
  });

  it('with keys unset a barcode is exactly P7: two sections, no FatSecret rung', async () => {
    const h = await harness({ fatsecretKeys: false, offBarcode: 'missing' });
    try {
      const live = await searchLive(h.db, h.foodApi, '012345678905');
      expect(live.map((s) => s.source)).toEqual(['usda', 'off']);
      expect(h.fatsecret.requests.length).toBe(0);
    } finally {
      await h.close();
    }
  });
});

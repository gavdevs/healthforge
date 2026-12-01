import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FatSecretClient,
  foodToDraft,
  mapServing,
  parseFoodDescription,
  toGtin13,
} from './fatsecret';
import { RequestLog } from './requestLog';
import { jsonResponse, type MockServer, startMockServer } from './testHelpers';

// The FatSecret adapter suite (P8). Fixture/stub only — CI never calls the
// live API (the live lane is IP-whitelisted per account and would be flaky by
// design). What is pinned here:
//   * the OAuth 2.0 client-credentials exchange shape (Basic auth + form body)
//   * the search / food.get / barcode request shapes (paths, params, bearer)
//   * per-serving → per-100 g mapping, string nutrients, single-object collapse
//   * the failure envelopes: error 14 (missing scope), error 21 (IP whitelist),
//     and the HTML "Platform Error" page that must never reach JSON.parse
//   * token caching: one token request for many API calls

const FIXTURES = new URL('./fixtures', import.meta.url).pathname;

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(`${FIXTURES}/${name}`, 'utf8')) as unknown;
}

const ERROR_SCOPE = { error: { code: 14, message: 'Missing scope: premier barcode' } };
const ERROR_IP = {
  error: { code: 21, message: "Invalid IP address detected:  '203.0.113.9'" },
};
const HTML_ERROR =
  '<!DOCTYPE html><html><head><title>Platform Error</title></head><body>' +
  '<h1>An error occurred while processing your request</h1>' +
  '<p>Request ID: 00-1912fa27c4d1a4e0b9c3f7a2d8e6b510</p></body></html>';

describe('FatSecret client (mock server, real sockets)', () => {
  let server: MockServer;
  let log: RequestLog;
  let client: FatSecretClient;

  beforeAll(async () => {
    server = await startMockServer((req) => {
      if (req.url.startsWith('/connect/token')) {
        return jsonResponse(200, {
          access_token: 'test-token-abc123',
          token_type: 'Bearer',
          expires_in: 86400,
        });
      }
      if (req.url.startsWith('/rest/foods/search/v3')) {
        if (req.url.includes('search_expression=single')) {
          return jsonResponse(200, fixture('fatsecret-search-single.json'));
        }
        if (req.url.includes('search_expression=mlonly')) {
          return jsonResponse(200, fixture('fatsecret-search-ml.json'));
        }
        if (req.url.includes('search_expression=blocked')) {
          return jsonResponse(200, ERROR_IP);
        }
        if (req.url.includes('search_expression=html')) {
          return { status: 200, body: HTML_ERROR, headers: { 'content-type': 'text/html' } };
        }
        return jsonResponse(200, fixture('fatsecret-search-v3.json'));
      }
      if (req.url.startsWith('/rest/foods/search/v1')) {
        if (req.url.includes('search_expression=single')) {
          return jsonResponse(200, fixture('fatsecret-search-single.json'));
        }
        if (req.url.includes('search_expression=servings')) {
          return jsonResponse(200, fixture('fatsecret-search-servings.json'));
        }
        if (req.url.includes('search_expression=blocked')) {
          return jsonResponse(200, ERROR_IP);
        }
        if (req.url.includes('search_expression=html')) {
          return { status: 200, body: HTML_ERROR, headers: { 'content-type': 'text/html' } };
        }
        return jsonResponse(200, fixture('fatsecret-search.json'));
      }
      if (req.url.startsWith('/rest/food/v3')) {
        return jsonResponse(200, fixture('fatsecret-food.json'));
      }
      if (req.url.startsWith('/rest/food/barcode/find-by-id/v3')) {
        if (req.url.includes('barcode=0000000000000')) return jsonResponse(200, ERROR_SCOPE);
        if (req.url.includes('barcode=0009999999999')) {
          return jsonResponse(200, { error: { code: 107, message: 'Food not found' } });
        }
        return jsonResponse(200, fixture('fatsecret-food.json'));
      }
      return { status: 404, body: '{}' };
    });
    log = new RequestLog();
    client = new FatSecretClient({
      clientKey: 'test-key',
      clientSecret: 'test-secret',
      baseUrl: server.url,
      tokenUrl: `${server.url}/connect/token`,
      timeoutMs: 1000,
      log,
    });
  });

  afterAll(async () => {
    await server.close();
  });

  it('exchanges client credentials for a bearer token exactly once, then caches it', async () => {
    const first = await client.search('canned diced tomatoes');
    expect(first.ok).toBe(true);
    await client.search('canned diced tomatoes');

    const tokenCalls = server.requests.filter((r) => r.url.startsWith('/connect/token'));
    expect(tokenCalls.length).toBe(1);
    const [call] = tokenCalls;
    expect(call?.method).toBe('POST');
    // P9 AC1: the token body asks for the Premier + barcode scopes; 'basic'
    // never appears — that was the one-line bug that kept the barcode leg
    // failing open on a key that already had Premier.
    expect(call?.body).toBe('grant_type=client_credentials&scope=premier+barcode');
    expect(call?.body).not.toContain('scope=basic');
    // Basic auth of client_id:client_secret — never a query parameter
    expect(call?.url).not.toContain('test-secret');
  });

  it('searches v3 by default and maps the serving it returns (P9 search-path decision)', async () => {
    const res = await client.search('canned diced tomatoes');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const search = server.requests.find((r) => r.url.startsWith('/rest/foods/search/v3'));
    expect(search).toBeDefined();
    expect(search?.method).toBe('GET');
    expect(search?.url).toContain('search_expression=canned+diced+tomatoes');
    expect(search?.url).toContain('format=json');
    expect(search?.url).toContain('max_results=8');
    // the v1 path is NOT what the default client asks for any more
    expect(server.requests.some((r) => r.url.startsWith('/rest/foods/search/v1'))).toBe(false);

    const [tomatoes] = res.value;
    expect(tomatoes?.source).toBe('fatsecret');
    expect(tomatoes?.sourceRef).toBe('34121');
    expect(tomatoes?.provenance).toBe('label');
    // v3 carries servings, so the search row itself has a per-100 g basis and
    // a named portion — v1's serving-basis food_description could not give this
    expect(tomatoes?.per100g.kcal).toBeCloseTo(21, 6);
    expect(tomatoes?.per100g.proteinG).toBeCloseTo(0.79, 6);
    expect(tomatoes?.per100g.sodiumMg).toBeCloseTo(9, 6);
    expect(tomatoes?.nutrientCount).toBeGreaterThan(7);
    expect(tomatoes?.portions.map((p) => p.name)).toContain('100 g');
  });

  it('keeps v1 reachable through FATSECRET_SEARCH_PATH for a Basic key', async () => {
    // the documented fallback: a Basic key cannot call v2+, so the env override
    // still selects the v1 shape and its per-100 g food_description preview
    const v1 = new FatSecretClient({
      clientKey: 'test-key',
      clientSecret: 'test-secret',
      baseUrl: server.url,
      tokenUrl: `${server.url}/connect/token`,
      searchPath: '/rest/foods/search/v1',
      timeoutMs: 1000,
      log,
    });
    const res = await v1.search('canned diced tomatoes');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.length).toBe(2);
    expect(res.value[0]?.sourceRef).toBe('34121');
    expect(res.value[0]?.per100g.kcal).toBeCloseTo(21, 6);
    expect(res.value[0]?.nutrientCount).toBe(4);
    // a "Per 1/2 cup" description is a serving, not per 100 g — never rescaled
    expect(res.value[1]?.brand).toBe('Muir Glen');
    expect(res.value[1]?.per100g.kcal).toBeUndefined();
    expect(res.value[1]?.nutrientCount).toBe(0);
    expect(server.requests.some((r) => r.url.startsWith('/rest/foods/search/v1'))).toBe(true);
  });

  it('a v3 row whose only serving is ml has no gram basis — the detail call stays authoritative', async () => {
    const res = await client.search('mlonly');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [dietCoke] = res.value;
    expect(dietCoke?.sourceRef).toBe('90946');
    // 240 ml is not convertible to grams without a density we do not have:
    // an empty preview, never an invented per-100 g value
    expect(dietCoke?.per100g.kcal).toBeUndefined();
    expect(dietCoke?.nutrientCount).toBe(0);
    expect(dietCoke?.portions).toEqual([]);
  });

  it('maps a servings-carrying search response fully (per-100 g + micros)', async () => {
    const res = await client.search('servings');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [tomatoes] = res.value;
    expect(tomatoes?.per100g.kcal).toBeCloseTo(21, 6);
    expect(tomatoes?.per100g.sodiumMg).toBeCloseTo(9, 6);
    expect(tomatoes?.micros.potassium?.value).toBeCloseTo(189, 6);
    expect(tomatoes?.micros['vitamin-c']?.value).toBeCloseTo(9, 6);
    expect(tomatoes?.nutrientCount).toBeGreaterThan(7);
  });

  it('collapses a single food object in both response shapes', async () => {
    const res = await client.search('single');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.length).toBe(1);
    const bread = res.value[0]!;
    expect(bread.per100g.kcal).toBeCloseTo(240, 6);
    expect(bread.per100g.carbsG).toBeCloseTo(46, 6);
  });

  it('food.get returns the detail vector with named portions', async () => {
    const res = await client.detail('34121');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.sourceRef).toBe('34121');
    expect(res.value.portions.map((p) => p.name)).toContain('1 cup');
    // the second serving's 240 g basis becomes a portion, not the per-100 g basis
    expect(res.value.per100g.kcal).toBeCloseTo(21, 6);
    const call = server.requests.find((r) => r.url.startsWith('/rest/food/v3'));
    expect(call?.url).toContain('food_id=34121');
  });

  it('barcode lookup pads UPC-A to GTIN-13 and maps the food', async () => {
    const res = await client.barcode('012345678905'); // 12-digit UPC-A
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value?.sourceRef).toBe('34121');
    const call = server.requests.find((r) => r.url.startsWith('/rest/food/barcode/find-by-id/v3'));
    expect(call?.url).toContain('barcode=0012345678905');
  });

  it('reports a missing scope (Basic keys) as an honest reason, not a result', async () => {
    const res = await client.barcode('0000000000000');
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toMatch(/error 14/i);
    expect(res.reason).toMatch(/missing scope/i);
  });

  it('treats "food not found" as an answer (null), not an outage', async () => {
    const res = await client.barcode('0009999999999');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toBeNull();
  });

  it('names the IP-whitelist rejection and the HTML error page instead of parsing them', async () => {
    const blocked = await client.search('blocked');
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.reason).toMatch(/whitelist/i);
    expect(blocked.reason).toContain('203.0.113.9');

    const html = await client.search('html');
    expect(html.ok).toBe(false);
    if (html.ok) return;
    expect(html.reason).toMatch(/HTML error page/i);
    expect(html.reason).toContain('00-1912fa27c4d1a4e0b9c3f7a2d8e6b510');
  });

  it('logs every fatsecret attempt in the shared request log', () => {
    const calls = log.recent().filter((c) => c.source === 'fatsecret');
    expect(calls.length).toBeGreaterThan(3);
    expect(calls.every((c) => c.method === 'GET' || c.method === 'POST')).toBe(true);
  });
});

describe('fatsecret mapping helpers', () => {
  it('toGtin13 pads 8/12-digit codes and trims 14-digit codes', () => {
    expect(toGtin13('12345670')).toBe('0000012345670');
    expect(toGtin13('012345678905')).toBe('0012345678905');
    expect(toGtin13('0123456789050')).toBe('0123456789050');
    expect(toGtin13('123456789012345')).toBeNull();
    expect(toGtin13('abc')).toBeNull();
  });

  it('only parses a description that is actually per 100 g', () => {
    expect(parseFoodDescription('Per 1 medium - Calories: 11kcal | Fat: 1.00g').nutrientCount).toBe(
      0,
    );
    expect(
      parseFoodDescription(
        'Per 100g - Calories: 21kcal | Fat: 0.16g | Carbs: 4.37g | Protein: 0.79g',
      ).per100g,
    ).toEqual({ kcal: 21, fatG: 0.16, carbsG: 4.37, proteinG: 0.79 });
  });

  it('drops servings that carry no metric gram basis', () => {
    expect(
      mapServing({
        serving_description: '1 cup',
        metric_serving_amount: null,
        metric_serving_unit: null,
        calories: '100',
      }),
    ).toBeNull();
  });

  it('returns null for a food with no name or id', () => {
    expect(foodToDraft({ food_id: null, food_name: 'Ghost' })).toBeNull();
    expect(foodToDraft({ food_id: '1', food_name: '   ' })).toBeNull();
  });
});

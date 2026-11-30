import { describe, expect, it, vi } from 'vitest';

import { createDohResolver } from './doh';
import { RequestLog } from './requestLog';

function dohResponse(answers: Array<{ type: number; TTL: number; data: string }>): Response {
  return new Response(JSON.stringify({ Status: 0, Answer: answers }), {
    status: 200,
    headers: { 'content-type': 'application/dns-json' },
  });
}

describe('DoH resolver', () => {
  it('resolves A records through CNAME chains and caches per host', async () => {
    const fetchImpl = vi.fn(async () =>
      dohResponse([
        { type: 5, TTL: 86400, data: 'api-nal-usda-gov.domains.api.data.gov.' },
        { type: 5, TTL: 60, data: 'api.nal.usda.gov.external-domains-production.cloud.gov.' },
        { type: 1, TTL: 60, data: '40.39.153.92' },
        { type: 1, TTL: 30, data: '160.1.98.34' },
      ]),
    );
    const now = vi.fn(() => 1_000_000);
    const doh = createDohResolver({ fetchImpl, now });

    const first = await doh.resolve('api.nal.usda.gov');
    expect(first).toEqual(['40.39.153.92', '160.1.98.34']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // cached: no second query within the TTL (min record TTL 30s)
    const again = await doh.resolve('api.nal.usda.gov');
    expect(again).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(doh.cachedFor('api.nal.usda.gov')?.expiresAt).toBe(1_030_000);
  });

  it('re-queries after the cache expires', async () => {
    let time = 1_000_000;
    const fetchImpl = vi.fn(async () => dohResponse([{ type: 1, TTL: 30, data: '1.2.3.4' }]));
    const doh = createDohResolver({ fetchImpl, now: () => time });
    await doh.resolve('example.gov');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    time += 31_000;
    await doh.resolve('example.gov');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('returns null when DoH fails, errors, or has no A records', async () => {
    const failing = createDohResolver({
      fetchImpl: vi.fn(async () => new Response('nope', { status: 500 })),
    });
    expect(await failing.resolve('bad.example')).toBeNull();

    const throwing = createDohResolver({
      fetchImpl: vi.fn(async () => {
        throw new Error('network down');
      }),
    });
    expect(await throwing.resolve('bad.example')).toBeNull();

    const cnameOnly = createDohResolver({
      fetchImpl: vi.fn(async () => dohResponse([{ type: 5, TTL: 60, data: 'elsewhere.example.' }])),
    });
    expect(await cnameOnly.resolve('bad.example')).toBeNull();
  });
});

describe('RequestLog', () => {
  it('keeps the newest entries within capacity, newest first', () => {
    const log = new RequestLog(3);
    for (let i = 0; i < 5; i++) {
      log.record({
        source: 'off',
        method: 'GET',
        url: `https://x/${i}`,
        status: 200,
        ok: true,
        durationMs: i,
        error: null,
      });
    }
    const recent = log.recent();
    expect(recent.length).toBe(3);
    expect(recent[0]?.url).toBe('https://x/4');
    expect(recent[2]?.url).toBe('https://x/2');
    expect(log.count('off')).toBe(3);
    expect(log.count('usda')).toBe(0);
  });
});

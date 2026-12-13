// The demo media route, exercised through a real Hono app against a temp media
// dir: full GET, byte ranges (206 with the exact slice), 404 for absent and
// traversing names, the alias lookup, HEAD, and the optional bearer gate.
// Nothing here touches the network.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createMediaRouter, type MediaRouterOptions } from './router';
import { MANIFEST_FILENAME } from './service';

const FIXTURE = new URL('./fixtures/manifest-2.json', import.meta.url).pathname;

/** 256 distinct bytes — every slice is checkable against the same array. */
const VIDEO = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
const THUMB = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
const MANIFEST = readFileSync(FIXTURE, 'utf8');

let dir: string;

function build(options: Partial<MediaRouterOptions> = {}): Hono {
  return createMediaRouter({ mediaDir: dir, ...options });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hf-media-route-'));
  writeFileSync(join(dir, 'back-squat.mp4'), VIDEO);
  writeFileSync(join(dir, 'back-squat.jpg'), THUMB);
  writeFileSync(join(dir, 'romanian-deadlift-rdl.mp4'), VIDEO.subarray(0, 64));
  writeFileSync(join(dir, MANIFEST_FILENAME), MANIFEST);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('GET /media/demos/:filename', () => {
  it('serves the whole file with the private, year-long cache header', async () => {
    const res = await build().request('/media/demos/back-squat.mp4');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000');
    expect(res.headers.get('content-length')).toBe('256');
    expect(res.headers.get('content-range')).toBeNull();
    expect(Buffer.from(await res.arrayBuffer()).equals(VIDEO)).toBe(true);
  });

  it('serves the thumbnail as image/jpeg', async () => {
    const res = await build().request('/media/demos/back-squat.jpg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await res.arrayBuffer()).equals(THUMB)).toBe(true);
  });

  it('answers a closed range with 206 and exactly those bytes', async () => {
    const res = await build().request('/media/demos/back-squat.mp4', {
      headers: { range: 'bytes=10-19' },
    });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 10-19/256');
    expect(res.headers.get('content-length')).toBe('10');
    expect(Buffer.from(await res.arrayBuffer()).equals(VIDEO.subarray(10, 20))).toBe(true);
  });

  it('answers an open-ended range with the tail of the file', async () => {
    const res = await build().request('/media/demos/back-squat.mp4', {
      headers: { range: 'bytes=250-' },
    });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 250-255/256');
    expect(Buffer.from(await res.arrayBuffer()).equals(VIDEO.subarray(250))).toBe(true);
  });

  it('answers a suffix range with the last N bytes', async () => {
    const res = await build().request('/media/demos/back-squat.mp4', {
      headers: { range: 'bytes=-8' },
    });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 248-255/256');
    expect(Buffer.from(await res.arrayBuffer()).equals(VIDEO.subarray(248))).toBe(true);
  });

  it('serves a single byte when asked for one', async () => {
    const res = await build().request('/media/demos/back-squat.mp4', {
      headers: { range: 'bytes=0-0' },
    });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-0/256');
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from([0]))).toBe(true);
  });

  it('answers 416 with the file size when the range misses the file', async () => {
    const res = await build().request('/media/demos/back-squat.mp4', {
      headers: { range: 'bytes=1000-1200' },
    });
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe('bytes */256');
  });

  it('ignores a multi-range request and serves the whole file', async () => {
    const res = await build().request('/media/demos/back-squat.mp4', {
      headers: { range: 'bytes=0-3,8-11' },
    });
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(VIDEO)).toBe(true);
  });

  it('answers HEAD with the headers and no body', async () => {
    const res = await build().request('/media/demos/back-squat.mp4', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('256');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect((await res.arrayBuffer()).byteLength).toBe(0);
  });

  it('serves an alias slug from the file it shares', async () => {
    const res = await build().request('/media/demos/romanian-deadlift-rdl-2.mp4');
    expect(res.status).toBe(200);
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(VIDEO.subarray(0, 64))).toBe(true);
  });

  it('does not invent an alias for an extension the alias does not cover', async () => {
    const res = await build().request('/media/demos/romanian-deadlift-rdl-2.jpg');
    expect(res.status).toBe(404);
  });
});

describe('404s: absent files and names that are not names', () => {
  it('404s a well-formed name with no file', async () => {
    expect((await build().request('/media/demos/z-press.mp4')).status).toBe(404);
    expect((await build().request('/media/demos/z-press.jpg')).status).toBe(404);
  });

  it.each([
    '..%2F..%2Fetc%2Fpasswd.mp4',
    '..%2f..%2fetc%2fpasswd.jpg',
    '%2E%2E%2Fetc%2Fpasswd.mp4',
    'sub%2Fsecret.mp4',
    'back-squat.mov',
    'back-squat',
    'Back%20Squat.mp4',
    'back_squat.mp4',
    '%00back-squat.mp4',
  ])('refuses %s', async (name) => {
    const res = await build().request(`/media/demos/${name}`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('not found');
  });

  it('never reaches a file outside the media dir', async () => {
    // a real file one level up that must stay unreachable
    writeFileSync(join(dir, '..', 'outside.mp4'), 'secret');
    try {
      expect((await build().request('/media/demos/..%2Foutside.mp4')).status).toBe(404);
    } finally {
      rmSync(join(dir, '..', 'outside.mp4'), { force: true });
    }
  });

  it('treats a corrupt manifest as "no aliases", not a 500', async () => {
    writeFileSync(join(dir, MANIFEST_FILENAME), '{ broken');
    const app = build();
    expect((await app.request('/media/demos/back-squat.mp4')).status).toBe(200);
    expect((await app.request('/media/demos/romanian-deadlift-rdl-2.mp4')).status).toBe(404);
  });

  it('404s every file when the media dir does not exist', async () => {
    const app = createMediaRouter({ mediaDir: join(dir, 'not-fetched-yet') });
    expect((await app.request('/media/demos/back-squat.mp4')).status).toBe(404);
  });
});

describe('the optional bearer gate', () => {
  const token = 'sekrit-token';

  it('leaves the route open when no token is configured', async () => {
    expect((await build().request('/media/demos/back-squat.mp4')).status).toBe(200);
    expect((await build({ token: '   ' }).request('/media/demos/back-squat.mp4')).status).toBe(200);
  });

  it('refuses without, or with the wrong, token', async () => {
    const app = build({ token });
    expect((await app.request('/media/demos/back-squat.mp4')).status).toBe(401);
    expect(
      (
        await app.request('/media/demos/back-squat.mp4', {
          headers: { authorization: 'Bearer nope' },
        })
      ).status,
    ).toBe(401);
    // a bare token, no scheme, is not a bearer token
    expect(
      (await app.request('/media/demos/back-squat.mp4', { headers: { authorization: token } }))
        .status,
    ).toBe(401);
  });

  it('serves with the right token, in either case of the scheme', async () => {
    const app = build({ token });
    for (const header of [`Bearer ${token}`, `bearer ${token}`]) {
      const res = await app.request('/media/demos/back-squat.mp4', {
        headers: { authorization: header },
      });
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer()).equals(VIDEO)).toBe(true);
    }
  });

  it('checks the token before it admits a file exists', async () => {
    const app = build({ token });
    expect((await app.request('/media/demos/z-press.mp4')).status).toBe(401);
  });
});

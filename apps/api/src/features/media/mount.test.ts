// The mount, not just the router: buildApp has to serve the demo pack on the
// real app (and leave it unmounted for the nutrition profile), otherwise the
// route exists but nothing can reach it.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createDb, type Db, migrateDb } from '../../db/client';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;
const BYTES = Buffer.from(Array.from({ length: 64 }, (_, i) => i));

let mediaDir: string;
let db: Db;

function app(options: { profile?: string } = {}): Hono {
  return buildApp(db, { mediaDir, packs: null, mealforge: null, ...options });
}

beforeEach(() => {
  mediaDir = mkdtempSync(join(tmpdir(), 'hf-media-mount-'));
  writeFileSync(join(mediaDir, 'back-squat.mp4'), BYTES);
  db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
});

afterEach(() => {
  db.$client.close();
  rmSync(mediaDir, { recursive: true, force: true });
});

describe('buildApp mounts the demo media route', () => {
  it('serves a range off the media dir', async () => {
    const res = await app().request('/media/demos/back-squat.mp4', {
      headers: { range: 'bytes=4-7' },
    });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 4-7/64');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000');
    expect(Buffer.from(await res.arrayBuffer()).equals(BYTES.subarray(4, 8))).toBe(true);
  });

  it('404s a demo the pack does not carry', async () => {
    expect((await app().request('/media/demos/z-press.mp4')).status).toBe(404);
  });

  it('404s cleanly when the media directory is absent', async () => {
    // the pack is the owner's personal offline library: on a machine that never
    // fetched it, HEALTHFORGE_MEDIA_DIR points nowhere and every demo URL is a
    // plain 404 — no 500, no 416, no redirect to the vendor CDN.
    const absent = join(tmpdir(), `hf-media-absent-${process.pid}-${Date.now()}`);
    rmSync(absent, { recursive: true, force: true });
    const bare = buildApp(db, { mediaDir: absent, packs: null, mealforge: null });

    for (const path of [
      '/media/demos/back-squat.mp4',
      '/media/demos/back-squat.jpg',
      '/media/demos/not-in-the-catalogue.mp4',
    ]) {
      const res = await bare.request(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('accept-ranges'), path).toBeNull();
      expect(await res.text(), path).toBe('not found');
    }

    // a range request against a missing directory is still a clean 404
    const ranged = await bare.request('/media/demos/back-squat.mp4', {
      headers: { range: 'bytes=0-3' },
    });
    expect(ranged.status).toBe(404);
    expect(ranged.headers.get('content-range')).toBeNull();

    // HEAD answers the same way, with no body either way
    const head = await bare.request('/media/demos/back-squat.mp4', { method: 'HEAD' });
    expect(head.status).toBe(404);

    // and the rest of the app is unaffected by the missing pack
    expect((await bare.request('/trpc/equipment.forceList')).status).toBe(200);
  });

  it('keeps the route dark for the nutrition profile', async () => {
    // the diary-only self-hoster gets no workout surface at all
    const res = await app({ profile: 'nutrition' }).request('/media/demos/back-squat.mp4');
    expect(res.status).toBe(404);
  });
});

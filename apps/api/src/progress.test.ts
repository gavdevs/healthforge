// P4 progress-surface integration tests: the ingest pipeline's privacy
// fences (EXIF/XMP/COM stripped — asserted against bytes, thumbs at ingest,
// size/format refusals), the pose upsert, the strict media route, and the
// tape-metric round-trip. Everything runs through buildApp's real routes —
// the same ingestPhoto service the tRPC mutations call, the same surface
// shape the browser drives.

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { probesAreGone, splicePrivacyProbe } from './features/progress/photoStore';
import { ingestPhoto } from './features/progress/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

interface TrpcEnvelope<T> {
  result: { data: T };
}

async function trpcQuery<T>(app: Hono, path: string, input?: unknown): Promise<T> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.request(`/trpc/${path}${qs}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

async function trpcMutate<T>(app: Hono, path: string, input: unknown): Promise<T> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const errBody = (await res.json()) as { error?: { message?: string } };
    throw new Error(`tRPC ${path} failed (${res.status}): ${errBody.error?.message ?? 'unknown'}`);
  }
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

async function expectTrpcError(app: Hono, path: string, input: unknown): Promise<string> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(res.ok).toBe(false);
  const errBody = (await res.json()) as { error?: { message?: string } };
  return errBody.error?.message ?? '';
}

interface UploadResponse {
  id: number;
  pose: string;
  path: string;
  thumbPath: string;
}

async function upload(
  app: Hono,
  date: string,
  pose: string,
  buffer: Buffer,
  type = 'image/jpeg',
): Promise<Response> {
  const form = new FormData();
  form.append('date', date);
  form.append('pose', pose);
  form.append('file', new File([new Uint8Array(buffer)], 'probe.jpg', { type }));
  return app.request('/api/progress/photo', { method: 'POST', body: form });
}

async function uploadOk(
  app: Hono,
  date: string,
  pose: string,
  buffer: Buffer,
): Promise<UploadResponse> {
  const res = await upload(app, date, pose, buffer);
  if (!res.ok) throw new Error(`upload failed ${res.status}: ${await res.text()}`);
  return (await res.json()) as UploadResponse;
}

/** A flat-colored, EXIF/XMP/COM-laden probe JPEG (orientation 6). */
async function probeJpeg(hex: string): Promise<Buffer> {
  const clean = await sharp({
    create: { width: 200, height: 100, channels: 3, background: hex },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
  return splicePrivacyProbe(clean, 6);
}

const TODAY = todayKey();

describe('P4 progress surface', () => {
  let db: Db;
  let app: Hono;
  let photosDir: string;
  let tmp: string;

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'hf-progress-'));
    photosDir = join(tmp, 'photos');
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db, { photosDir });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('ingests three poses for one date: files on disk, EXIF-free, thumbs, media route serves', async () => {
    const colors = { front: '#2f7d6f', side: '#e0a458', back: '#c46d5e' };
    for (const [pose, hex] of Object.entries(colors)) {
      const res = await upload(app, TODAY, pose, await probeJpeg(hex));
      expect(res.status).toBe(201);
      const photo = (await res.json()) as UploadResponse;
      expect(photo.pose).toBe(pose);
      expect(photo.path).toMatch(/^[a-z0-9-]+\.jpg$/);
    }

    // the dated entry exists once, pose rows exactly three
    const entryRows = db.$client.prepare('SELECT COUNT(*) AS c FROM progress_entries').get() as {
      c: number;
    };
    expect(entryRows.c).toBe(1);
    const poseRows = db.$client
      .prepare('SELECT pose FROM progress_photos ORDER BY pose')
      .all() as Array<{ pose: string }>;
    expect(poseRows.map((r) => r.pose)).toEqual(['back', 'front', 'side']);

    // every stored file is EXIF/XMP/COM-free by byte scan, upright, thumbnailed
    for (const row of db.$client
      .prepare('SELECT path, thumb_path FROM progress_photos')
      .all() as Array<{ path: string; thumb_path: string }>) {
      const full = readFileSync(join(photosDir, row.path));
      const thumb = readFileSync(join(photosDir, row.thumb_path));
      expect(probesAreGone(full).ok).toBe(true);
      expect(probesAreGone(thumb).ok).toBe(true);
      const meta = await sharp(full).metadata();
      expect(meta.exif).toBeUndefined();
      // orientation 6 was baked: 200x100 became 100x200
      expect(`${meta.width}x${meta.height}`).toBe('100x200');
      const thumbMeta = await sharp(thumb).metadata();
      expect(thumbMeta.width).toBe(100);
      expect(thumbMeta.height).toBe(200);
      expect(thumbMeta.exif).toBeUndefined();
    }

    // the media route serves the local files with the right headers
    const frontRow = db.$client
      .prepare("SELECT path FROM progress_photos WHERE pose = 'front'")
      .get() as { path: string };
    const served = await app.request(`/media/photos/${frontRow.path}`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/jpeg');
    expect(served.headers.get('cache-control')).toContain('private');
    expect(
      Buffer.from(await served.arrayBuffer()).equals(readFileSync(join(photosDir, frontRow.path))),
    ).toBe(true);
  });

  it('the media route refuses traversal and unknown names', async () => {
    await uploadOk(app, TODAY, 'front', await probeJpeg('#2f7d6f'));
    for (const bad of [
      '..%2F..%2Fetc%2Fpasswd',
      '../../etc/passwd',
      'sub/dir/file.jpg',
      'no-extension',
      'shell.sh',
      '.jpg',
    ]) {
      // URL-decode happens before routing; send the raw path segment encoded
      const res = await app.request(`/media/photos/${encodeURIComponent(bad)}`);
      expect([404, 400]).toContain(res.status);
    }
    // and a well-formed name that simply does not exist
    expect(
      (await app.request('/media/photos/00000000-0000-4000-8000-000000000000.jpg')).status,
    ).toBe(404);
  });

  it('re-uploading a pose replaces: one row, old files retired', async () => {
    const first = await uploadOk(app, TODAY, 'front', await probeJpeg('#2f7d6f'));
    const second = await uploadOk(app, TODAY, 'front', await probeJpeg('#101820'));

    expect(second.id).toBe(first.id);
    const rows = db.$client
      .prepare("SELECT COUNT(*) AS c FROM progress_photos WHERE pose = 'front'")
      .get() as { c: number };
    expect(rows.c).toBe(1);
    // the first upload's files are gone, the second's serve
    expect(() => statSync(join(photosDir, first.path))).toThrow();
    expect(() => statSync(join(photosDir, first.thumbPath))).toThrow();
    expect(statSync(join(photosDir, second.path)).isFile()).toBe(true);
    const served = await app.request(`/media/photos/${second.path}`);
    expect(served.status).toBe(200);
  });

  it('refuses junk: wrong type, undecodable bytes, oversize, bad pose/date', async () => {
    const before = db.$client.prepare('SELECT COUNT(*) AS c FROM progress_photos').get() as {
      c: number;
    };
    expect(before.c).toBe(0);

    // non-image content type
    const wrongType = await upload(app, TODAY, 'front', Buffer.from('not an image'), 'text/plain');
    expect(wrongType.status).toBe(400);
    expect((await wrongType.json()).error.message).toContain('unsupported content type');

    // declared jpeg, actually random bytes — the decode is the gate
    const junk = await upload(app, TODAY, 'front', Buffer.alloc(4096, 0xab), 'image/jpeg');
    expect(junk.status).toBe(400);
    expect((await junk.json()).error.message).toContain('not a decodable image');

    // gif is outside the allowlist
    const gif = await upload(app, TODAY, 'front', Buffer.from('GIF89a', 'latin1'), 'image/gif');
    expect(gif.status).toBe(400);

    // bad pose and bad date
    const badPose = await upload(app, TODAY, 'left', await probeJpeg('#2f7d6f'));
    expect(badPose.status).toBe(400);
    const badDate = await upload(app, '2026-13-40', 'front', await probeJpeg('#2f7d6f'));
    expect(badDate.status).toBe(400);

    // oversize: bodyLimit answers 413 before the service ever sees it
    const huge = Buffer.alloc(16 * 1024 * 1024, 0x11);
    const res = await upload(app, TODAY, 'front', huge);
    expect(res.status).toBe(413);

    // and the service-level cap (direct call, no HTTP framing)
    await expect(
      ingestPhoto(db, photosDir, {
        date: TODAY,
        pose: 'front',
        buffer: Buffer.alloc(15 * 1024 * 1024 + 1),
        contentType: 'image/jpeg',
      }),
    ).rejects.toThrow(/cap is 15 MB/);

    // nothing was written anywhere by the refusals — not even the directory
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS c FROM progress_photos').get() as { c: number }).c,
    ).toBe(0);
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS c FROM progress_entries').get() as { c: number }).c,
    ).toBe(0);
    expect(existsSync(photosDir)).toBe(false);
    expect((await app.request('/trpc/progress.list')).status).toBe(200);
  });

  it('tape metrics round-trip beside the photos (AC4) and upsert per date+metric', async () => {
    await uploadOk(app, TODAY, 'front', await probeJpeg('#2f7d6f'));
    await uploadOk(app, TODAY, 'side', await probeJpeg('#e0a458'));

    const set = await trpcMutate<{ metric: string; value: number; unit: string }>(
      app,
      'progress.setMetric',
      { date: TODAY, metric: 'waist', value: 96.5 },
    );
    expect(set.value).toBe(96.5);
    expect(set.unit).toBe('cm');

    // re-save replaces (one row, new value) — retry-safe like log_weight
    await trpcMutate(app, 'progress.setMetric', { date: TODAY, metric: 'waist', value: 97 });
    const rows = db.$client.prepare('SELECT value FROM body_metrics').all() as Array<{
      value: number;
    }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.value).toBe(97);

    // a second metric coexists
    await trpcMutate(app, 'progress.setMetric', { date: TODAY, metric: 'bodyFatPct', value: 18.2 });

    // the timeline shows both metrics beside the photos, newest entry first
    const list = await trpcQuery<
      Array<{
        date: string;
        photos: Array<{ pose: string }>;
        metrics: Array<{ metric: string; value: number; unit: string }>;
      }>
    >(app, 'progress.list');
    expect(list).toHaveLength(1);
    expect(list[0]?.date).toBe(TODAY);
    expect(list[0]?.photos.map((p) => p.pose)).toEqual(['front', 'side']);
    const waist = list[0]?.metrics.find((m) => m.metric === 'waist');
    expect(waist).toMatchObject({ value: 97, unit: 'cm' });
    expect(list[0]?.metrics.find((m) => m.metric === 'bodyFatPct')).toMatchObject({
      value: 18.2,
      unit: '%',
    });

    // delete one metric; deleting an absent one is an error
    await trpcMutate(app, 'progress.deleteMetric', { date: TODAY, metric: 'waist' });
    const afterDelete = await trpcQuery<Array<{ metrics: Array<{ metric: string }> }>>(
      app,
      'progress.list',
    );
    expect(afterDelete[0]?.metrics.map((m) => m.metric)).toEqual(['bodyFatPct']);
    const gone = await expectTrpcError(app, 'progress.deleteMetric', {
      date: TODAY,
      metric: 'waist',
    });
    expect(gone).toContain('no waist reading');
  });

  it('entry notes upsert; deleteEntry removes photos + files but keeps metrics', async () => {
    const front = await uploadOk(app, TODAY, 'front', await probeJpeg('#2f7d6f'));

    // notes-only upsert on an existing entry, and on a fresh date
    await trpcMutate(app, 'progress.entry', { date: TODAY, notes: 'morning light, empty stomach' });
    const freshDate = '2026-10-31';
    await trpcMutate(app, 'progress.entry', { date: freshDate, notes: null });

    const list = await trpcQuery<Array<{ date: string; notes: string | null }>>(
      app,
      'progress.list',
    );
    expect(list.map((e) => e.date)).toEqual([TODAY, freshDate]); // newest first
    expect(list[0]?.notes).toBe('morning light, empty stomach');

    // metrics on the entry's date survive its deletion (independent readings)
    await trpcMutate(app, 'progress.setMetric', { date: TODAY, metric: 'waist', value: 96.5 });
    await trpcMutate(app, 'progress.deleteEntry', { date: TODAY });

    expect(() => statSync(join(photosDir, front.path))).toThrow();
    const photoCount = db.$client.prepare('SELECT COUNT(*) AS c FROM progress_photos').get() as {
      c: number;
    };
    expect(photoCount.c).toBe(0);
    const metricCount = db.$client.prepare('SELECT COUNT(*) AS c FROM body_metrics').get() as {
      c: number;
    };
    expect(metricCount.c).toBe(1);

    const afterList = await trpcQuery<Array<{ date: string }>>(app, 'progress.list');
    expect(afterList.map((e) => e.date)).toEqual([freshDate]);

    const absent = await expectTrpcError(app, 'progress.deleteEntry', { date: TODAY });
    expect(absent).toContain('no progress entry');
  });

  it('deletePhoto removes one pose (row + files), leaving the rest', async () => {
    const front = await uploadOk(app, TODAY, 'front', await probeJpeg('#2f7d6f'));
    const side = await uploadOk(app, TODAY, 'side', await probeJpeg('#e0a458'));

    await trpcMutate(app, 'progress.deletePhoto', { date: TODAY, pose: 'front' });
    expect(() => statSync(join(photosDir, front.path))).toThrow();
    expect(statSync(join(photosDir, side.path)).isFile()).toBe(true);
    const poses = db.$client.prepare('SELECT pose FROM progress_photos').all() as Array<{
      pose: string;
    }>;
    expect(poses.map((r) => r.pose)).toEqual(['side']);
  });
});

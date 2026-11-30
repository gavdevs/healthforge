// Scripted P4 verification (card AC1 + AC4): generates EXIF/XMP/COM-laden
// probe JPEGs (byte-visible needles — a real EXIF APP1 with Orientation 6
// and a fake GPS reading in ImageDescription), uploads three poses for one
// date over the app's real multipart route, sets a waist tape metric over
// tRPC, then reads the STORED files back and proves the ingest stripped
// every metadata channel, made the thumbnails, and round-tripped the rows.
//
//   pnpm --dir apps/api exec tsx ../../scripts/upload-progress-photos.ts \
//        [base-url] [photos-dir] [date]
//
// Defaults: http://localhost:3000 · the server's own PHOTOS_DIR resolution
// (./data/photos) · today. WRITES — point it at a scratch instance.
// sharp + the probe builder resolve through apps/api's dependency graph.

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { probesAreGone, splicePrivacyProbe } from '../apps/api/src/features/progress/photoStore';

// sharp resolves through apps/api's dependency graph on purpose — the same
// note as scripts/mcp-push-workout-plan.ts
const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const sharp = (await import(requireFromApi.resolve('sharp'))).default;

const BASE = process.argv[2] ?? 'http://localhost:3000';
const PHOTOS_DIR = process.argv[3] ?? process.env.PHOTOS_DIR ?? './data/photos';
const DATE = process.argv[4] ?? new Date().toISOString().slice(0, 10);

const POSES = [
  { pose: 'front', hex: '#2f7d6f' },
  { pose: 'side', hex: '#e0a458' },
  { pose: 'back', hex: '#c46d5e' },
] as const;

interface Uploaded {
  id: number;
  pose: string;
  path: string;
  thumbPath: string;
}

async function probeJpeg(hex: string): Promise<Buffer> {
  const clean = await sharp({
    create: { width: 200, height: 100, channels: 3, background: hex },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
  // Orientation 6 + a fake GPS reading + the needle, all in one payload
  return splicePrivacyProbe(clean, 6);
}

let failures = 0;
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) {
    console.log(`    ok: ${what}`);
  } else {
    failures += 1;
    console.log(`    FAIL: ${what}${detail !== '' ? ` — ${detail}` : ''}`);
  }
}

async function main(): Promise<void> {
  console.log(`==> target ${BASE} (photos dir: ${PHOTOS_DIR}, date: ${DATE})`);

  console.log('==> upload three poses through the multipart route');
  const uploaded: Uploaded[] = [];
  for (const { pose, hex } of POSES) {
    const form = new FormData();
    form.append('date', DATE);
    form.append('pose', pose);
    form.append(
      'file',
      new File([new Uint8Array(await probeJpeg(hex))], `${pose}.jpg`, { type: 'image/jpeg' }),
    );
    const res = await fetch(`${BASE}/api/progress/photo`, { method: 'POST', body: form });
    if (!res.ok) {
      check(false, `upload ${pose}`, `${res.status}: ${await res.text()}`);
      continue;
    }
    const body = (await res.json()) as Uploaded;
    uploaded.push(body);
    console.log(`    uploaded ${pose} -> ${body.path}`);
  }
  check(uploaded.length === 3, 'three poses stored (201s from the route)');

  console.log('==> waist tape metric over tRPC (AC4)');
  const metricRes = await fetch(`${BASE}/trpc/progress.setMetric`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ date: DATE, metric: 'waist', value: 96.5 }),
  });
  check(metricRes.ok, 'setMetric answered 200', metricRes.ok ? '' : String(metricRes.status));
  const metricBody = (await metricRes.json()) as {
    result?: { data?: { value: number; unit: string } };
  };
  check(metricBody.result?.data?.value === 96.5, 'the API echoes waist 96.5 cm');

  console.log('==> the list payload carries the entry (timeline round-trip)');
  const listRes = await fetch(`${BASE}/trpc/progress.list`);
  const listBody = (await listRes.json()) as {
    result?: {
      data?: Array<{
        date: string;
        photos: Array<{ pose: string; path: string; thumbPath: string }>;
        metrics: Array<{ metric: string; value: number; unit: string }>;
      }>;
    };
  };
  const entry = listBody.result?.data?.find((e) => e.date === DATE);
  check(entry !== undefined, 'the dated entry is in the list');
  check(entry?.photos.length === 3, 'the entry shows all three poses');
  check(
    entry?.metrics.some((m) => m.metric === 'waist' && m.value === 96.5 && m.unit === 'cm') ===
      true,
    'waist 96.5 cm rides beside the photos',
  );

  console.log('==> read the stored files: EXIF-free, upright, thumbnails on disk');
  for (const photo of uploaded) {
    const fullPath = join(PHOTOS_DIR, photo.path);
    const thumbPath = join(PHOTOS_DIR, photo.thumbPath);
    check(existsSync(fullPath), `${photo.pose}: full file on disk`, fullPath);
    check(existsSync(thumbPath), `${photo.pose}: thumbnail on disk`, thumbPath);

    const full = readFileSync(fullPath);
    const probeScan = probesAreGone(full);
    check(
      probeScan.ok,
      `${photo.pose}: no EXIF/XMP/COM bytes in the stored file`,
      probeScan.found.join(' | '),
    );

    const meta = await sharp(full).metadata();
    check(meta.exif === undefined, `${photo.pose}: decoded metadata carries no EXIF block`);
    check(meta.orientation === undefined, `${photo.pose}: no orientation flag (it was baked in)`);
    check(
      meta.width === 100 && meta.height === 200,
      `${photo.pose}: orientation baked — 200x100 became ${meta.width}x${meta.height}`,
    );

    const thumb = readFileSync(thumbPath);
    const thumbScan = probesAreGone(thumb);
    check(thumbScan.ok, `${photo.pose}: thumbnail is clean too`, thumbScan.found.join(' | '));
    const thumbMeta = await sharp(thumb).metadata();
    check(
      thumbMeta.width !== undefined &&
        thumbMeta.width <= 300 &&
        thumbMeta.height !== undefined &&
        thumbMeta.height <= 300,
      `${photo.pose}: thumbnail edge capped (${thumbMeta.width}x${thumbMeta.height})`,
    );
  }

  console.log('==> the media route serves the local files');
  for (const photo of uploaded) {
    const res = await fetch(`${BASE}/media/photos/${photo.path}`);
    check(
      res.ok && res.headers.get('content-type') === 'image/jpeg',
      `${photo.pose}: served from /media/photos`,
    );
  }
  const traversal = await fetch(`${BASE}/media/photos/${encodeURIComponent('../../etc/passwd')}`);
  check(traversal.status === 404, 'traversal names 404');

  if (failures > 0) {
    console.log(`\n${failures} check(s) FAILED`);
    process.exit(1);
  }
  console.log(`\nAll checks passed — three poses + waist metric landed EXIF-free for ${DATE}`);
}

await main();

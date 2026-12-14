#!/usr/bin/env node
// fetch-demo-media.mjs — Phase 5A.1: the demo media pack.
//
// Downloads the demo videos and thumbnails the catalogue points at
// (docs/research/harambe-catalogue/exercises.json) into HEALTHFORGE_MEDIA_DIR
// (default ~/.local/share/healthforge/media/demos), outside the repo by
// construction, and writes manifest.json beside them.
//
// The files are Harambe System's copyrighted material. They are fetched for
// the owner's personal offline use only: never committed, never redistributed,
// never served outside the owner's own instances. Read
// docs/research/harambe-media-policy.md before running this.
//
//   node apps/api/scripts/fetch-demo-media.mjs --dry-run      # HEAD only: count + bytes
//   node apps/api/scripts/fetch-demo-media.mjs                # the real run
//   node apps/api/scripts/fetch-demo-media.mjs --limit 2      # smoke: the first two files
//
// Resumable: a file whose on-disk size already matches the manifest (or the
// CDN's Content-Length) is skipped, so a re-run only fetches what is missing.
// A file is written to `<name>.part` and renamed only after its size is
// verified, so an interrupted download can never masquerade as a complete one.
// Non-zero exit if any file fails.

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const CATALOGUE = join(REPO_ROOT, 'docs/research/harambe-catalogue/exercises.json');
const MEDIA_DIR_ENV = 'HEALTHFORGE_MEDIA_DIR';
/** One request per second: this is someone else's CDN, not ours. */
const DELAY_MS = 1000;
/** The CDN drops a connection now and then (ETIMEDOUT, socket hang up): retry. */
const RETRY_DELAYS_MS = [2000, 5000];
const USER_AGENT =
  'healthforge-demo-archive/1.0 (owner personal offline copy; +https://github.com/gavdevs/healthforge)';

const KINDS = [
  { kind: 'video', urlField: 'video_url', ext: 'mp4' },
  { kind: 'thumb', urlField: 'thumb_url', ext: 'jpg' },
];

// ---------------------------------------------------------------------------
// plan
// ---------------------------------------------------------------------------

/**
 * A card's slug, made unique. The catalogue's `id` repeats (58 cards, 51 ids),
 * so the second and third card of an id get `-2` / `-3` — the slug is the
 * media filename, and two different videos must never share one.
 */
function cardSlug(id, used) {
  const base = String(id);
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

/**
 * One entry per unique URL. Two cards that point at the same bytes share one
 * file: the first card owns the slug, the later ones are recorded as aliases so
 * the route can still answer for their slug without a second copy on disk.
 */
export function buildPlan(rows) {
  const usedSlugs = new Set();
  const byUrl = new Map();
  const entries = [];
  rows.forEach((row, index) => {
    const slug = cardSlug(row.id, usedSlugs);
    for (const { kind, urlField, ext } of KINDS) {
      const url = row[urlField];
      if (typeof url !== 'string' || url.trim() === '') continue;
      const existing = byUrl.get(url);
      if (existing !== undefined) {
        if (!existing.aliases.includes(slug)) existing.aliases.push(slug);
        continue;
      }
      const entry = {
        slug,
        kind,
        ext,
        source_url: url,
        exercise_id: row.id,
        catalogue_index: index,
        aliases: [],
      };
      byUrl.set(url, entry);
      entries.push(entry);
    }
  });
  return entries;
}

// ---------------------------------------------------------------------------
// manifest
// ---------------------------------------------------------------------------

/** The one name a file has on disk — a slug alone is shared by its mp4 and its jpg. */
export const fileNameOf = (entry) => `${entry.slug}.${entry.ext ?? 'mp4'}`;

export function formatManifest(entries) {
  return `${JSON.stringify(
    [...entries].sort((a, b) => fileNameOf(a).localeCompare(fileNameOf(b))),
    null,
    2,
  )}\n`;
}

/** Existing entries keyed by filename, so a re-run can skip what is already there. */
async function readExistingManifest(dir) {
  try {
    const parsed = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    const byFile = new Map();
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (entry && typeof entry.slug === 'string') byFile.set(fileNameOf(entry), entry);
      }
    }
    return byFile;
  } catch {
    return new Map();
  }
}

// ---------------------------------------------------------------------------
// http
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

class HttpError extends Error {
  constructor(message, retryable) {
    super(message);
    this.retryable = retryable;
  }
}

function request(url, init = {}) {
  return fetch(url, { ...init, headers: { 'user-agent': USER_AGENT, ...init.headers } });
}

/** A network-level failure is almost always transient on a CDN: retry it. */
async function withRetry(label, attemptFn) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await attemptFn();
    } catch (error) {
      const retryable = error instanceof HttpError ? error.retryable : true;
      const delay = RETRY_DELAYS_MS[attempt];
      if (!retryable || delay === undefined) throw error;
      // the cause carries the useful half of a bare "fetch failed"
      const cause = error.cause?.code ?? error.cause?.message;
      const detail = typeof cause === 'string' && cause !== '' ? ` (${cause})` : '';
      console.log(
        `  ${label}  retry ${attempt + 1}/${RETRY_DELAYS_MS.length} in ${delay} ms: ${error.message}${detail}`,
      );
      await sleep(delay);
    }
  }
}

async function headSize(url) {
  const res = await request(url, { method: 'HEAD', redirect: 'follow' });
  if (!res.ok) {
    throw new HttpError(
      `HEAD ${res.status} ${res.statusText}`,
      res.status === 429 || res.status >= 500,
    );
  }
  const length = res.headers.get('content-length');
  const bytes = length === null ? Number.NaN : Number.parseInt(length, 10);
  if (!Number.isFinite(bytes)) throw new HttpError('HEAD carried no content-length', true);
  return bytes;
}

async function downloadTo(url, target, expected) {
  const res = await request(url, { redirect: 'follow' });
  if (!res.ok || res.body === null) {
    throw new HttpError(
      `GET ${res.status} ${res.statusText}`,
      res.status === 429 || res.status >= 500,
    );
  }
  const part = `${target}.part`;
  const hash = createHash('sha256');
  let bytes = 0;
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    bytes += chunk.length;
    hash.update(chunk);
  });
  await pipeline(body, createWriteStream(part));
  if (Number.isFinite(expected) && expected > 0 && bytes !== expected) {
    await rm(part, { force: true });
    throw new HttpError(`size mismatch: got ${bytes} B, the CDN announced ${expected} B`, true);
  }
  await rename(part, target);
  return { bytes, sha256: hash.digest('hex') };
}

async function fileSize(path) {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

async function hashFile(path) {
  const hash = createHash('sha256');
  hash.update(await readFile(path));
  return hash.digest('hex');
}

// ---------------------------------------------------------------------------
// cli
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const opts = {
    dryRun: false,
    verbose: false,
    limit: Number.POSITIVE_INFINITY,
    dir:
      process.env[MEDIA_DIR_ENV]?.trim() || join(homedir(), '.local/share/healthforge/media/demos'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--verbose' || arg === '-v') opts.verbose = true;
    else if (arg === '--limit') {
      const value = Number.parseInt(argv[i + 1] ?? '', 10);
      if (!Number.isInteger(value) || value < 1)
        throw new Error('--limit needs a positive integer');
      opts.limit = value;
      i += 1;
    } else if (arg === '--dir') {
      const value = argv[i + 1];
      if (value === undefined || value.trim() === '') throw new Error('--dir needs a path');
      opts.dir = value;
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

/** The pack never lands inside the repository — that is the whole point. */
export function assertOutsideRepo(dir, repoRoot = REPO_ROOT) {
  const target = resolve(dir);
  const root = resolve(repoRoot);
  if (target === root || target.startsWith(`${root}${sep}`)) {
    throw new Error(
      `refusing to write into the repository: ${target} (set ${MEDIA_DIR_ENV} or --dir)`,
    );
  }
  return target;
}

const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

function summarise(rows) {
  const lines = [];
  for (const { kind } of KINDS) {
    const mine = rows.filter((row) => row.kind === kind);
    const bytes = mine.reduce((sum, row) => sum + (row.bytes ?? 0), 0);
    if (mine.length > 0)
      lines.push(`  ${kind}s: ${mine.length} file(s), ${bytes} B (${mib(bytes)})`);
  }
  const totalBytes = rows.reduce((sum, row) => sum + (row.bytes ?? 0), 0);
  lines.push(`  total: ${rows.length} file(s), ${totalBytes} B (${mib(totalBytes)})`);
  return lines.join('\n');
}

async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    console.error(`fetch-demo-media: ${error.message}`);
    return 2;
  }
  if (opts.help) {
    console.log(
      [
        'usage: node apps/api/scripts/fetch-demo-media.mjs [--dry-run] [--limit N] [--dir PATH] [-v]',
        '',
        `  ${MEDIA_DIR_ENV}   where the pack lives (default ~/.local/share/healthforge/media/demos)`,
        '  --dry-run     HEAD every URL, print the count and bytes, write nothing',
        '  --limit N     fetch at most N files (smoke test)',
        '  --dir PATH    override the media dir for this run',
        '  -v, --verbose one line per file',
      ].join('\n'),
    );
    return 0;
  }

  let dir;
  try {
    dir = assertOutsideRepo(opts.dir);
  } catch (error) {
    console.error(`fetch-demo-media: ${error.message}`);
    return 2;
  }

  let rows;
  try {
    rows = JSON.parse(await readFile(CATALOGUE, 'utf8'));
  } catch (error) {
    console.error(`fetch-demo-media: cannot read the catalogue at ${CATALOGUE}: ${error.message}`);
    return 2;
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    console.error(`fetch-demo-media: the catalogue at ${CATALOGUE} carries no rows`);
    return 2;
  }

  const plan = buildPlan(rows).slice(0, Number.isFinite(opts.limit) ? opts.limit : undefined);
  console.log(
    `demo media pack → ${dir}\n  ${rows.length} catalogue cards → ${plan.length} file(s)${
      opts.dryRun ? ' (dry run: HEAD only, nothing written)' : ''
    }`,
  );

  // a real run needs the pack dir before the first `.part` file, not at the end
  if (!opts.dryRun) await mkdir(dir, { recursive: true });
  const existing = await readExistingManifest(dir);
  const results = [];
  const failures = [];
  let first = true;

  for (const entry of plan) {
    if (!first) await sleep(DELAY_MS);
    first = false;
    const filename = `${entry.slug}.${entry.ext}`;
    const target = join(dir, filename);
    const known = existing.get(filename);
    let bytes = Number(known?.bytes);
    try {
      if (opts.dryRun) {
        const remote = await withRetry(filename, () => headSize(entry.source_url));
        bytes = remote;
        results.push({ ...entry, bytes });
        if (opts.verbose) console.log(`  ${filename}  ${remote} B (${mib(remote)})`);
        continue;
      }

      const onDisk = await fileSize(target);
      const expected =
        Number.isFinite(bytes) && bytes > 0
          ? bytes
          : await withRetry(filename, () => headSize(entry.source_url));
      if (onDisk !== null && onDisk === expected) {
        const sha256 =
          typeof known?.sha256 === 'string' && known.sha256.length === 64
            ? known.sha256
            : await hashFile(target);
        results.push({ ...entry, bytes: onDisk, sha256, skipped: true });
        if (opts.verbose) console.log(`  ${filename}  ${onDisk} B — already there, skipped`);
        continue;
      }

      if (onDisk !== null)
        console.log(`  ${filename}  size ${onDisk} B ≠ ${expected} B — refetching`);
      const fetched = await withRetry(filename, () =>
        downloadTo(entry.source_url, target, expected),
      );
      results.push({ ...entry, bytes: fetched.bytes, sha256: fetched.sha256 });
      console.log(`  ${filename}  ${fetched.bytes} B (${mib(fetched.bytes)})`);
    } catch (error) {
      failures.push({ file: filename, url: entry.source_url, error: error.message });
      console.error(`  ${filename}  FAILED: ${error.message}`);
    }
  }

  console.log(`\n${opts.dryRun ? 'plan' : 'fetched'}:\n${summarise(results)}`);
  if (failures.length > 0) {
    console.error(`\n${failures.length} file(s) failed:`);
    for (const failure of failures) console.error(`  ${failure.file}: ${failure.error}`);
  }

  if (opts.dryRun) return failures.length === 0 ? 0 : 1;

  await mkdir(dir, { recursive: true });
  const kept = results.map(({ skipped, ...entry }) => ({
    slug: entry.slug,
    kind: entry.kind,
    ext: entry.ext,
    sha256: entry.sha256,
    bytes: entry.bytes,
    source_url: entry.source_url,
    fetched_at: new Date().toISOString(),
    exercise_id: entry.exercise_id,
    catalogue_index: entry.catalogue_index,
    aliases: entry.aliases,
  }));
  // a --limit run must not drop the rest of an existing manifest: merge back
  // every entry whose file is still on disk
  if (Number.isFinite(opts.limit)) {
    const named = new Set(kept.map((entry) => fileNameOf(entry)));
    for (const [file, entry] of existing) {
      if (named.has(file) || (await fileSize(join(dir, file))) === null) continue;
      kept.push(entry);
    }
  }
  await writeFile(join(dir, 'manifest.json'), formatManifest(kept));
  console.log(
    `manifest: ${join(dir, 'manifest.json')} (${kept.length} entr${kept.length === 1 ? 'y' : 'ies'})`,
  );
  return failures.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await main(process.argv.slice(2));
  process.exit(code);
}

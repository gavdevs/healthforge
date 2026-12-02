import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

import type { PackArtifactKey, PackManifest } from '@healthforge/shared/schemas';
import { PackManifestSchema } from '@healthforge/shared/schemas';

import { PACK_MANIFEST_FILE } from './bundled-loader';

// P14: pull the current `food-index` release from GitHub and swap it under the
// packs dir atomically. Every file is verified against the release manifest
// (sha256 + byte size) before a single rename; any failure aborts with the
// previous packs untouched. Runs on the host at deploy (or on demand) — never
// in CI test jobs.

export const DEFAULT_RELEASE_BASE =
  'https://github.com/gavdevs/healthforge/releases/download/food-index';
export const DEFAULT_RELEASE_MANIFEST_URL = `${DEFAULT_RELEASE_BASE}/${PACK_MANIFEST_FILE}`;

export interface UpdatePacksOptions {
  dir?: string;
  manifestUrl?: string;
  /** asset URL prefix; defaults to the manifest URL's directory */
  assetBase?: string;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

export interface UpdatePacksResult {
  updated: boolean;
  builtAt: string | null;
  artifacts: Array<{ key: PackArtifactKey; file: string; bytes: number; rows: number }>;
}

function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function fetchBytes(fetchImpl: typeof fetch, url: string): Promise<Buffer> {
  const res = await fetchImpl(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`GET ${url} failed: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Download, verify, then swap. Temp files land beside the live ones (same
 * filesystem, so rename is atomic); the manifest is written last, after both
 * artifacts are in place — a crash mid-swap leaves the old manifest in force.
 */
export async function updatePacks(opts: UpdatePacksOptions = {}): Promise<UpdatePacksResult> {
  const dir = opts.dir ?? process.env.PACKS_DIR ?? './data/packs';
  const manifestUrl =
    opts.manifestUrl ?? process.env.PACK_MANIFEST_URL ?? DEFAULT_RELEASE_MANIFEST_URL;
  const assetBase = opts.assetBase ?? manifestUrl.slice(0, manifestUrl.lastIndexOf('/'));
  const fetchImpl = opts.fetchImpl ?? fetch;
  const log = opts.log ?? ((line: string) => console.log(line));

  const manifestRaw = await fetchBytes(fetchImpl, manifestUrl);
  const manifest = PackManifestSchema.parse(JSON.parse(manifestRaw.toString('utf8')));

  // digests prove integrity, not usefulness: a release cut from a broken build
  // can be perfectly consistent and still carry 0 rows, which would silently
  // empty the offline layer. Refuse it and keep the previous packs.
  for (const key of ['foodIndex', 'gtins'] as const) {
    const art = manifest.artifacts[key];
    if (art.rows <= 0) {
      throw new Error(`refusing the swap: ${art.file} claims 0 rows — previous packs left intact`);
    }
  }

  const downloads = new Map<PackArtifactKey, Buffer>();
  for (const key of ['foodIndex', 'gtins'] as const) {
    const art = manifest.artifacts[key];
    const bytes = await fetchBytes(fetchImpl, `${assetBase}/${art.file}`);
    if (bytes.byteLength !== art.bytes || sha256Of(bytes) !== art.sha256) {
      throw new Error(
        `refusing the swap: ${art.file} failed verification (expected ${art.sha256}/${art.bytes} bytes, got ${sha256Of(bytes)}/${bytes.byteLength}) — previous packs left intact`,
      );
    }
    downloads.set(key, bytes);
  }

  mkdirSync(dir, { recursive: true });
  // The schema already rejects separators in `file`; assert it again at the one
  // place a rename turns that name into a path — a swap outside the packs dir
  // is data loss, not a bad download.
  const root = resolve(dir);
  for (const key of ['foodIndex', 'gtins'] as const) {
    const target = resolve(dir, manifest.artifacts[key].file);
    if (!target.startsWith(`${root}${sep}`)) {
      throw new Error(
        `refusing the swap: ${manifest.artifacts[key].file} resolves outside the packs dir — previous packs left intact`,
      );
    }
  }
  const staged: Array<{ key: PackArtifactKey; temp: string; final: string }> = [];
  try {
    for (const key of ['foodIndex', 'gtins'] as const) {
      const art = manifest.artifacts[key];
      const payload = downloads.get(key);
      if (payload === undefined) throw new Error(`no download for ${key}`);
      const temp = join(dir, `.${art.file}.next`);
      writeFileSync(temp, payload);
      staged.push({ key, temp, final: join(dir, art.file) });
    }
    const manifestTemp = join(dir, `.${PACK_MANIFEST_FILE}.next`);
    writeFileSync(manifestTemp, manifestRaw);
    // artifacts first, manifest last: the loader never sees a new manifest
    // pointing at a half-written artifact
    for (const s of staged) renameSync(s.temp, s.final);
    renameSync(manifestTemp, join(dir, PACK_MANIFEST_FILE));
  } catch (error) {
    for (const s of staged) rmSync(s.temp, { force: true });
    rmSync(join(dir, `.${PACK_MANIFEST_FILE}.next`), { force: true });
    throw error;
  }

  const artifacts = (['foodIndex', 'gtins'] as const).map((key) => ({
    key,
    file: manifest.artifacts[key].file,
    bytes: manifest.artifacts[key].bytes,
    rows: manifest.artifacts[key].rows,
  }));
  log(
    `update-packs: swapped in the ${manifest.builtAt} release (${artifacts.map((a) => `${a.file} ${a.rows} rows`).join(', ')})`,
  );
  return { updated: true, builtAt: manifest.builtAt, artifacts };
}

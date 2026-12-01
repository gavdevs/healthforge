import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import type {
  PackArtifact,
  PackArtifactKey,
  PackArtifactStatus,
  PackBarcodeHit,
  PackManifest,
  PackStatus,
} from '@healthforge/shared/schemas';
import { PackManifestSchema } from '@healthforge/shared/schemas';
import type { MicroVector, Per100gValues } from '@healthforge/shared/utils';
import Database from 'better-sqlite3';

import { toGtin13 } from '../foodapi/fatsecret';
import { tokenizeQuery } from './fts';

// P14: the bundled offline food layer. Two read-only, USDA-derived SQLite
// artifacts (gzipped, digest-verified against their manifest) are opened
// in-process at boot. Nothing here touches the network, and every failure is
// an honest degradation: one log line, then exactly the pre-P14 behavior.

export const DEFAULT_PACKS_DIR = './data/packs';
export const PACK_MANIFEST_FILE = 'pack-manifest.json';

/** A food row answered by the bundled catalog — live-row shape, no DB id. */
export interface BundledFood {
  fdcId: string;
  name: string;
  brand: string | null;
  provenance: 'lab';
  nutrientCount: number;
  per100g: Per100gValues;
  micros: MicroVector;
  portions: Array<{ name: string; grams: number }>;
}

export interface BundledGtins {
  /** canonical lookup: exact digits or the GTIN-13 padding both match */
  lookup(barcode: string): PackBarcodeHit | null;
  rows: number;
}

export interface BundledPacks {
  status: PackStatus;
  /** bundled catalog search — zero network, empty when the layer is absent */
  search(query: string, limit: number): BundledFood[];
  /** one bundled food by USDA fdcId (cache-on-selection's offline source) */
  detail(fdcId: string): BundledFood | null;
  /** the barcode pack, or null when missing/unverified */
  gtins: BundledGtins | null;
  close(): void;
}

export interface LoadBundledPacksOptions {
  dir?: string;
  /** one line per artifact state; defaults to console.warn */
  log?: (line: string) => void;
}

/** One process-wide line for an entirely absent optional layer (test noise). */
let missingLayerLogged = false;

function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function readManifest(dir: string): PackManifest | null {
  const path = join(dir, PACK_MANIFEST_FILE);
  try {
    return PackManifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return null;
  }
}

interface OpenedArtifact {
  db: Database.Database | null;
  status: PackArtifactStatus;
  tempPath: string | null;
}

function missingStatus(
  key: PackArtifactKey,
  file: string | null,
  reason: string,
  manifest: PackManifest | null,
): PackArtifactStatus {
  const art = manifest?.artifacts[key];
  return {
    key,
    file,
    state: file === null ? 'missing' : 'corrupt',
    reason,
    builtAt: manifest?.builtAt ?? null,
    datasets: manifest?.datasets[key] ?? [],
    rows: art?.rows ?? null,
    bytes: art?.bytes ?? null,
  };
}

/**
 * Verify one artifact: file present, byte size and sha256 exactly as the
 * manifest says. A verified artifact is decompressed to a private temp file
 * and opened read-only; the temp file dies with the loader.
 */
function openArtifact(
  dir: string,
  key: PackArtifactKey,
  manifest: PackManifest,
  log: (line: string) => void,
): OpenedArtifact {
  const art: PackArtifact = manifest.artifacts[key];
  const path = join(dir, art.file);
  if (!existsSync(path)) {
    log(`offline food layer: ${art.file} is absent — the bundled ${key} layer is off`);
    return {
      db: null,
      status: missingStatus(key, art.file, 'file is absent', manifest),
      tempPath: null,
    };
  }
  let compressed: Buffer;
  try {
    compressed = readFileSync(path);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log(`offline food layer: ${art.file} could not be read (${reason}) — bundled ${key} layer off`);
    return { db: null, status: missingStatus(key, art.file, reason, manifest), tempPath: null };
  }
  if (compressed.byteLength !== art.bytes || sha256Of(compressed) !== art.sha256) {
    const reason = `digest mismatch — expected ${art.sha256} / ${art.bytes} bytes`;
    log(
      `offline food layer: ${art.file} does not match its manifest (${reason}) — bundled ${key} layer off`,
    );
    return { db: null, status: missingStatus(key, art.file, reason, manifest), tempPath: null };
  }
  let sqliteBytes: Buffer;
  try {
    sqliteBytes = gunzipSync(compressed);
  } catch (error) {
    const reason = `not a gzip artifact (${error instanceof Error ? error.message : String(error)})`;
    log(`offline food layer: ${art.file} is corrupt (${reason}) — bundled ${key} layer off`);
    return { db: null, status: missingStatus(key, art.file, reason, manifest), tempPath: null };
  }
  const tempDir = mkdtempSync(join(tmpdir(), 'healthforge-pack-'));
  const tempPath = join(tempDir, `${key}.sqlite`);
  writeFileSync(tempPath, sqliteBytes);
  try {
    const db = new Database(tempPath, { readonly: true, fileMustExist: true });
    return { db, status: { ...servingStatus(key, manifest), reason: null }, tempPath };
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true });
    const reason = `not a SQLite artifact (${error instanceof Error ? error.message : String(error)})`;
    log(`offline food layer: ${art.file} is corrupt (${reason}) — bundled ${key} layer off`);
    return { db: null, status: missingStatus(key, art.file, reason, manifest), tempPath: null };
  }
}

function servingStatus(key: PackArtifactKey, manifest: PackManifest): PackArtifactStatus {
  const art = manifest.artifacts[key];
  return {
    key,
    file: art.file,
    state: 'serving',
    reason: null,
    builtAt: manifest.builtAt,
    datasets: manifest.datasets[key],
    rows: art.rows,
    bytes: art.bytes,
  };
}

/** Freshness is visible, never enforced: a verified old artifact keeps serving. */
const STALE_AFTER_DAYS = 90;

function staleLine(key: PackArtifactKey, manifest: PackManifest): string | null {
  const built = Date.parse(manifest.builtAt);
  if (!Number.isFinite(built)) return null;
  const ageDays = Math.floor((Date.now() - built) / 86_400_000);
  if (ageDays <= STALE_AFTER_DAYS) return null;
  const versions = manifest.datasets[key].map((d) => `${d.name} ${d.version}`).join(', ');
  return `offline food layer: bundled ${key} was built ${ageDays} days ago (${manifest.builtAt}${versions ? `; ${versions}` : ''}) — still serving; age is freshness, not correctness`;
}

const SEARCH_SQL = `
  SELECT f.* FROM foods_fts ft JOIN foods f ON f.rowid = ft.rowid
  WHERE foods_fts MATCH ?
  ORDER BY bm25(foods_fts, 10.0, 3.0, 1.0)
  LIMIT ?`;

const TRIGRAM_SQL = `
  SELECT f.* FROM foods_trigram ft JOIN foods f ON f.rowid = ft.rowid
  WHERE foods_trigram MATCH ?
  ORDER BY bm25(foods_trigram)
  LIMIT ?`;

interface RawBundledRow {
  fdc_id: number;
  name: string;
  brand: string | null;
  provenance: string;
  nutrient_count: number;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  sugar_g: number | null;
  sodium_mg: number | null;
  micros: string;
  portions: string;
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toBundledFood(row: RawBundledRow): BundledFood {
  return {
    fdcId: String(row.fdc_id),
    name: row.name,
    brand: row.brand,
    provenance: 'lab',
    nutrientCount: row.nutrient_count,
    per100g: {
      kcal: row.kcal,
      proteinG: row.protein_g,
      carbsG: row.carbs_g,
      fatG: row.fat_g,
      fiberG: row.fiber_g,
      sugarG: row.sugar_g,
      sodiumMg: row.sodium_mg,
    },
    micros: parseJson<MicroVector>(row.micros, {}),
    portions: parseJson<Array<{ name: string; grams: number }>>(row.portions, []),
  };
}

export function loadBundledPacks(opts: LoadBundledPacksOptions = {}): BundledPacks {
  const dir = opts.dir ?? process.env.PACKS_DIR ?? DEFAULT_PACKS_DIR;
  const log = opts.log ?? ((line: string) => console.warn(line));
  const emptyStatus = (): PackStatus => ({
    foodIndex: missingStatus('foodIndex', null, 'no pack manifest', null),
    gtins: missingStatus('gtins', null, 'no pack manifest', null),
  });

  const manifest = readManifest(dir);
  if (manifest === null) {
    // the layer is optional: one line, once per process, then pre-P14 behavior
    if (!missingLayerLogged) {
      missingLayerLogged = true;
      log(
        `offline food layer: no verified pack manifest in ${dir} — bundled search and barcode pack are off (live search unchanged)`,
      );
    }
    return {
      status: emptyStatus(),
      search: () => [],
      detail: () => null,
      gtins: null,
      close: () => undefined,
    };
  }

  const index = openArtifact(dir, 'foodIndex', manifest, log);
  const gtins = openArtifact(dir, 'gtins', manifest, log);
  for (const key of ['foodIndex', 'gtins'] as const) {
    const line = staleLine(key, manifest);
    if (line !== null) log(line);
  }

  const indexDb = index.db;
  const gtinDb = gtins.db;

  const searchStatement = indexDb?.prepare(SEARCH_SQL);
  const trigramStatement = indexDb?.prepare(TRIGRAM_SQL);
  const detailStatement = indexDb?.prepare('SELECT * FROM foods WHERE fdc_id = ? LIMIT 1');
  const gtinStatement = gtinDb?.prepare(
    'SELECT gtin, name, brand, kcal_per_serving, serving_description FROM gtins WHERE gtin IN (?, ?) LIMIT 1',
  );

  return {
    status: { foodIndex: index.status, gtins: gtins.status },
    search(query: string, limit: number): BundledFood[] {
      if (searchStatement === undefined || trigramStatement === undefined) return [];
      const tokens = tokenizeQuery(query);
      if (tokens.length === 0) return [];
      const seen = new Set<number>();
      const out: BundledFood[] = [];
      const push = (rows: RawBundledRow[]): void => {
        for (const row of rows) {
          if (seen.has(row.fdc_id)) continue;
          seen.add(row.fdc_id);
          out.push(toBundledFood(row));
          if (out.length >= limit) return;
        }
      };
      const prefix = tokens.map((t) => `${t}*`).join(' ');
      push(searchStatement.all(prefix, limit) as RawBundledRow[]);
      if (out.length < limit) {
        const trigramTokens = tokens.filter((t) => t.length >= 3);
        if (trigramTokens.length > 0) {
          push(trigramStatement.all(trigramTokens.join(' '), limit * 2) as RawBundledRow[]);
        }
      }
      return out.slice(0, limit);
    },
    detail(fdcId: string): BundledFood | null {
      if (detailStatement === undefined) return null;
      const row = detailStatement.get(fdcId) as RawBundledRow | undefined;
      return row === undefined ? null : toBundledFood(row);
    },
    gtins:
      gtinStatement === undefined
        ? null
        : {
            rows: manifest.artifacts.gtins.rows,
            lookup(barcode: string): PackBarcodeHit | null {
              const digits = barcode.replace(/\D/g, '');
              if (digits.length === 0) return null;
              const padded = toGtin13(digits) ?? digits;
              const row = gtinStatement.get(digits, padded) as
                | {
                    gtin: string;
                    name: string;
                    brand: string | null;
                    kcal_per_serving: number;
                    serving_description: string;
                  }
                | undefined;
              if (row === undefined) return null;
              return {
                barcode: row.gtin,
                name: row.name,
                brand: row.brand,
                kcalPerServing: row.kcal_per_serving,
                servingDescription: row.serving_description,
              };
            },
          },
    close(): void {
      indexDb?.close();
      gtinDb?.close();
      for (const temp of [index.tempPath, gtins.tempPath]) {
        if (temp !== null) rmSync(dirname(temp), { recursive: true, force: true });
      }
    },
  };
}

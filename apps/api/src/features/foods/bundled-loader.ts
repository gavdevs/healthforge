import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import type {
  PackArtifact,
  PackArtifactKey,
  PackArtifactStatus,
  PackBarcodeHit,
  PackManifest,
  PackStatus,
} from '@healthforge/shared/schemas';
import { PackBarcodeHitSchema, PackManifestSchema } from '@healthforge/shared/schemas';
import type { MicroVector, Per100gValues } from '@healthforge/shared/utils';
import Database from 'better-sqlite3';

import { toGtin13 } from '../foodapi/fatsecret';
import { tokenizeQuery } from './fts';

// P14: the bundled offline food layer. Two read-only, USDA-derived SQLite
// artifacts (gzipped, digest-verified against their manifest) are opened
// in-process at boot. Nothing here touches the network, and every failure is
// an honest degradation: one log line, then exactly the pre-P14 behavior.
//
// Digest verification proves the bytes are the ones the manifest names — not
// that they hold the schema this loader expects. A bad release can therefore
// carry a digested file with renamed tables; the statements below are prepared
// eagerly inside a try/catch so that case degrades like any other corruption
// instead of taking the server down.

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
  /** the artifact's own FTS text (common names, descriptions, brand) */
  searchText: string;
}

export interface BundledGtins {
  /** canonical lookup: exact digits or the GTIN-13 padding both match */
  lookup(barcode: string): PackBarcodeHit | null;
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

/**
 * Resolve the configured packs dir. A relative default means "the installed
 * app's data dir": in dev the server runs from `apps/api`, so `./data/packs`
 * must mean the repo root's. Walk up to the workspace root when it is there,
 * and fall back to cwd in a production image (dist at /app, cwd /app).
 */
function resolvePacksDir(configured: string): string {
  if (isAbsolute(configured)) return configured;
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return resolve(dir, configured);
    const parent = dirname(dir);
    if (parent === dir) return resolve(process.cwd(), configured);
    dir = parent;
  }
}

function readManifest(dir: string): PackManifest | null {
  try {
    return PackManifestSchema.parse(
      JSON.parse(readFileSync(join(dir, PACK_MANIFEST_FILE), 'utf8')),
    );
  } catch {
    return null;
  }
}

interface OpenedArtifact {
  db: Database.Database | null;
  status: PackArtifactStatus;
  tempPath: string | null;
}

function fallenStatus(
  key: PackArtifactKey,
  state: 'missing' | 'corrupt',
  reason: string,
  manifest: PackManifest | null,
): PackArtifactStatus {
  const art = manifest?.artifacts[key];
  return {
    key,
    file: art?.file ?? null,
    state,
    reason,
    builtAt: manifest?.builtAt ?? null,
    datasets: manifest?.datasets[key] ?? [],
    rows: art?.rows ?? null,
    bytes: art?.bytes ?? null,
  };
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
  const off = (state: 'missing' | 'corrupt', reason: string): OpenedArtifact => {
    log(
      `offline food layer: ${art.file} is ${state} (${reason}) — the bundled ${key} layer is off`,
    );
    return { db: null, status: fallenStatus(key, state, reason, manifest), tempPath: null };
  };

  if (!existsSync(path)) return off('missing', 'file is absent');
  let compressed: Buffer;
  try {
    compressed = readFileSync(path);
  } catch (error) {
    return off('corrupt', error instanceof Error ? error.message : String(error));
  }
  if (
    compressed.byteLength !== art.bytes ||
    createHash('sha256').update(compressed).digest('hex') !== art.sha256
  ) {
    return off('corrupt', `digest mismatch — expected ${art.sha256} / ${art.bytes} bytes`);
  }
  let sqliteBytes: Buffer;
  try {
    sqliteBytes = gunzipSync(compressed);
  } catch (error) {
    return off('corrupt', `not gzip (${error instanceof Error ? error.message : String(error)})`);
  }
  const tempDir = mkdtempSync(join(tmpdir(), 'healthforge-pack-'));
  const tempPath = join(tempDir, `${key}.sqlite`);
  writeFileSync(tempPath, sqliteBytes);
  try {
    const db = new Database(tempPath, { readonly: true, fileMustExist: true });
    return { db, status: servingStatus(key, manifest), tempPath };
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true });
    return off(
      'corrupt',
      `not a SQLite file (${error instanceof Error ? error.message : String(error)})`,
    );
  }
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

const DETAIL_SQL = 'SELECT * FROM foods WHERE fdc_id = ? LIMIT 1';

const GTIN_SQL =
  'SELECT gtin, name, brand, kcal_per_serving, serving_description FROM gtins WHERE gtin IN (?, ?) LIMIT 1';

interface RawBundledRow {
  fdc_id: number;
  name: string;
  brand: string | null;
  search_text: string;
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
    searchText: row.search_text ?? '',
  };
}

export function loadBundledPacks(opts: LoadBundledPacksOptions = {}): BundledPacks {
  const dir = resolvePacksDir(opts.dir ?? process.env.PACKS_DIR ?? DEFAULT_PACKS_DIR);
  const log = opts.log ?? ((line: string) => console.warn(line));
  const emptyStatus = (): PackStatus => ({
    foodIndex: fallenStatus('foodIndex', 'missing', 'no pack manifest', null),
    gtins: fallenStatus('gtins', 'missing', 'no pack manifest', null),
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

  // A digest-verified file can still hold the wrong schema (a bad release,
  // not tampering). Prepare every statement up front so that case is caught
  // here — one line, layer off — instead of escaping into buildApp().
  let searchStatement: Database.Statement | null = null;
  let trigramStatement: Database.Statement | null = null;
  let detailStatement: Database.Statement | null = null;
  if (index.db !== null) {
    try {
      searchStatement = index.db.prepare(SEARCH_SQL);
      trigramStatement = index.db.prepare(TRIGRAM_SQL);
      detailStatement = index.db.prepare(DETAIL_SQL);
    } catch (error) {
      index.db.close();
      index.db = null;
      const reason = `unexpected schema (${error instanceof Error ? error.message : String(error)})`;
      log(
        `offline food layer: ${index.status.file ?? 'foodIndex'} is corrupt (${reason}) — the bundled foodIndex layer is off`,
      );
      index.status = fallenStatus('foodIndex', 'corrupt', reason, manifest);
    }
  }
  let gtinStatement: Database.Statement | null = null;
  if (gtins.db !== null) {
    try {
      gtinStatement = gtins.db.prepare(GTIN_SQL);
    } catch (error) {
      gtins.db.close();
      gtins.db = null;
      const reason = `unexpected schema (${error instanceof Error ? error.message : String(error)})`;
      log(
        `offline food layer: ${gtins.status.file ?? 'gtins'} is corrupt (${reason}) — the bundled gtins layer is off`,
      );
      gtins.status = fallenStatus('gtins', 'corrupt', reason, manifest);
    }
  }

  // age is only worth mentioning for a layer that actually serves
  for (const [key, status] of [
    ['foodIndex', index.status],
    ['gtins', gtins.status],
  ] as const) {
    if (status.state !== 'serving') continue;
    const line = staleLine(key, manifest);
    if (line !== null) log(line);
  }

  // Per-loader (never module-wide): two instances in one process are two
  // different artifacts, and a shared cache would serve one's rows for the
  // other. The sheet asks the local search and the live merge for the same
  // string on every keystroke, and both need the same bundled rows (the list
  // and the collapse set) — one FTS5 query per keystroke, not two.
  const searchCache = new Map<string, BundledFood[]>();

  return {
    status: { foodIndex: index.status, gtins: gtins.status },
    search(query: string, limit: number): BundledFood[] {
      if (searchStatement === null || trigramStatement === null) return [];
      const key = `${limit}\u0000${query}`;
      const hit = searchCache.get(key);
      if (hit !== undefined) return hit;
      const tokens = tokenizeQuery(query);
      if (tokens.length === 0) return [];
      try {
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
        push(searchStatement.all(tokens.map((t) => `${t}*`).join(' '), limit) as RawBundledRow[]);
        if (out.length < limit) {
          const trigramTokens = tokens.filter((t) => t.length >= 3);
          if (trigramTokens.length > 0) {
            push(trigramStatement.all(trigramTokens.join(' '), limit * 2) as RawBundledRow[]);
          }
        }
        const rows = out.slice(0, limit);
        if (searchCache.size > 64) searchCache.clear();
        searchCache.set(key, rows);
        return rows;
      } catch {
        // a late runtime error degrades to "no bundled row", never a 500
        return [];
      }
    },
    detail(fdcId: string): BundledFood | null {
      if (detailStatement === null) return null;
      try {
        const row = detailStatement.get(fdcId) as RawBundledRow | undefined;
        return row === undefined ? null : toBundledFood(row);
      } catch {
        return null;
      }
    },
    gtins:
      gtinStatement === null
        ? null
        : {
            lookup(barcode: string): PackBarcodeHit | null {
              const digits = barcode.replace(/\D/g, '');
              if (digits.length === 0) return null;
              try {
                const row = gtinStatement.get(digits, toGtin13(digits) ?? digits) as
                  | {
                      gtin: string;
                      name: string;
                      brand: string | null;
                      kcal_per_serving: number;
                      serving_description: string;
                    }
                  | undefined;
                if (row === undefined) return null;
                // validate at the artifact boundary: a malformed pack row is
                // not an answer, it is corruption
                const parsed = PackBarcodeHitSchema.safeParse({
                  barcode: row.gtin,
                  name: row.name,
                  brand: row.brand,
                  kcalPerServing: row.kcal_per_serving,
                  servingDescription: row.serving_description,
                });
                return parsed.success ? parsed.data : null;
              } catch {
                return null;
              }
            },
          },
    close(): void {
      index.db?.close();
      gtins.db?.close();
      for (const temp of [index.tempPath, gtins.tempPath]) {
        if (temp !== null) rmSync(dirname(temp), { recursive: true, force: true });
      }
    },
  };
}

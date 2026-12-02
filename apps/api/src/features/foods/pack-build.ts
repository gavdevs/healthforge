import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { createGunzip, gzipSync } from 'node:zlib';

import type { PackDatasetVersion, PackManifest } from '@healthforge/shared/schemas';
import { PACK_MANIFEST_FORMAT, PACK_MANIFEST_VERSION } from '@healthforge/shared/schemas';
import Database from 'better-sqlite3';
import { toGtin13 } from '../foodapi/fatsecret';
import { foldNutrients, USDA_LAB_DATA_TYPES } from '../foodapi/usda';

// P14: compile the two offline artifacts from USDA FoodData Central bulk
// downloads. Public domain only — FatSecret can never be bundled (Premier
// terms) and Open Food Facts is ODbL (request-time only).
//
// Input: a directory holding the FDC JSON downloads. Each file may be the raw
// array or the download's wrapper object (`FoundationFoods`, `SRLegacyFoods`,
// `SurveyFoods`, `BrandedFoods`). Versions are supplied by the caller (the
// workflow reads them from the downloaded filenames) and land in the manifest.
//
// Output: `food-index.sqlite.gz` (search catalog: Foundation + SR Legacy +
// FNDDS, with FTS5 + trigram tables), `usda-gtins.sqlite.gz` (Branded barcode
// → name, brand, kcal/serving, serving description — nothing else), and the
// committed `pack-manifest.json` naming both digests, sizes, and row counts.

export const FOOD_INDEX_FILE = 'food-index.sqlite.gz';
export const GTINS_FILE = 'usda-gtins.sqlite.gz';
export const DATASET_FILES = {
  foundation: 'foundation.json',
  srLegacy: 'sr-legacy.json',
  fndds: 'fndds.json',
  branded: 'branded.json',
} as const;

export interface UsdaFoodRow {
  fdcId: number;
  description: string;
  dataType?: string | null;
  brandOwner?: string | null;
  brandName?: string | null;
  gtinUpc?: string | null;
  commonNames?: string | null;
  additionalDescriptions?: string | null;
  servingSize?: number | null;
  servingSizeUnit?: string | null;
  householdServingFullText?: string | null;
  foodNutrients?: Array<{
    nutrient: { id: number; name: string; unitName?: string | null };
    amount?: number | null;
  }>;
  foodPortions?: Array<{
    portionDescription?: string | null;
    modifier?: string | null;
    gramWeight?: number | null;
  }>;
}

export interface BuildOptions {
  inputDir: string;
  outDir: string;
  /** dataset name → version (the FDC publication date), written into the manifest */
  datasets?: Partial<Record<'Foundation' | 'SR Legacy' | 'Survey (FNDDS)' | 'Branded', string>>;
  /** fixed clock for deterministic fixtures/tests */
  builtAt?: string;
  log?: (line: string) => void;
}

const WRAPPER_KEYS = ['FoundationFoods', 'SRLegacyFoods', 'SurveyFoods', 'BrandedFoods', 'foods'];

function readError(path: string, error: unknown): Error {
  return new Error(
    `build-food-index: ${path} could not be read (${error instanceof Error ? error.message : String(error)}) — refusing to build an artifact from missing datasets`,
  );
}

/**
 * The dataset's file. Two shapes are accepted:
 *
 * - `<name>.jsonl` — one JSON object per line. This is what the scheduled
 *   workflow produces with `jq -c`. It is the production path: the Branded
 *   document is ~1.5-2 GB, past Node's maximum string length, so the builder
 *   must never hold the document in memory.
 * - `<name>.json` (or `.json.gz`) — a whole JSON document, bare array or FDC
 *   wrapper. Small enough for the committed fixtures and for a hand-run; it is
 *   deliberately bounded (MAX_DOCUMENT_BYTES) so a production-sized file can
 *   never be read this way by accident.
 *
 * `.jsonl` wins when both exist.
 */
const MAX_DOCUMENT_BYTES = 256 << 20;

function datasetPath(inputDir: string, file: string): string {
  const base = file.replace(/\.json$/, '');
  for (const candidate of [`${base}.jsonl`, file, `${file}.gz`]) {
    const full = join(inputDir, candidate);
    if (existsSync(full)) return full;
  }
  return join(inputDir, file); // absent: readDataset names it in the honest error
}

/**
 * Read one USDA dataset into `onRow`, one element at a time. Never holds more
 * than one document line (or one bounded whole-file document).
 *
 * Absent files are NOT "an empty dataset": a build that silently emits a 0-row
 * catalog would publish a plausible-looking artifact that turns the offline
 * layer into "always empty". Partial coverage is a caller decision; a missing
 * file is an error the caller must name.
 */
async function readDataset(path: string, onRow: (row: UsdaFoodRow) => void): Promise<void> {
  if (path.endsWith('.jsonl')) return readJsonLines(path, onRow);
  return readWholeDocument(path, onRow);
}

/** NDJSON: a malformed line is an error, never a skipped row. */
async function readJsonLines(path: string, onRow: (row: UsdaFoodRow) => void): Promise<void> {
  let stream: Readable;
  try {
    stream = createReadStream(path);
  } catch (error) {
    throw readError(path, error);
  }
  const lines = createInterface({ input: stream, crlfDelay: Number.POSITIVE_INFINITY });
  let seen = 0;
  let bytesRead = 0;
  stream.on('data', (b: Buffer) => {
    bytesRead += b.byteLength;
  });
  try {
    for await (const line of lines) {
      const text = line.trim();
      if (text.length === 0) continue;
      seen++;
      onRow(JSON.parse(text) as UsdaFoodRow);
    }
  } catch (error) {
    throw readError(path, error);
  } finally {
    lines.close();
    stream.destroy();
  }
  // An empty file is an empty dataset, not an error: partial coverage is the
  // caller's decision and the aggregate 0-row guard is what refuses a build.
  // (Absence is caught up front; truncation shows as a malformed line.)
  if (seen === 0 && bytesRead === 0) return;
}

/**
 * A whole JSON document, bare array or FDC wrapper — for fixtures and
 * hand-runs only. Bounded: reading a multi-GB document this way is exactly the
 * failure the JSONL path exists to avoid, so it is refused by size.
 */
async function readWholeDocument(path: string, onRow: (row: UsdaFoodRow) => void): Promise<void> {
  let read: Readable;
  try {
    read = createReadStream(path);
  } catch (error) {
    throw readError(path, error);
  }
  const stream = path.endsWith('.gz') ? read.pipe(createGunzip()) : read;
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const data of stream) {
      const buf = typeof data === 'string' ? Buffer.from(data) : (data as Buffer);
      bytes += buf.byteLength;
      if (bytes > MAX_DOCUMENT_BYTES) {
        throw new Error(
          `${path} is larger than ${MAX_DOCUMENT_BYTES} bytes — ship it as .jsonl (one row per line) instead; a whole-file read cannot build a production dataset`,
        );
      }
      chunks.push(buf);
    }
  } catch (error) {
    throw readError(path, error);
  } finally {
    stream.destroy();
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as
    | UsdaFoodRow[]
    | Record<string, unknown>;
  if (Array.isArray(parsed)) {
    for (const row of parsed) onRow(row);
    return;
  }
  for (const key of WRAPPER_KEYS) {
    const value = parsed[key];
    if (Array.isArray(value)) {
      for (const row of value as UsdaFoodRow[]) onRow(row);
      return;
    }
  }
  throw new Error(
    `${path}: unrecognized USDA JSON shape (expected an array or ${WRAPPER_KEYS.join('/')})`,
  );
}

function portionsOf(row: UsdaFoodRow): Array<{ name: string; grams: number }> {
  const out: Array<{ name: string; grams: number }> = [];
  for (const p of row.foodPortions ?? []) {
    const grams = p.gramWeight;
    if (grams === null || grams === undefined || !Number.isFinite(grams) || grams <= 0) continue;
    const name = p.portionDescription ?? p.modifier ?? `${grams} g`;
    if (name.trim().length === 0) continue;
    out.push({ name: name.trim().slice(0, 64), grams });
  }
  const serving = row.servingSize;
  const unit = row.servingSizeUnit?.trim().toLowerCase() ?? '';
  if (
    serving !== null &&
    serving !== undefined &&
    Number.isFinite(serving) &&
    serving > 0 &&
    (unit === 'g' || unit === 'gram' || unit === 'grams')
  ) {
    const household = row.householdServingFullText?.trim();
    out.push({
      name: household && household.length > 0 ? household.slice(0, 64) : 'serving',
      grams: serving,
    });
  }
  return out.slice(0, 20);
}

function searchTextOf(row: UsdaFoodRow): string {
  return [row.commonNames, row.additionalDescriptions, row.brandName, row.brandOwner]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ')
    .slice(0, 400);
}

function searchIndexSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE foods (
      fdc_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      brand TEXT,
      search_text TEXT NOT NULL DEFAULT '',
      provenance TEXT NOT NULL DEFAULT 'lab',
      nutrient_count INTEGER NOT NULL DEFAULT 0,
      kcal REAL, protein_g REAL, carbs_g REAL, fat_g REAL, fiber_g REAL, sugar_g REAL, sodium_mg REAL,
      micros TEXT NOT NULL DEFAULT '{}',
      portions TEXT NOT NULL DEFAULT '[]'
    );
    CREATE VIRTUAL TABLE foods_fts USING fts5(
      name, brand, search_text, tokenize='unicode61 remove_diacritics 2'
    );
    CREATE VIRTUAL TABLE foods_trigram USING fts5(
      name, brand, search_text, tokenize='trigram'
    );
    PRAGMA user_version = 1;
  `);
}

function gtinsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE gtins (
      gtin TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      brand TEXT,
      kcal_per_serving REAL NOT NULL,
      serving_description TEXT NOT NULL
    );
    PRAGMA user_version = 1;
  `);
}

/** kcal per serving, only when the serving has a gram basis we can trust. */
function kcalPerServing(row: UsdaFoodRow): { kcal: number; description: string } | null {
  const energy = (row.foodNutrients ?? []).find(
    (n) => [1008, 2047, 2048].includes(n.nutrient.id) && Number.isFinite(n.amount ?? NaN),
  );
  const kcal100 = energy?.amount ?? null;
  const serving = row.servingSize;
  const unit = row.servingSizeUnit?.trim().toLowerCase() ?? '';
  if (kcal100 === null || serving === null || serving === undefined || !Number.isFinite(serving)) {
    return null;
  }
  if (serving <= 0 || !(unit === 'g' || unit === 'gram' || unit === 'grams')) return null;
  const household = row.householdServingFullText?.trim();
  return {
    kcal: Math.round(kcal100 * (serving / 100) * 10) / 10,
    description: (household && household.length > 0 ? household : `${serving} g`).slice(0, 80),
  };
}

function digestOf(bytes: Buffer): { sha256: string; bytes: number } {
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength };
}

/** The committed manifest both the loader and update-packs consume. */
export function manifestFor(
  artifacts: {
    foodIndex: { rows: number; sha256: string; bytes: number };
    gtins: { rows: number; sha256: string; bytes: number };
  },
  datasets: { foodIndex: PackDatasetVersion[]; gtins: PackDatasetVersion[] },
  builtAt: string,
): PackManifest {
  return {
    format: PACK_MANIFEST_FORMAT,
    version: PACK_MANIFEST_VERSION,
    builtAt,
    datasets,
    artifacts: {
      foodIndex: { file: FOOD_INDEX_FILE, ...artifacts.foodIndex },
      gtins: { file: GTINS_FILE, ...artifacts.gtins },
    },
  };
}

export async function buildFoodIndex(opts: BuildOptions): Promise<PackManifest> {
  const log = opts.log ?? (() => undefined);
  const builtAt = opts.builtAt ?? new Date().toISOString();

  // Every input is resolved (and its presence checked) BEFORE anything is
  // created: a missing dataset must abort with an empty outDir, never leave a
  // half-built pack beside a live one.
  const inputs = {
    foundation: datasetPath(opts.inputDir, DATASET_FILES.foundation),
    srLegacy: datasetPath(opts.inputDir, DATASET_FILES.srLegacy),
    fndds: datasetPath(opts.inputDir, DATASET_FILES.fndds),
    branded: datasetPath(opts.inputDir, DATASET_FILES.branded),
  };
  for (const path of Object.values(inputs)) {
    if (!existsSync(path)) throw readError(path, new Error('file is absent'));
  }

  // Intermediates live in their own temp dir, so a throw anywhere below never
  // leaves sqlite debris in a packs dir that is serving the previous build.
  const work = mkdtempSync(join(tmpdir(), 'healthforge-build-'));
  try {
    return await buildInto(opts, inputs, work, builtAt, log);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function buildInto(
  opts: BuildOptions,
  inputs: { foundation: string; srLegacy: string; fndds: string; branded: string },
  work: string,
  builtAt: string,
  log: (line: string) => void,
): Promise<PackManifest> {
  const indexPath = join(work, 'food-index.sqlite');
  const index = new Database(indexPath);
  searchIndexSchema(index);
  const insertFood = index.prepare(`
    INSERT OR REPLACE INTO foods
      (fdc_id, name, brand, search_text, provenance, nutrient_count,
       kcal, protein_g, carbs_g, fat_g, fiber_g, sugar_g, sodium_mg, micros, portions)
    VALUES (?, ?, ?, ?, 'lab', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insertFts = index.prepare(
    'INSERT INTO foods_fts (rowid, name, brand, search_text) VALUES (?, ?, ?, ?)',
  );
  const insertTrigram = index.prepare(
    'INSERT INTO foods_trigram (rowid, name, brand, search_text) VALUES (?, ?, ?, ?)',
  );
  const catalogRows = new Set<number>();
  // Compiled per row and inserted as the dataset streams: peak memory is one
  // row, never the (very large) dataset.
  {
    const addCatalogRow = (row: UsdaFoodRow): void => {
      if (!USDA_LAB_DATA_TYPES.has(row.dataType ?? 'Foundation')) return;
      if (catalogRows.has(row.fdcId)) return;
      catalogRows.add(row.fdcId);
      const folded = foldNutrients(
        (row.foodNutrients ?? []).map((n) => ({
          id: n.nutrient.id,
          name: n.nutrient.name,
          unit: n.nutrient.unitName ?? null,
          value: n.amount ?? Number.NaN,
        })),
      );
      const brand = row.brandName?.trim() || null;
      const text = searchTextOf(row);
      insertFood.run(
        row.fdcId,
        row.description,
        brand,
        text,
        folded.nutrientCount,
        folded.per100g.kcal ?? null,
        folded.per100g.proteinG ?? null,
        folded.per100g.carbsG ?? null,
        folded.per100g.fatG ?? null,
        folded.per100g.fiberG ?? null,
        folded.per100g.sugarG ?? null,
        folded.per100g.sodiumMg ?? null,
        JSON.stringify(folded.micros),
        JSON.stringify(portionsOf(row)),
      );
      insertFts.run(row.fdcId, row.description, brand, text);
      insertTrigram.run(row.fdcId, row.description, brand, text);
    };
    // one transaction across the three datasets: the row count guard below
    // must see the whole catalog, and per-row inserts make that impossible
    // only for a whole-file read, not for a batch of a few hundred thousand
    index.exec('BEGIN');
    try {
      for (const path of [inputs.foundation, inputs.srLegacy, inputs.fndds]) {
        await readDataset(path, addCatalogRow);
      }
      index.exec('COMMIT');
    } catch (error) {
      index.exec('ROLLBACK');
      throw error;
    }
  }
  index.close();

  const gtinPath = join(work, 'usda-gtins.sqlite');
  const gtinDb = new Database(gtinPath);
  gtinsSchema(gtinDb);
  const insertGtin = gtinDb.prepare(
    'INSERT OR IGNORE INTO gtins (gtin, name, brand, kcal_per_serving, serving_description) VALUES (?, ?, ?, ?, ?)',
  );
  const gtinRows = new Set<string>();
  {
    const addGtinRow = (row: UsdaFoodRow): void => {
      const raw = row.gtinUpc?.trim();
      if (raw === undefined || raw.length === 0) return;
      const gtin = toGtin13(raw);
      if (gtin === null || gtinRows.has(gtin)) return;
      const kcal = kcalPerServing(row);
      if (kcal === null) return; // no gram basis → no honest per-serving kcal
      gtinRows.add(gtin);
      insertGtin.run(
        gtin,
        row.description,
        row.brandName?.trim() || row.brandOwner?.trim() || null,
        kcal.kcal,
        kcal.description,
      );
    };
    gtinDb.exec('BEGIN');
    try {
      await readDataset(inputs.branded, addGtinRow);
      gtinDb.exec('COMMIT');
    } catch (error) {
      gtinDb.exec('ROLLBACK');
      throw error;
    }
  }
  gtinDb.close();

  const indexBytes = gzipSync(readFileSync(indexPath));
  const gtinBytes = gzipSync(readFileSync(gtinPath));

  // A digest-verified artifact with no rows still "serves" and would replace a
  // good one, so refuse to emit one at all. Both counts are known before any
  // byte reaches outDir: overwriting the live artifacts and then throwing
  // would leave the old manifest naming digests the files no longer have, and
  // the next boot would call both artifacts corrupt.
  if (catalogRows.size === 0) {
    throw new Error(
      'build-food-index: the catalog has 0 rows — refusing to emit an empty search artifact',
    );
  }
  if (gtinRows.size === 0) {
    throw new Error(
      'build-food-index: the barcode pack has 0 rows — refusing to emit an empty GTIN artifact',
    );
  }
  // First write to outDir — both guards above have passed.
  mkdirSync(opts.outDir, { recursive: true });
  writeFileSync(join(opts.outDir, FOOD_INDEX_FILE), indexBytes);
  writeFileSync(join(opts.outDir, GTINS_FILE), gtinBytes);

  const versions = opts.datasets ?? {};
  const manifest = manifestFor(
    {
      foodIndex: { rows: catalogRows.size, ...digestOf(indexBytes) },
      gtins: { rows: gtinRows.size, ...digestOf(gtinBytes) },
    },
    {
      foodIndex: [
        { name: 'Foundation', version: versions.Foundation ?? 'unpinned' },
        { name: 'SR Legacy', version: versions['SR Legacy'] ?? 'unpinned' },
        { name: 'Survey (FNDDS)', version: versions['Survey (FNDDS)'] ?? 'unpinned' },
      ],
      gtins: [{ name: 'Branded', version: versions.Branded ?? 'unpinned' }],
    },
    builtAt,
  );
  writeFileSync(join(opts.outDir, 'pack-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  log(
    `build-food-index: ${manifest.artifacts.foodIndex.rows} catalog rows, ${manifest.artifacts.gtins.rows} GTIN rows → ${opts.outDir}`,
  );
  return manifest;
}

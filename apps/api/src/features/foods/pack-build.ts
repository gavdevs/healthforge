import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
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

const READ_CHUNK_BYTES = 1 << 20;
/** How much of the document's head is scanned for the array opener. */
const MAX_PREFIX_BYTES = 16 << 20;

function readError(path: string, error: unknown): Error {
  return new Error(
    `build-food-index: ${path} could not be read (${error instanceof Error ? error.message : String(error)}) — refusing to build an artifact from missing datasets`,
  );
}

/**
 * Stream one USDA dataset into `onRow`, one row at a time.
 *
 * The production downloads are large (Branded is ~1.5-2 GB of JSON), which
 * exceeds Node's maximum string length: a whole-file `readFileSync` +
 * `JSON.parse` cannot build them at all. So the document is read in chunks and
 * each array element is parsed on its own — peak memory is one row, not the
 * dataset. Handles both shapes FDC ships: a bare array, and a wrapper object
 * (`{"BrandedFoods": [...]}` and friends).
 *
 * Absent files are NOT "an empty dataset": a build that silently emits a 0-row
 * catalog would publish a plausible-looking artifact that turns the offline
 * layer into "always empty". Partial coverage is a caller decision; a missing
 * file is an error the caller must name.
 */
/**
 * The dataset's file: the bare `.json`, or the `.json.gz` the workflow ships
 * (gzip so neither the download step nor this builder materializes the
 * document). A plain `.json` wins when both exist — an operator who decompressed
 * locally gets what they laid down.
 */
function datasetPath(inputDir: string, file: string): string {
  const plain = join(inputDir, file);
  if (existsSync(plain)) return plain;
  const gz = `${plain}.gz`;
  if (existsSync(gz)) return gz;
  return plain; // absent: readDataset names it in the honest error
}

async function readDataset(path: string, onRow: (row: UsdaFoodRow) => void): Promise<void> {
  // a `.json.gz` is read through gunzip; the workflow ships gzipped bytes so it
  // never has to materialize the document either
  const source = path.endsWith('.gz')
    ? createReadStream(path).pipe(createGunzip())
    : createReadStream(path);
  const decoder = new StringDecoder('utf8');
  // Array opener: either the document's first `[`, or the `[` that follows one
  // of the wrapper keys. Only the head is inspected before a decision is made.
  let prefix = '';
  let started = false;
  let seenBytes = 0;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let element = '';

  const findStart = (): number => {
    const first = prefix.search(/\S/);
    if (first === -1) return -1;
    if (prefix[first] === '[') return first;
    for (const key of WRAPPER_KEYS) {
      const at = prefix.indexOf(`"${key}"`);
      if (at === -1) continue;
      const bracket = prefix.indexOf('[', at);
      if (bracket !== -1) return bracket;
    }
    // a bare array that starts after whitespace we have not reached yet
    return prefix[first] === '{' ? -1 : prefix.indexOf('[', first);
  };

  const consume = (text: string): void => {
    let i = 0;
    if (!started) {
      prefix += text;
      if (prefix.length > MAX_PREFIX_BYTES) {
        throw new Error(
          `${path}: unrecognized USDA JSON shape (expected an array or ${WRAPPER_KEYS.join('/')})`,
        );
      }
      const start = findStart();
      if (start === -1) return;
      started = true;
      i = start + 1; // past the '[' that opens the array
      prefix = '';
    }
    for (; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        element += ch;
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        element += ch;
      } else if (ch === '{') {
        depth++;
        element += ch;
      } else if (ch === '}') {
        depth--;
        element += ch;
        if (depth === 0) {
          onRow(JSON.parse(element) as UsdaFoodRow);
          element = '';
        }
      } else if (depth > 0) {
        element += ch;
      } else if (ch === ']') {
        // end of the array; the rest of the document (if any) is ignored
        return;
      }
      // between elements: commas, newlines, indentation
    }
  };

  try {
    for await (const data of source) {
      const bytes = typeof data === 'string' ? Buffer.from(data) : (data as Buffer);
      seenBytes += bytes.byteLength;
      consume(decoder.write(bytes));
    }
    consume(decoder.end());
  } catch (error) {
    throw readError(path, error);
  } finally {
    source.destroy();
  }
  if (!started) {
    throw new Error(
      `${path}: unrecognized USDA JSON shape (expected an array or ${WRAPPER_KEYS.join('/')})`,
    );
  }
  if (seenBytes === 0) throw readError(path, new Error('empty file'));
  if (depth !== 0 || element.length > 0) {
    throw new Error(`${path}: truncated JSON — the last dataset element is incomplete`);
  }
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

  mkdirSync(opts.outDir, { recursive: true });

  const indexPath = join(opts.outDir, 'food-index.sqlite');
  rmSync(indexPath, { force: true });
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
      for (const file of [DATASET_FILES.foundation, DATASET_FILES.srLegacy, DATASET_FILES.fndds]) {
        await readDataset(datasetPath(opts.inputDir, file), addCatalogRow);
      }
      index.exec('COMMIT');
    } catch (error) {
      index.exec('ROLLBACK');
      throw error;
    }
  }
  index.close();

  const gtinPath = join(opts.outDir, 'usda-gtins.sqlite');
  rmSync(gtinPath, { force: true });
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
      await readDataset(datasetPath(opts.inputDir, DATASET_FILES.branded), addGtinRow);
      gtinDb.exec('COMMIT');
    } catch (error) {
      gtinDb.exec('ROLLBACK');
      throw error;
    }
  }
  gtinDb.close();

  const indexBytes = gzipSync(readFileSync(indexPath));
  rmSync(indexPath, { force: true });
  const gtinBytes = gzipSync(readFileSync(gtinPath));
  rmSync(gtinPath, { force: true });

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

// P14 offline food index — fixture-driven, zero network. The fixture artifact
// is built by the real build script from four small USDA-shaped JSON files, so
// the emitted schema, the manifest digests, and the loader's verification are
// all exercised as shipped. No live calls, no USDA downloads.

import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { PackManifestSchema } from '@healthforge/shared/schemas';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { getDay, logQuickAdd } from './features/diary/service';
import type { ApiFoodDraft, FoodApi } from './features/foodapi/types';
import { loadBundledPacks } from './features/foods/bundled-loader';
import { buildFoodIndex, FOOD_INDEX_FILE, GTINS_FILE } from './features/foods/pack-build';
import { updatePacks } from './features/foods/pack-update';
import {
  foodPortions,
  resolveBarcode,
  searchLive,
  searchLocal,
  selectFood,
  upsertFood,
} from './features/foods/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const FIXTURE_INPUT = new URL('./features/foods/fixtures/usda-food-fixture', import.meta.url)
  .pathname;

const BUILT_AT = '2026-12-01T00:00:00.000Z';

async function buildFixturePacks(builtAt = BUILT_AT): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'healthforge-packs-'));
  await buildFoodIndex({
    inputDir: FIXTURE_INPUT,
    outDir: dir,
    builtAt,
    datasets: {
      Foundation: '2026-10-30',
      'SR Legacy': '2026-10-30',
      'Survey (FNDDS)': '2026-10-30',
      Branded: '2026-10-30',
    },
  });
  return dir;
}

/** A FoodApi that cannot answer (offline) and records every attempt. */
function deadApi(calls: string[] = []): FoodApi {
  const fail = (name: string) => async (): Promise<{ ok: false; reason: string }> => {
    calls.push(name);
    return { ok: false, reason: `network is unreachable (${name})` };
  };
  return {
    usdaEnabled: true,
    searchUsda: fail('searchUsda'),
    detailUsda: fail('detailUsda'),
    searchOff: fail('searchOff'),
    barcodeOff: fail('barcodeOff'),
    fatsecretEnabled: true,
    searchFatsecret: fail('searchFatsecret'),
    detailFatsecret: fail('detailFatsecret'),
    barcodeFatsecret: fail('barcodeFatsecret'),
    externalCalls: () => [],
  };
}

describe('build-food-index (P14) over the USDA fixture', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('emits the search catalog schema, kcal-only GTIN columns, and manifest digests that match the files', async () => {
    dir = await buildFixturePacks();
    const manifestRaw = readFileSync(join(dir, 'pack-manifest.json'));
    const manifest = JSON.parse(manifestRaw.toString('utf8')) as {
      format: string;
      builtAt: string;
      datasets: Record<string, Array<{ name: string; version: string }>>;
      artifacts: Record<string, { file: string; sha256: string; bytes: number; rows: number }>;
    };
    expect(manifest.format).toBe('healthforge-pack-manifest');
    expect(manifest.builtAt).toBe(BUILT_AT);
    expect(manifest.datasets.foodIndex?.map((d) => d.version)).toEqual([
      '2026-10-30',
      '2026-10-30',
      '2026-10-30',
    ]);
    expect(manifest.artifacts.foodIndex?.rows).toBe(4); // 2 foundation + 1 SR + 1 FNDDS
    expect(manifest.artifacts.gtins?.rows).toBe(1); // one branded row has a gram-basis serving

    for (const key of ['foodIndex', 'gtins'] as const) {
      const art = manifest.artifacts[key];
      if (art === undefined) throw new Error(`manifest is missing ${key}`);
      const bytes = readFileSync(join(dir, art.file));
      expect(bytes.byteLength).toBe(art.bytes);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(art.sha256);
    }

    // the emitted catalog answers an FTS query and carries the full vector
    const packs = loadBundledPacks({ dir, log: () => undefined });
    expect(packs.status.foodIndex.state).toBe('serving');
    const chicken = packs.search('chicken', 10);
    expect(chicken).toHaveLength(1);
    expect(chicken[0]?.name).toContain('Chicken breast');
    expect(chicken[0]?.per100g.proteinG).toBeCloseTo(22.5);
    expect(chicken[0]?.per100g.sodiumMg).toBeCloseTo(45);
    expect(chicken[0]?.micros.calcium?.value).toBeCloseTo(5);
    expect(chicken[0]?.portions).toEqual([
      { name: '1 breast', grams: 174 },
      { name: '1 cup, diced', grams: 140 },
    ]);
    // branded rows never enter the search catalog
    expect(packs.search('granola', 10)).toEqual([]);

    // the GTIN pack: canonical padded lookup, kcal per serving, no macros
    const hit = packs.gtins?.lookup('012345678905');
    expect(hit).toEqual({
      barcode: '0012345678905',
      name: 'Granola bar, chocolate chip',
      brand: 'Acme',
      kcalPerServing: 180,
      servingDescription: '1 bar',
    });
    expect(packs.gtins?.lookup('9999999999999')).toBeNull();
    packs.close();
  });
});

describe('the committed fixture manifest (P14 evidence)', () => {
  it('verifies against the committed artifacts and answers both lanes', async () => {
    const packs = loadBundledPacks({ dir: FIXTURE_INPUT, log: () => undefined });
    expect(packs.status.foodIndex.state).toBe('serving');
    expect(packs.status.gtins.state).toBe('serving');
    expect(packs.status.foodIndex.builtAt).toBe('2026-12-02T00:00:00.000Z');
    expect(packs.search('chicken', 5)).toHaveLength(1);
    expect(packs.gtins?.lookup('012345678905')?.kcalPerServing).toBe(180);
    packs.close();
  });
});

describe('bundled loader (P14): a digested but wrong-schema artifact degrades, never crashes boot', () => {
  it('reports a valid SQLite artifact with the wrong schema as corrupt, one line, layer off', async () => {
    const dir2 = await buildFixturePacks();
    // a perfectly valid SQLite file, digested correctly, with no foods_fts
    const wrong = join(dir2, 'wrong.sqlite');
    const wrongDb = new Database(wrong);
    wrongDb.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY)');
    wrongDb.close();
    const gz = gzipSync(readFileSync(wrong));
    writeFileSync(join(dir2, FOOD_INDEX_FILE), gz);
    const manifest = JSON.parse(readFileSync(join(dir2, 'pack-manifest.json'), 'utf8')) as {
      artifacts: Record<string, { sha256: string; bytes: number }>;
    };
    const art = manifest.artifacts.foodIndex;
    if (art === undefined) throw new Error('no foodIndex artifact');
    art.sha256 = createHash('sha256').update(gz).digest('hex');
    art.bytes = gz.byteLength;
    writeFileSync(join(dir2, 'pack-manifest.json'), JSON.stringify(manifest));

    const lines: string[] = [];
    const packs = loadBundledPacks({ dir: dir2, log: (l) => lines.push(l) });
    expect(packs.status.foodIndex.state).toBe('corrupt');
    expect(packs.status.foodIndex.reason).toContain('unexpected schema');
    expect(lines).toHaveLength(1);
    expect(packs.search('chicken', 5)).toEqual([]);
    packs.close();
    rmSync(dir2, { recursive: true, force: true });
  });

  it('reports a non-SQLite gzip as corrupt instead of throwing out of buildApp', async () => {
    const dir2 = await buildFixturePacks();
    const gz = gzipSync(Buffer.from('not a database at all'));
    writeFileSync(join(dir2, FOOD_INDEX_FILE), gz);
    const manifest = JSON.parse(readFileSync(join(dir2, 'pack-manifest.json'), 'utf8')) as {
      artifacts: Record<string, { sha256: string; bytes: number }>;
    };
    const art = manifest.artifacts.foodIndex;
    if (art === undefined) throw new Error('no foodIndex artifact');
    art.sha256 = createHash('sha256').update(gz).digest('hex');
    art.bytes = gz.byteLength;
    writeFileSync(join(dir2, 'pack-manifest.json'), JSON.stringify(manifest));

    const db2 = createDb(':memory:');
    migrateDb(db2, MIGRATIONS);
    const packs = loadBundledPacks({ dir: dir2, log: () => undefined });
    expect(packs.status.foodIndex.state).toBe('corrupt');
    // the real invariant: the app still builds and serves
    expect(() => buildApp(db2, { foodApi: deadApi([]), packs, mealforge: null })).not.toThrow();
    packs.close();
    rmSync(dir2, { recursive: true, force: true });
  });
});

describe('bundled loader (P14): verified, honest, age-tolerant', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await buildFixturePacks();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('serves a verified artifact regardless of age, and reports its build date and dataset versions', async () => {
    const old = await buildFixturePacks('2026-08-01T00:00:00.000Z');
    const lines: string[] = [];
    const packs = loadBundledPacks({ dir: old, log: (l) => lines.push(l) });
    expect(packs.status.foodIndex.state).toBe('serving');
    expect(packs.status.foodIndex.builtAt).toBe('2026-08-01T00:00:00.000Z');
    expect(packs.status.foodIndex.datasets.map((d) => d.name)).toEqual([
      'Foundation',
      'SR Legacy',
      'Survey (FNDDS)',
    ]);
    expect(packs.search('oats', 5)).toHaveLength(1);
    expect(lines.some((l) => l.includes('still serving; age is freshness, not correctness'))).toBe(
      true,
    );
    packs.close();
    rmSync(old, { recursive: true, force: true });
  });

  it('never claims an absent artifact "still serving", and calls it missing (not corrupt)', async () => {
    const old = await buildFixturePacks('2026-01-01T00:00:00.000Z');
    rmSync(join(old, FOOD_INDEX_FILE));
    rmSync(join(old, GTINS_FILE));
    const lines: string[] = [];
    const packs = loadBundledPacks({ dir: old, log: (l) => lines.push(l) });
    expect(packs.status.foodIndex.state).toBe('missing');
    expect(packs.status.gtins.state).toBe('missing');
    expect(lines).toHaveLength(2); // one per artifact, nothing else
    expect(lines.some((l) => l.includes('still serving'))).toBe(false);
    expect(lines.some((l) => l.includes('corrupt'))).toBe(false);
    packs.close();
    rmSync(old, { recursive: true, force: true });
  });

  it('degrades to exactly the pre-P14 behavior on a digest mismatch, with one honest line naming it', async () => {
    const lines: string[] = [];
    const path = join(dir, FOOD_INDEX_FILE);
    const bytes = readFileSync(path);
    const last = bytes.length - 1;
    bytes[last] = ((bytes[last] ?? 0) ^ 0xff) & 0xff; // one flipped byte
    writeFileSync(path, bytes);

    const packs = loadBundledPacks({ dir, log: (l) => lines.push(l) });
    expect(packs.status.foodIndex.state).toBe('corrupt');
    expect(packs.status.foodIndex.reason).toContain('digest mismatch');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(FOOD_INDEX_FILE);
    expect(packs.search('chicken', 10)).toEqual([]);
    // the other artifact is untouched and still serving
    expect(packs.status.gtins.state).toBe('serving');
    packs.close();
  });

  it('is silent and layerless when the manifest is absent', () => {
    const empty = mkdtempSync(join(tmpdir(), 'healthforge-packs-empty-'));
    const lines: string[] = [];
    const packs = loadBundledPacks({ dir: empty, log: (l) => lines.push(l) });
    expect(packs.status.foodIndex.state).toBe('missing');
    expect(packs.status.gtins.state).toBe('missing');
    expect(packs.gtins).toBeNull();
    expect(packs.search('chicken', 10)).toEqual([]);
    expect(packs.detail('1001')).toBeNull();
    packs.close();
    rmSync(empty, { recursive: true, force: true });
  });
});

describe('build-food-index refuses to emit a degenerate artifact (P14)', () => {
  it('throws instead of writing a 0-row catalog when the datasets are missing', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'healthforge-empty-in-'));
    const out = mkdtempSync(join(tmpdir(), 'healthforge-empty-out-'));
    await expect(
      buildFoodIndex({ inputDir: empty, outDir: out, builtAt: BUILT_AT }),
    ).rejects.toThrow(/could not be read/);
    expect(existsSync(join(out, 'pack-manifest.json'))).toBe(false);
    rmSync(empty, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it('throws instead of writing a 0-row artifact when a dataset carries no usable rows', async () => {
    const input = mkdtempSync(join(tmpdir(), 'healthforge-noRows-in-'));
    const out = mkdtempSync(join(tmpdir(), 'healthforge-noRows-out-'));
    for (const f of ['foundation.json', 'sr-legacy.json', 'fndds.json']) {
      writeFileSync(join(input, f), '[]');
    }
    writeFileSync(join(input, 'branded.json'), '[]');
    await expect(
      buildFoodIndex({ inputDir: input, outDir: out, builtAt: BUILT_AT }),
    ).rejects.toThrow(/0 rows/);
    rmSync(input, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it('leaves a live packs dir untouched when the build would be degenerate', async () => {
    // the failure mode this guards: overwrite the good artifacts, then throw,
    // so the committed manifest names digests the files no longer have
    const out = await buildFixturePacks();
    const before = new Map(
      ['pack-manifest.json', FOOD_INDEX_FILE, GTINS_FILE].map((f) => [
        f,
        readFileSync(join(out, f)),
      ]),
    );
    const input = mkdtempSync(join(tmpdir(), 'healthforge-degenerate-in-'));
    writeFileSync(
      join(input, 'foundation.json'),
      JSON.stringify([{ fdcId: 1, description: 'no nutrients', dataType: 'Foundation' }]),
    );
    for (const f of ['sr-legacy.json', 'fndds.json', 'branded.json']) {
      writeFileSync(join(input, f), '[]');
    }
    await expect(
      buildFoodIndex({ inputDir: input, outDir: out, builtAt: BUILT_AT }),
    ).rejects.toThrow(/0 rows/);
    for (const [f, bytes] of before) expect(readFileSync(join(out, f))).toEqual(bytes);
    // and the surviving pack still verifies and serves
    const packs = loadBundledPacks({ dir: out, log: () => undefined });
    expect(packs.status.foodIndex.state).toBe('serving');
    expect(packs.search('chicken', 5).length).toBeGreaterThan(0);
    packs.close();
    rmSync(input, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it('reads a wrapped, gzipped dataset (the shape the scheduled workflow ships)', async () => {
    const input = mkdtempSync(join(tmpdir(), 'healthforge-gz-in-'));
    const out = mkdtempSync(join(tmpdir(), 'healthforge-gz-out-'));
    const fixture = (f: string): unknown =>
      JSON.parse(readFileSync(join(FIXTURE_INPUT, f), 'utf8'));
    const wrap = (key: string, rows: unknown): string => JSON.stringify({ [key]: rows }, null, 2);
    writeFileSync(
      join(input, 'foundation.json.gz'),
      gzipSync(wrap('FoundationFoods', fixture('foundation.json'))),
    );
    writeFileSync(
      join(input, 'sr-legacy.json.gz'),
      gzipSync(wrap('SRLegacyFoods', fixture('sr-legacy.json'))),
    );
    writeFileSync(
      join(input, 'fndds.json.gz'),
      gzipSync(wrap('SurveyFoods', fixture('fndds.json'))),
    );
    writeFileSync(
      join(input, 'branded.json.gz'),
      gzipSync(wrap('BrandedFoods', fixture('branded.json'))),
    );
    await buildFoodIndex({ inputDir: input, outDir: out, builtAt: BUILT_AT });
    const manifest = JSON.parse(readFileSync(join(out, 'pack-manifest.json'), 'utf8')) as {
      artifacts: { foodIndex: { rows: number }; gtins: { rows: number } };
    };
    expect(manifest.artifacts.foodIndex.rows).toBe(4);
    expect(manifest.artifacts.gtins.rows).toBe(1);
    expect(existsSync(join(out, FOOD_INDEX_FILE))).toBe(true);
    rmSync(input, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it('leaves no debris in a live packs dir when a required dataset is absent', async () => {
    const out = await buildFixturePacks();
    const before = new Map(readdirSync(out).map((f) => [f, readFileSync(join(out, f))]));
    const input = mkdtempSync(join(tmpdir(), 'healthforge-nobranded-in-'));
    for (const f of ['foundation.json', 'sr-legacy.json', 'fndds.json']) {
      writeFileSync(join(input, f), readFileSync(join(FIXTURE_INPUT, f)));
    }
    // branded.json deliberately absent: the build must abort before creating
    // anything, so the serving pack keeps exactly the files it had
    await expect(
      buildFoodIndex({ inputDir: input, outDir: out, builtAt: BUILT_AT }),
    ).rejects.toThrow(/branded\.json/);
    expect(new Map(readdirSync(out).map((f) => [f, readFileSync(join(out, f))]))).toEqual(before);
    const packs = loadBundledPacks({ dir: out, log: () => undefined });
    expect(packs.status.foodIndex.state).toBe('serving');
    packs.close();
    rmSync(input, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it('builds from NDJSON at full fidelity: escaped quotes, nested arrays, huge rows', async () => {
    // The production path is `jq -c` NDJSON. One row here carries an escaped
    // quote, nested objects/arrays, and a ~2 MB string — far past any internal
    // chunk size — and the row count plus first/last row content are pinned so
    // a dropped or truncated row cannot pass as a partial catalog.
    const input = mkdtempSync(join(tmpdir(), 'healthforge-jsonl-in-'));
    const out = mkdtempSync(join(tmpdir(), 'healthforge-jsonl-out-'));
    const big = 'x'.repeat(2_000_000);
    const row = (id: number, description: string, extra: Record<string, unknown>): string =>
      JSON.stringify({
        fdcId: id,
        description,
        dataType: 'Foundation',
        commonNames: 'a "quoted" alias',
        nested: [{ deep: [1, 2, { deeper: true }] }],
        foodNutrients: [
          { nutrient: { id: 1008, name: 'Energy', unitName: 'kcal' }, amount: 100 + id },
        ],
        foodPortions: [{ portionDescription: 'cup', gramWeight: 240 }],
        ...extra,
      });
    const lines = [
      row(1, 'first row', {}),
      row(2, 'huge row', { padding: big }),
      row(3, 'third row', {}),
      row(4, 'last row', {}),
    ];
    writeFileSync(join(input, 'foundation.jsonl'), `${lines.join('\n')}\n`);
    writeFileSync(join(input, 'sr-legacy.jsonl'), '');
    writeFileSync(join(input, 'fndds.jsonl'), '');
    writeFileSync(
      join(input, 'branded.jsonl'),
      `${JSON.stringify({
        fdcId: 9,
        description: 'Bar',
        dataType: 'Branded',
        gtinUpc: '012345678905',
        servingSize: 40,
        servingSizeUnit: 'g',
        foodNutrients: [{ nutrient: { id: 1008, name: 'Energy', unitName: 'kcal' }, amount: 160 }],
      })}\n`,
    );

    await buildFoodIndex({ inputDir: input, outDir: out, builtAt: BUILT_AT });

    const packs = loadBundledPacks({ dir: out, log: () => undefined });
    expect(packs.status.foodIndex.state).toBe('serving');
    expect(packs.detail('1')?.name).toBe('first row');
    expect(packs.detail('4')?.name).toBe('last row');
    expect(packs.detail('3')?.name).toBe('third row');
    // the 2 MB row parsed whole: name and folded nutrients survived
    const huge = packs.detail('2');
    expect(huge?.name).toBe('huge row');
    expect(huge?.per100g.kcal).toBe(102);
    const manifest = JSON.parse(readFileSync(join(out, 'pack-manifest.json'), 'utf8')) as {
      artifacts: { foodIndex: { rows: number } };
    };
    expect(manifest.artifacts.foodIndex.rows).toBe(4);
    packs.close();
    rmSync(input, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it('rejects a malformed NDJSON line instead of silently skipping the row', async () => {
    const input = mkdtempSync(join(tmpdir(), 'healthforge-badline-in-'));
    const out = mkdtempSync(join(tmpdir(), 'healthforge-badline-out-'));
    writeFileSync(
      join(input, 'foundation.jsonl'),
      `${JSON.stringify({ fdcId: 1, description: 'ok', dataType: 'Foundation' })}\n{"fdcId": 2, "descr\n`,
    );
    writeFileSync(join(input, 'sr-legacy.jsonl'), '');
    writeFileSync(join(input, 'fndds.jsonl'), '');
    writeFileSync(join(input, 'branded.jsonl'), '');
    await expect(
      buildFoodIndex({ inputDir: input, outDir: out, builtAt: BUILT_AT }),
    ).rejects.toThrow(/could not be read/);
    expect(readdirSync(out)).toEqual([]);
    rmSync(input, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it('rejects a manifest whose artifact name is a path', async () => {
    const parsed = PackManifestSchema.safeParse({
      format: 'healthforge-pack-manifest',
      version: 1,
      builtAt: BUILT_AT,
      datasets: { foodIndex: [], gtins: [] },
      artifacts: {
        foodIndex: { file: '../../etc/passwd', sha256: 'a'.repeat(64), bytes: 1, rows: 1 },
        gtins: { file: GTINS_FILE, sha256: 'b'.repeat(64), bytes: 1, rows: 1 },
      },
    });
    expect(parsed.success).toBe(false);
  });
});

describe('the bundled search layer (P14)', () => {
  let dir: string;
  let db: Db;
  beforeEach(async () => {
    dir = await buildFixturePacks();
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('answers a never-eaten food with portions and micros, zero network, cache rows first', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    const calls: string[] = [];
    const api = deadApi(calls);

    const started = performance.now();
    const local = await searchLocal(db, 'chicken breast', 20, packs);
    expect(performance.now() - started).toBeLessThan(100); // the spec's budget
    expect(local.results).toEqual([]); // cache is empty
    expect(local.bundled).toHaveLength(1);
    expect(local.bundled[0]).toMatchObject({
      source: 'usda',
      sourceRef: '1001',
      provenance: 'lab',
      bundled: true,
      cached: false,
    });
    expect(local.bundled[0]?.portions).toHaveLength(2);
    expect(local.bundled[0]?.micros?.calcium?.value).toBeCloseTo(5);

    // portions ride the P12 semantics from the artifact itself — a bundled
    // row's "+ portions" expansion costs no detail call
    const portions = await foodPortions(
      db,
      deadApi([]),
      { source: 'usda', sourceRef: '1001' },
      packs,
    );
    expect(portions.cached).toBe(true);
    expect(portions.portions.map((p) => p.name)).toEqual(['1 breast', '1 cup, diced']);

    // zero network until the owner asks for the live merge: the local search
    // and the bundled selection above spent none
    expect(calls).toEqual([]);

    // the live merge still runs as before (bundled rows supplement, they do
    // not suppress the backup sources) — a live USDA row of the same fdcId
    // would collapse into the bundled identity, never double up
    const full: ApiFoodDraft = {
      source: 'usda',
      sourceRef: '1001',
      name: 'Chicken breast, raw, boneless, skinless',
      brand: null,
      barcode: null,
      provenance: 'lab',
      per100g: { kcal: 120 },
      micros: {},
      portions: [],
      nutrientCount: 1,
      searchText: '',
    };
    const liveApi: FoodApi = { ...api, searchUsda: async () => ({ ok: true, value: [full] }) };
    const sections = await searchLive(db, liveApi, 'chicken breast', packs);
    const usda = sections.find((s) => s.source === 'usda');
    expect(usda?.results.some((r) => r.sourceRef === '1001')).toBe(false);

    // selecting a bundled row caches it through the ordinary path, no network
    const card = await selectFood(db, deadApi([]), { source: 'usda', sourceRef: '1001' }, packs);
    expect(card.name).toContain('Chicken breast');
    expect(card.portions).toHaveLength(2);

    // re-selecting never touches the artifact: cache-on-selection answered
    const reselected = await selectFood(
      db,
      deadApi([]),
      { source: 'usda', sourceRef: '1001' },
      packs,
    );
    expect(reselected.id).toBe(card.id);

    // and from then on it is an ordinary cached row, ahead of the catalog
    const again = await searchLocal(db, 'chicken breast', 20, packs);
    expect(again.results.map((r) => r.sourceRef)).toEqual(['1001']);
    expect(again.bundled).toEqual([]);
    packs.close();
  });
});

describe('the GTIN pack rung (P14)', async () => {
  let dir: string;
  let db: Db;
  beforeEach(async () => {
    dir = await buildFixturePacks();
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('answers after the cache and before any live source, labeled kcal-only', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    const calls: string[] = [];
    const resolved = await resolveBarcode(db, deadApi(calls), '012345678905', { packs });
    expect(resolved.found).toBe(true);
    expect(resolved.via).toBe('pack');
    expect(resolved.packOnly).toBe(true);
    expect(resolved.food).toBeNull(); // no macros exist, so no food-vector row
    expect(resolved.pack).toMatchObject({
      name: 'Granola bar, chocolate chip',
      kcalPerServing: 180,
    });
    expect(resolved.pack).not.toHaveProperty('proteinG');
    expect(resolved.note).toContain('kcal only — no macro data');
    expect(calls).toEqual([]); // the pack blocked the live chain
    packs.close();
  });

  it('skips the pack silently when it is absent and runs the chain exactly as before', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'healthforge-packs-none-'));
    const packs = loadBundledPacks({ dir: empty, log: () => undefined });
    const calls: string[] = [];
    const resolved = await resolveBarcode(db, deadApi(calls), '012345678905', { packs });
    expect(resolved.via).toBeNull();
    expect(resolved.packOnly).toBe(false);
    expect(calls.length).toBeGreaterThan(0); // live chain attempted, exactly as pre-P14
    packs.close();
    rmSync(empty, { recursive: true, force: true });
  });

  it('skipPack continues to the live sources on demand and caches the full row', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    const full: ApiFoodDraft = {
      source: 'fatsecret',
      sourceRef: '1477908',
      name: 'Granola bar, chocolate chip',
      brand: 'Acme',
      barcode: '012345678905',
      provenance: 'label',
      per100g: { kcal: 450, proteinG: 8, carbsG: 64, fatG: 18 },
      micros: {},
      portions: [{ name: '1 bar', grams: 40 }],
      nutrientCount: 4,
      searchText: 'Acme',
    };
    const calls: string[] = [];
    const api: FoodApi = {
      ...deadApi(calls),
      barcodeFatsecret: async (code) => {
        calls.push(`fatsecret:${code}`);
        return { ok: true, value: full };
      },
    };
    const resolved = await resolveBarcode(db, api, '012345678905', { packs, skipPack: true });
    expect(resolved.via).toBe('fatsecret');
    expect(resolved.packOnly).toBe(false);
    expect(resolved.food?.per100g.proteinG).toBeCloseTo(8);
    // the cache now holds the full row for future scans
    const cached = await resolveBarcode(db, deadApi([]), '012345678905', { packs });
    expect(cached.via).toBe('cache');
    packs.close();
  });
});

describe('searchLive barcode view runs the same offline hops (P14)', async () => {
  let dir: string;
  let db: Db;
  beforeEach(async () => {
    dir = await buildFixturePacks();
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('spends no live call on a code the GTIN pack answers', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    const calls: string[] = [];
    // the pack holds the code, so the section view stops before any rung
    expect(await searchLive(db, deadApi(calls), '012345678905', packs)).toEqual([]);
    expect(calls).toEqual([]);
    packs.close();
  });

  it('spends no live call on a barcode the local cache already holds', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    await upsertFood(db, {
      source: 'off',
      sourceRef: '5449000000996',
      barcode: '5449000000996',
      name: 'Coca-Cola Classic',
      brand: 'Coca-Cola',
      provenance: 'label',
      nutrientCount: 5,
      per100g: { kcal: 42 },
      micros: {},
      portions: [],
      searchText: 'Coca-Cola',
    });
    const calls: string[] = [];
    expect(await searchLive(db, deadApi(calls), '5449000000996', packs)).toEqual([]);
    expect(calls).toEqual([]);
    packs.close();
  });

  it('finds a cached EAN-13 row from its 12-digit UPC-A form (the same padding resolveBarcode does)', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    // drafts are cached under the canonical GTIN-13, so a UPC-A scan (12
    // digits) matches only via the padding — never via an exact column hit
    await upsertFood(db, {
      source: 'off',
      sourceRef: '0049000005639',
      barcode: '0049000005639',
      name: 'Sprite',
      brand: 'Coca-Cola',
      provenance: 'label',
      nutrientCount: 5,
      per100g: { kcal: 40 },
      micros: {},
      portions: [],
      searchText: 'Sprite',
    });
    const calls: string[] = [];
    const upc = '049000005639';
    expect((await resolveBarcode(db, deadApi(calls), upc, { packs })).via).toBe('cache');
    expect(await searchLive(db, deadApi(calls), upc, packs)).toEqual([]);
    expect(calls).toEqual([]);
    packs.close();
  });
});

describe('update-packs (P14)', async () => {
  let dir: string;
  let release: string;
  beforeEach(async () => {
    dir = await buildFixturePacks();
    release = mkdtempSync(join(tmpdir(), 'healthforge-release-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(release, { recursive: true, force: true });
  });

  function fetchFromRelease(): typeof fetch {
    return (async (input: string | URL | Request) => {
      const url = String(input);
      const file = url.slice(url.lastIndexOf('/') + 1);
      const bytes = readFileSync(join(release, file));
      return new Response(new Uint8Array(bytes), { status: 200 });
    }) as typeof fetch;
  }

  it('verifies and atomically swaps the current release in', async () => {
    const target = mkdtempSync(join(tmpdir(), 'healthforge-target-'));
    for (const f of ['pack-manifest.json', FOOD_INDEX_FILE, GTINS_FILE]) {
      writeFileSync(join(release, f), readFileSync(join(dir, f)));
    }
    const result = await updatePacks({
      dir: target,
      manifestUrl: 'https://example.test/releases/food-index/pack-manifest.json',
      fetchImpl: fetchFromRelease(),
      log: () => undefined,
    });
    expect(result.updated).toBe(true);
    expect(result.artifacts.map((a) => a.key)).toEqual(['foodIndex', 'gtins']);
    // and the swapped-in pack verifies and serves
    const packs = loadBundledPacks({ dir: target, log: () => undefined });
    expect(packs.status.foodIndex.state).toBe('serving');
    packs.close();
    rmSync(target, { recursive: true, force: true });
  });

  it('refuses a release manifest that claims 0 rows, leaving the previous packs intact', async () => {
    for (const f of ['pack-manifest.json', FOOD_INDEX_FILE, GTINS_FILE]) {
      writeFileSync(join(release, f), readFileSync(join(dir, f)));
    }
    const manifest = JSON.parse(readFileSync(join(release, 'pack-manifest.json'), 'utf8')) as {
      artifacts: Record<string, { rows: number }>;
    };
    const art = manifest.artifacts.foodIndex;
    if (art === undefined) throw new Error('no foodIndex artifact');
    art.rows = 0;
    writeFileSync(join(release, 'pack-manifest.json'), JSON.stringify(manifest));
    const previous = readFileSync(join(dir, FOOD_INDEX_FILE));

    await expect(
      updatePacks({
        dir,
        manifestUrl: 'https://example.test/releases/food-index/pack-manifest.json',
        fetchImpl: fetchFromRelease(),
        log: () => undefined,
      }),
    ).rejects.toThrow(/0 rows/);
    expect(readFileSync(join(dir, FOOD_INDEX_FILE))).toEqual(previous);
  });

  it('refuses the swap on a failed digest, leaving the previous packs intact', async () => {
    for (const f of ['pack-manifest.json', FOOD_INDEX_FILE, GTINS_FILE]) {
      writeFileSync(join(release, f), readFileSync(join(dir, f)));
    }
    // tamper with the catalog in the release after the manifest was cut
    const tampered = readFileSync(join(release, FOOD_INDEX_FILE));
    const last = tampered.length - 1;
    tampered[last] = ((tampered[last] ?? 0) ^ 0xff) & 0xff;
    writeFileSync(join(release, FOOD_INDEX_FILE), tampered);

    const previous = readFileSync(join(dir, FOOD_INDEX_FILE));
    await expect(
      updatePacks({
        dir,
        manifestUrl: 'https://example.test/releases/food-index/pack-manifest.json',
        fetchImpl: fetchFromRelease(),
        log: () => undefined,
      }),
    ).rejects.toThrow(/refusing the swap/);
    // previous packs untouched — the old bytes, still verified
    expect(readFileSync(join(dir, FOOD_INDEX_FILE))).toEqual(previous);
    const packs = loadBundledPacks({ dir, log: () => undefined });
    expect(packs.status.foodIndex.state).toBe('serving');
    packs.close();
  });
});

describe('the pack kcal-only quick entry survives better data arriving (P14)', async () => {
  let dir: string;
  let db: Db;
  beforeEach(async () => {
    dir = await buildFixturePacks();
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('snapshots the earlier kcal and caches the full row for future scans', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    const packed = await resolveBarcode(db, deadApi([]), '012345678905', { packs });
    expect(packed.via).toBe('pack');
    // the owner logs the only number the pack carries, as a quick entry
    await logQuickAdd(db, {
      date: '2026-12-01',
      mealType: 'snack',
      name: packed.pack?.name ?? '',
      kcal: packed.pack?.kcalPerServing ?? 0,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      fiberG: 0,
      sugarG: 0,
      sodiumMg: 0,
    });
    const before = await getDay(db, '2026-12-01');
    expect(before.totals.kcal).toBeCloseTo(180);

    // later the live chain resolves the same barcode to a full macro vector
    const full: ApiFoodDraft = {
      source: 'fatsecret',
      sourceRef: '1477908',
      name: 'Granola bar, chocolate chip',
      brand: 'Acme',
      barcode: '012345678905',
      provenance: 'label',
      per100g: { kcal: 450, proteinG: 8, carbsG: 64, fatG: 18 },
      micros: {},
      portions: [{ name: '1 bar', grams: 40 }],
      nutrientCount: 4,
      searchText: 'Acme',
    };
    const api: FoodApi = {
      ...deadApi([]),
      barcodeFatsecret: async () => ({ ok: true, value: full }),
    };
    const resolved = await resolveBarcode(db, api, '012345678905', { packs, skipPack: true });
    expect(resolved.food?.per100g.proteinG).toBeCloseTo(8);

    // log_food's quick path is the MCP face of the same honest entry
    const viaMcp = await logQuickAdd(db, {
      date: '2026-12-01',
      mealType: 'snack',
      name: 'Granola bar (pack)',
      kcal: 180,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      fiberG: 0,
      sugarG: 0,
      sodiumMg: 0,
    });
    expect(viaMcp.id).toBeGreaterThan(0);

    // the diary entry is untouched (snapshot rule) and the cache holds the full
    // row, which the next scan answers from with zero network
    const after = await getDay(db, '2026-12-01');
    expect(after.totals.kcal).toBeCloseTo(360); // both quick entries, unchanged
    const next = await resolveBarcode(db, deadApi([]), '012345678905', { packs });
    expect(next.via).toBe('cache');
    expect(next.food?.per100g.proteinG).toBeCloseTo(8);
    packs.close();
  });
});

describe('packStatus over tRPC (P14, Data page source)', async () => {
  let dir: string;
  let db: Db;
  beforeEach(async () => {
    dir = await buildFixturePacks();
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reports each artifact state, build date, row count, and dataset versions', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    const app = buildApp(db, { foodApi: deadApi([]), packs, mealforge: null });
    const res = await app.request('/trpc/foods.packStatus');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: {
        data: {
          foodIndex: {
            state: string;
            builtAt: string;
            rows: number;
            datasets: Array<{ name: string }>;
          };
          gtins: { state: string; rows: number };
        };
      };
    };
    expect(body.result.data.foodIndex.state).toBe('serving');
    expect(body.result.data.foodIndex.builtAt).toBe(BUILT_AT);
    expect(body.result.data.foodIndex.rows).toBe(4);
    expect(body.result.data.foodIndex.datasets.map((d) => d.name)).toContain('SR Legacy');
    expect(body.result.data.gtins.state).toBe('serving');
    packs.close();
  });

  it('answers null (the layer is simply absent) when no manifest exists', async () => {
    const app = buildApp(db, { foodApi: deadApi([]), packs: null, mealforge: null });
    const res = await app.request('/trpc/foods.packStatus');
    const body = (await res.json()) as { result: { data: unknown } };
    expect(body.result.data).toBeNull();
  });
});

/** Minimal MCP client over the same app the server builds (stateless HTTP). */
async function mcpCall<T>(
  app: ReturnType<typeof buildApp>,
  name: string,
  args: unknown,
): Promise<T> {
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text
    .split('\n')
    .find((line) => line.startsWith('data:'))
    ?.slice(5)
    .trim();
  const parsed = JSON.parse(dataLine ?? text) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  expect(parsed.result.isError).toBeFalsy();
  return JSON.parse(parsed.result.content[0]?.text ?? 'null') as T;
}

describe('P14 over MCP', async () => {
  let dir: string;
  let db: Db;
  beforeEach(async () => {
    dir = await buildFixturePacks();
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('search_foods returns bundled rows offline and never invents a live merge', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    const app = buildApp(db, { foodApi: deadApi([]), packs, mealforge: null });
    const payload = await mcpCall<{
      local: unknown[];
      bundled: Array<{ sourceRef: string; bundled: boolean; portions: unknown[] }>;
    }>(app, 'search_foods', { query: 'chicken breast', live: false });
    expect(payload.local).toEqual([]);
    expect(payload.bundled).toHaveLength(1);
    expect(payload.bundled[0]).toMatchObject({ sourceRef: '1001', bundled: true });
    expect(payload.bundled[0]?.portions).toHaveLength(2);
    packs.close();
  });

  it('lookup_barcode states the pack answer is kcal-only and can continue to the live chain', async () => {
    const packs = loadBundledPacks({ dir, log: () => undefined });
    const app = buildApp(db, { foodApi: deadApi([]), packs, mealforge: null });
    const packed = await mcpCall<{
      found: boolean;
      via: string;
      packOnly: boolean;
      pack: { name: string; kcalPerServing: number };
      note: string;
    }>(app, 'lookup_barcode', { barcode: '012345678905' });
    expect(packed.found).toBe(true);
    expect(packed.via).toBe('pack');
    expect(packed.packOnly).toBe(true);
    expect(packed.pack.kcalPerServing).toBe(180);
    expect(packed.note).toContain('kcal only — no macro data');

    // skipPack continues to the live sources — all offline here, so the
    // honest miss comes back with the same not-found contract as before
    const live = await mcpCall<{
      found: boolean;
      attempts: Array<{ source: string }>;
      note: string;
    }>(app, 'lookup_barcode', { barcode: '012345678905', skipPack: true });
    expect(live.found).toBe(false);
    // the live chain ran (the pack rung was skipped), and a miss stays an answer
    expect(live.attempts.map((a) => a.source)).toEqual(['fatsecret', 'off']);
    expect(live.note).toContain('custom food');
    packs.close();
  });
});

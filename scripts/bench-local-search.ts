// Local food-search p95 benchmark (AC6: cached/local search p95 < 100 ms).
// Seeds a personal-cache-scale foods table (default 500 rows, ~2 years of
// heavy use), then runs a mixed query set — prefixes, full phrases, typos —
// through the real FTS path and reports percentiles.
//
//   pnpm --dir apps/api exec tsx ../../scripts/bench-local-search.ts [n] [queries]
import { createDb, migrateDb } from '../apps/api/src/db/client';
import { searchFoodRows } from '../apps/api/src/features/foods/fts';
import { upsertFood } from '../apps/api/src/features/foods/service';

const FOOD_COUNT = Number(process.argv[2] ?? 500);
const QUERY_ROUNDS = Number(process.argv[3] ?? 200);

const BASES = [
  'Chicken',
  'Beef',
  'Rice',
  'Oats',
  'Cottage cheese',
  'Greek yogurt',
  'Salmon',
  'Lentils',
  'Banana',
  'Peanut butter',
];
const MODS = [
  'breast',
  'ground',
  'white, cooked',
  'rolled, dry',
  'low-fat 2%',
  'plain, nonfat',
  'fillet',
  'cooked',
  'raw',
  'natural',
];
const BRANDS = ['SomeBrand', 'Kitchen Co', 'Uncle X', 'Happy Farms', ''];

const TYPOS = [
  'chikcen breast',
  'cottage chese',
  'greek yougurt',
  'peanut buter',
  'lentls cooked',
  'salmin fillet',
  'oatz rolled',
  'rise white',
];

function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

async function main(): Promise<void> {
  const db = createDb(':memory:');
  migrateDb(db, new URL('../apps/api/src/db/migrations', import.meta.url).pathname);

  const rand = seededRandom(42);
  const names: string[] = [];
  for (let i = 0; i < FOOD_COUNT; i++) {
    const base = BASES[Math.floor(rand() * BASES.length)]!;
    const mod = MODS[Math.floor(rand() * MODS.length)]!;
    const brand = BRANDS[Math.floor(rand() * BRANDS.length)]!;
    const name = `${base}, ${mod}`;
    names.push(name);
    await upsertFood(db, {
      source: i % 3 === 0 ? 'usda' : i % 3 === 1 ? 'off' : 'user',
      sourceRef: i % 3 === 2 ? null : String(i),
      barcode: i % 3 === 1 ? String(1000000000000 + i).slice(0, 13) : null,
      name,
      brand: brand === '' ? null : brand,
      provenance: i % 3 === 0 ? 'lab' : i % 3 === 1 ? 'label' : 'user',
      nutrientCount: 50 + (i % 60),
      per100g: { kcal: 50 + (i % 200), proteinG: 2 + (i % 20), carbsG: i % 30, fatG: i % 15 },
      micros: { calcium: { name: 'Calcium, Ca', unit: 'mg', value: i % 100 } },
      portions: [{ name: '1 cup', grams: 200 }],
      searchText: `${brand} ${base}`,
    });
  }
  console.log(`seeded ${FOOD_COUNT} foods`);

  // mixed query set: prefixes, phrases, single words, barcodes, typos
  const queries: string[] = [];
  for (let r = 0; r < QUERY_ROUNDS; r++) {
    const name = names[Math.floor(rand() * names.length)]!;
    const [first, ...rest] = name.split(', ');
    const mode = r % 5;
    if (mode === 0)
      queries.push(first.toLowerCase().slice(0, 4)); // prefix
    else if (mode === 1)
      queries.push(name.toLowerCase()); // full phrase
    else if (mode === 2)
      queries.push(`${first.toLowerCase()} ${rest[0]?.split(' ')[0] ?? ''}`.trim());
    else if (mode === 3)
      queries.push(String(1000000000000 + Math.floor(rand() * FOOD_COUNT)).slice(0, 13)); // barcode
    else queries.push(TYPOS[Math.floor(rand() * TYPOS.length)]!); // typo net
  }

  // warm the sqlite caches, then measure
  for (const q of queries.slice(0, 20)) searchFoodRows(db, q);

  const samples: number[] = [];
  for (const q of queries) {
    const t0 = performance.now();
    searchFoodRows(db, q, 20);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const pct = (p: number): string =>
    `${samples[Math.floor((samples.length - 1) * p)]!.toFixed(2)} ms`;

  console.log(`queries: ${samples.length}`);
  console.log(
    `p50: ${pct(0.5)}  p95: ${pct(0.95)}  p99: ${pct(0.99)}  max: ${samples[samples.length - 1]!.toFixed(2)} ms`,
  );

  const p95 = samples[Math.floor((samples.length - 1) * 0.95)]!;
  if (p95 < 100) {
    console.log('PASS: p95 < 100 ms (NFR-2)');
    process.exit(0);
  } else {
    console.log('FAIL: p95 >= 100 ms (NFR-2)');
    process.exit(1);
  }
}

void main();

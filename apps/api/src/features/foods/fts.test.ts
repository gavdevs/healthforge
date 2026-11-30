import { beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from '../../db/client';
import { boundedLevenshtein, searchFoodRows, tokenizeQuery } from './fts';
import { upsertFood } from './service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

function labChicken(db: Db): Promise<unknown> {
  return upsertFood(db, {
    source: 'usda',
    sourceRef: '2759004',
    barcode: null,
    name: 'Chicken, breast, skinless, boneless, raw',
    brand: null,
    provenance: 'lab',
    nutrientCount: 109,
    per100g: { kcal: 120, proteinG: 22.5, carbsG: 0, fatG: 2.6 },
    micros: { calcium: { name: 'Calcium, Ca', unit: 'mg', value: 5 } },
    portions: [{ name: '1 breast', grams: 174 }],
    searchText: 'poultry',
  });
}

function labelChicken(db: Db): Promise<unknown> {
  return upsertFood(db, {
    source: 'off',
    sourceRef: '3017620422003',
    barcode: '3017620422003',
    name: 'Chicken cold cuts',
    brand: 'SomeBrand',
    provenance: 'label',
    nutrientCount: 7,
    per100g: { kcal: 101, proteinG: 17, carbsG: 1, fatG: 3 },
    micros: {},
    portions: [],
    searchText: 'SomeBrand 3017620422003',
  });
}

function userCottage(db: Db): Promise<unknown> {
  return upsertFood(db, {
    source: 'user',
    sourceRef: null,
    barcode: null,
    name: 'Cottage cheese, homemade',
    brand: null,
    provenance: 'user',
    nutrientCount: 4,
    per100g: { kcal: 98, proteinG: 11, carbsG: 3.4, fatG: 4.3 },
    micros: {},
    portions: [{ name: '1 cup', grams: 226 }],
    searchText: '',
  });
}

describe('local FTS search', () => {
  let db: Db;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    await labChicken(db);
    await labelChicken(db);
    await userCottage(db);
  });

  it('prefix queries match ("chick", "cotta")', () => {
    expect(searchFoodRows(db, 'chick').rows.length).toBe(2);
    expect(searchFoodRows(db, 'cotta').rows.length).toBe(1);
  });

  it('ranks lab above label above user for the same terms', () => {
    // both chicken foods match the words; provenance tier decides the order
    const rows = searchFoodRows(db, 'chicken').rows;
    expect(rows.length).toBe(2);
    expect(rows[0]?.provenance).toBe('lab');
    expect(rows[1]?.provenance).toBe('label');

    // brand and searchText are searchable and weighted below the name
    const byBrand = searchFoodRows(db, 'SomeBrand').rows;
    expect(byBrand.length).toBe(1);
    const byBarcode = searchFoodRows(db, '3017620422003');
    expect(byBarcode.barcodeExact).toBe(true);
    expect(byBarcode.rows.length).toBe(1);
  });

  it('trigram stage catches substrings the prefix stage misses', () => {
    // "cheese homemade" hits prefix; "heese" (no prefix match) still finds it
    const rows = searchFoodRows(db, 'heese').rows;
    expect(rows.length).toBe(1);
    expect(rows[0]?.name).toContain('Cottage');
  });

  it('typo tolerance: single-typo queries still resolve (the AC case)', () => {
    // "chikcen" — transposition of "chicken" — needs the edit-distance net
    const rows = searchFoodRows(db, 'chikcen').rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.name.toLowerCase()).toContain('chicken');
    // same for the cottage test case
    const cottage = searchFoodRows(db, 'cottage chese').rows;
    expect(cottage.length).toBe(1);
  });

  it('multi-token AND semantics: both tokens must appear somewhere', () => {
    const rows = searchFoodRows(db, 'chicken breast').rows;
    expect(rows.length).toBe(1);
    expect(rows[0]?.provenance).toBe('lab');
  });
});

describe('boundedLevenshtein', () => {
  it('computes classic distances within the bound', () => {
    expect(boundedLevenshtein('chicken', 'chicken', 2)).toBe(0);
    expect(boundedLevenshtein('chikcen', 'chicken', 2)).toBe(2);
    expect(boundedLevenshtein('cottage', 'cotta', 2)).toBe(2);
    expect(boundedLevenshtein('kitten', 'sitting', 3)).toBe(3);
  });

  it('returns null beyond the bound (early exit)', () => {
    expect(boundedLevenshtein('chicken', 'beef', 2)).toBeNull();
    expect(boundedLevenshtein('abc', 'xyz', 0)).toBeNull();
  });
});

describe('tokenizeQuery', () => {
  it('splits on anything that is not a letter or number, lowercases', () => {
    expect(tokenizeQuery('  Chicken-Breast, "raw"!! 2 ')).toEqual([
      'chicken',
      'breast',
      'raw',
      '2',
    ]);
  });
});

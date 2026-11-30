import { describe, expect, it } from 'vitest';

import { scaleMicros, scalePer100g, sumMicroVectors, sumTotals } from './nutrition';

describe('scalePer100g', () => {
  it('scales per-100g values to the gram quantity', () => {
    const t = scalePer100g(
      { kcal: 200, proteinG: 20, carbsG: 10, fatG: 5, fiberG: 2, sugarG: 4, sodiumMg: 300 },
      250,
    );
    expect(t.kcal).toBeCloseTo(500, 9);
    expect(t.proteinG).toBeCloseTo(50, 9);
    expect(t.carbsG).toBeCloseTo(25, 9);
    expect(t.fatG).toBeCloseTo(12.5, 9);
    expect(t.fiberG).toBeCloseTo(5, 9);
    expect(t.sugarG).toBeCloseTo(10, 9);
    expect(t.sodiumMg).toBeCloseTo(750, 9);
  });

  it('treats missing/null label-tier fields as zero, not NaN', () => {
    const t = scalePer100g({ kcal: 100, proteinG: null }, 100);
    expect(t.kcal).toBeCloseTo(100, 9);
    expect(t.proteinG).toBe(0);
    expect(t.fatG).toBe(0);
    expect(Number.isFinite(t.sodiumMg)).toBe(true);
  });
});

describe('sumTotals', () => {
  it('sums across entries', () => {
    const t = sumTotals([
      scalePer100g({ kcal: 100, proteinG: 10, carbsG: 5, fatG: 2, sodiumMg: 100 }, 200),
      scalePer100g({ kcal: 50, proteinG: 5, carbsG: 25, fatG: 1, sodiumMg: 50 }, 100),
    ]);
    expect(t.kcal).toBeCloseTo(250, 9);
    expect(t.proteinG).toBeCloseTo(25, 9);
    expect(t.carbsG).toBeCloseTo(35, 9);
    expect(t.fatG).toBeCloseTo(5, 9);
    expect(t.sodiumMg).toBeCloseTo(250, 9);
  });
});

describe('micro vectors', () => {
  it('scales and sums per entry, keys shared across sources', () => {
    const micros = {
      calcium: { name: 'Calcium, Ca', unit: 'mg', value: 100 },
      'vitamin-c': { name: 'Vitamin C', unit: 'mg', value: 10 },
    };
    const scaled = [scaleMicros(micros, 150), scaleMicros(micros, 50)];
    const day = sumMicroVectors(scaled);
    expect(day.calcium?.value).toBeCloseTo(200, 9);
    expect(day.calcium?.unit).toBe('mg');
    expect(day['vitamin-c']?.value).toBeCloseTo(20, 9);
    expect(Object.keys(day).sort()).toEqual(['calcium', 'vitamin-c']);
  });

  it('merges disjoint keys without losing entries', () => {
    const day = sumMicroVectors([
      { iron: { name: 'Iron, Fe', unit: 'mg', value: 2 } },
      {},
      { zinc: { name: 'Zinc, Zn', unit: 'mg', value: 1 } },
    ]);
    expect(day.iron?.value).toBeCloseTo(2, 9);
    expect(day.zinc?.value).toBeCloseTo(1, 9);
  });
});

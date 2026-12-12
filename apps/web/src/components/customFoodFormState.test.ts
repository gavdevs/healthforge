import type { FoodCard } from '@healthforge/shared/schemas';
import { describe, expect, it } from 'vitest';

import {
  citationFromSourceUrl,
  numStateFromEditing,
  parseNum,
  sourceUrlFromEditing,
} from './customFoodFormState';

// Review round 1 regression: the edit path hardcoded fiber/sugar/sodium to
// '' so a save nulled those columns. The initial state must carry every
// numeric field from the food being edited.

const customFood: FoodCard = {
  id: 7,
  source: 'user',
  sourceRef: null,
  barcode: null,
  name: 'Thai green curry (restaurant)',
  brand: 'Local spot',
  provenance: 'user',
  nutrientCount: 7,
  per100g: {
    kcal: 145,
    proteinG: 8,
    carbsG: 12,
    fatG: 7,
    fiberG: 2.5,
    sugarG: 3.1,
    sodiumMg: 420,
  },
  portions: [{ name: '1 bowl', grams: 400 }],
  isFavorite: false,
  verified: false,
  sourceUrl: null,
};

describe('numStateFromEditing', () => {
  it('populates every numeric field from the food, including fiber/sugar/sodium', () => {
    const state = numStateFromEditing(customFood);
    expect(state).toEqual({
      kcal: '145',
      proteinG: '8',
      carbsG: '12',
      fatG: '7',
      fiberG: '2.5',
      sugarG: '3.1',
      sodiumMg: '420',
    });
  });

  it('round-trips through parseNum: an untouched edit save preserves every value', () => {
    const state = numStateFromEditing(customFood);
    const saved = {
      kcal: parseNum(state.kcal),
      proteinG: parseNum(state.proteinG),
      carbsG: parseNum(state.carbsG),
      fatG: parseNum(state.fatG),
      fiberG: parseNum(state.fiberG),
      sugarG: parseNum(state.sugarG),
      sodiumMg: parseNum(state.sodiumMg),
    };
    expect(saved).toEqual(customFood.per100g);
  });

  it('empty state for creating (no editing target), sparse foods stay sparse', () => {
    expect(numStateFromEditing(undefined)).toEqual({
      kcal: '',
      proteinG: '',
      carbsG: '',
      fatG: '',
      fiberG: '',
      sugarG: '',
      sodiumMg: '',
    });
    const sparse = numStateFromEditing({
      ...customFood,
      per100g: { kcal: 90, proteinG: 4 },
    });
    expect(sparse.fiberG).toBe('');
    expect(sparse.sugarG).toBe('');
    expect(sparse.sodiumMg).toBe('');
    // sparse values the user leaves untouched become null on save, as
    // before — parseNum('') is undefined, which the schema nullishes
    expect(parseNum(sparse.fiberG)).toBeUndefined();
  });
});

describe('source citation form state', () => {
  it('prefills the stored URL when editing and stays empty when creating', () => {
    expect(sourceUrlFromEditing(undefined)).toBe('');
    expect(sourceUrlFromEditing(customFood)).toBe('');
    expect(
      sourceUrlFromEditing({
        ...customFood,
        provenance: 'label',
        sourceUrl: 'https://mobettahs.example/nutrition',
      }),
    ).toBe('https://mobettahs.example/nutrition');
  });

  it('a non-empty URL saves the citation and label tier; empty saves neither', () => {
    expect(citationFromSourceUrl('')).toEqual({});
    expect(citationFromSourceUrl('   ')).toEqual({});
    expect(citationFromSourceUrl(' https://mobettahs.example/nutrition ')).toEqual({
      sourceUrl: 'https://mobettahs.example/nutrition',
      provenance: 'label',
    });
  });
});

describe('parseNum', () => {
  it('accepts non-negative finite numbers', () => {
    expect(parseNum('0')).toBe(0);
    expect(parseNum('12.5')).toBe(12.5);
    expect(parseNum(' 3 ')).toBe(3);
    expect(parseNum('1e9')).toBe(1_000_000_000);
  });

  it('rejects empty, negative, and non-numeric input', () => {
    expect(parseNum('')).toBeUndefined();
    expect(parseNum('  ')).toBeUndefined();
    expect(parseNum('-1')).toBeUndefined();
    expect(parseNum('abc')).toBeUndefined();
    expect(parseNum('nope')).toBeUndefined();
  });
});

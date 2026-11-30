import { describe, expect, it } from 'vitest';

import { LogMealforgeRecipeSchema, SaveRecipeMapSchema, SetCookedWeightSchema } from '../schemas';
import { parseQuantityToGrams } from './quantityParse';

// The mapping screen's grams guess (FR-11 / spec §8): mass-unit arithmetic,
// nothing more. The card's worked example is the anchor: "2 lbs" → 907 g.

describe('parseQuantityToGrams', () => {
  it("parses the card's worked example: 2 lbs → 907 g", () => {
    // 2 × 453.59237 = 907.18
    expect(parseQuantityToGrams(2, 'lbs')).toBeCloseTo(907.18, 2);
    expect(parseQuantityToGrams(2, 'lb')).toBeCloseTo(907.18, 2);
  });

  it('parses the mass units with plural and case folding', () => {
    expect(parseQuantityToGrams(1.5, 'lb')).toBeCloseTo(680.39, 2);
    expect(parseQuantityToGrams(16, 'OZ.')).toBeCloseTo(453.59, 2);
    expect(parseQuantityToGrams(500, 'g')).toBe(500);
    expect(parseQuantityToGrams(1, 'Kilograms')).toBe(1000);
    expect(parseQuantityToGrams(4, 'Clove')).toBeCloseTo(12, 2);
    expect(parseQuantityToGrams(1, 'pound')).toBeCloseTo(453.59, 2);
    expect(parseQuantityToGrams(1, 'Pounds')).toBeCloseTo(453.59, 2);
  });

  it('refuses food-dependent and missing units — no invented densities', () => {
    // cups, cans, tbsp are volume: their grams depend on the food, so the
    // parser hands those lines back to the owner (null = "no guess")
    expect(parseQuantityToGrams(2, 'cups')).toBeNull();
    expect(parseQuantityToGrams(2, 'can')).toBeNull();
    expect(parseQuantityToGrams(3, 'tbsp')).toBeNull();
    // bare counts ("2 eggs") are equally food-dependent
    expect(parseQuantityToGrams(2, null)).toBeNull();
    expect(parseQuantityToGrams(2, '')).toBeNull();
    expect(parseQuantityToGrams(2, 'to taste')).toBeNull();
  });

  it('refuses implausible quantities', () => {
    expect(parseQuantityToGrams(null, 'lb')).toBeNull();
    expect(parseQuantityToGrams(0, 'lb')).toBeNull();
    expect(parseQuantityToGrams(-1, 'lb')).toBeNull();
    expect(parseQuantityToGrams(Number.POSITIVE_INFINITY, 'lb')).toBeNull();
    expect(parseQuantityToGrams(Number.NaN, 'lb')).toBeNull();
  });
});

describe('recipe bridge schemas — the refusals', () => {
  it('save-map enforces the both-or-neither rule per row', () => {
    expect(
      SaveRecipeMapSchema.safeParse({
        recipeId: 1,
        rows: [{ mapId: 1, foodId: 5, grams: 907 }],
      }).success,
    ).toBe(true);
    // half-mapped rows are refused, never guessed
    expect(
      SaveRecipeMapSchema.safeParse({
        recipeId: 1,
        rows: [{ mapId: 1, foodId: 5, grams: null }],
      }).success,
    ).toBe(false);
    expect(
      SaveRecipeMapSchema.safeParse({
        recipeId: 1,
        rows: [{ mapId: 1, foodId: null, grams: 907 }],
      }).success,
    ).toBe(false);
    // fully unmapped rows are legitimate (partial mapping is allowed)
    expect(
      SaveRecipeMapSchema.safeParse({
        recipeId: 1,
        rows: [{ mapId: 1, foodId: null, grams: null }],
      }).success,
    ).toBe(true);
    // an empty save is a no-op the API should never see
    expect(SaveRecipeMapSchema.safeParse({ recipeId: 1, rows: [] }).success).toBe(false);
  });

  it('cooked weight is positive or null (clear), never zero or negative', () => {
    expect(SetCookedWeightSchema.safeParse({ recipeId: 1, cookedWeightGrams: 1400 }).success).toBe(
      true,
    );
    expect(SetCookedWeightSchema.safeParse({ recipeId: 1, cookedWeightGrams: null }).success).toBe(
      true,
    );
    expect(SetCookedWeightSchema.safeParse({ recipeId: 1, cookedWeightGrams: 0 }).success).toBe(
      false,
    );
    expect(SetCookedWeightSchema.safeParse({ recipeId: 1, cookedWeightGrams: -5 }).success).toBe(
      false,
    );
  });

  it('chat logging wants exactly one of grams or portions', () => {
    expect(
      LogMealforgeRecipeSchema.safeParse({ mealType: 'dinner', recipeId: 58, grams: 412 }).success,
    ).toBe(true);
    expect(
      LogMealforgeRecipeSchema.safeParse({ mealType: 'dinner', recipeId: 58, portions: 0.5 })
        .success,
    ).toBe(true);
    expect(
      LogMealforgeRecipeSchema.safeParse({
        mealType: 'dinner',
        recipeId: 58,
        grams: 412,
        portions: 1,
      }).success,
    ).toBe(false);
    expect(LogMealforgeRecipeSchema.safeParse({ mealType: 'dinner', recipeId: 58 }).success).toBe(
      false,
    );
  });
});

import { z } from 'zod';

import { MealTypeSchema } from './diary';
import { DateKeySchema, FoodProvenanceSchema } from './foods';

// The mealforge bridge (FR-11, spec §8): mealforge stays the recipe base;
// HealthForge mirrors a recipe read-only and owns the nutrition layer on its
// side. These schemas cover the mealforge wire shapes (verified live
// 2026-11-29: tRPC over HTTP GET, raw-JSON input, no transformer), the local
// mirror + map views the web consumes, and the inputs for import, mapping
// save, cooked weight, and chat logging.
//
// Wire validation is deliberately loose beyond what we rely on (ids, servings,
// quantities): Chef's prose length is mealforge's business, not ours.

// ---- mealforge wire shapes ----

export const MealforgeIngredientSchema = z.object({
  id: z.number().int(),
  name: z.string().min(1),
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  section: z.string(),
  sortOrder: z.number().int(),
});
export type MealforgeIngredient = z.infer<typeof MealforgeIngredientSchema>;

export const MealforgeRecipeSummarySchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  description: z.string(),
  servings: z.number().int().positive().max(200),
  prepMinutes: z.number().int().nullable(),
  cookMinutes: z.number().int().nullable(),
  tags: z.array(z.string()),
  mealTypes: z.array(z.string()),
  isFavorite: z.boolean(),
  createdAt: z.string(),
});
export type MealforgeRecipeSummary = z.infer<typeof MealforgeRecipeSummarySchema>;

export const MealforgeRecipeDetailSchema = MealforgeRecipeSummarySchema.extend({
  stepsMarkdown: z.string(),
  ingredients: z.array(MealforgeIngredientSchema),
});
export type MealforgeRecipeDetail = z.infer<typeof MealforgeRecipeDetailSchema>;

// ---- the mirror ----

export const RecipeMatchStateSchema = z.enum(['needs-mapping', 'mapped']);
export type RecipeMatchState = z.infer<typeof RecipeMatchStateSchema>;

/** Core macros as plain nonneg numbers — the computed recipe nutrition shape. */
const MacroValuesSchema = z.object({
  kcal: z.number().finite().nonnegative(),
  proteinG: z.number().finite().nonnegative(),
  carbsG: z.number().finite().nonnegative(),
  fatG: z.number().finite().nonnegative(),
  fiberG: z.number().finite().nonnegative(),
  sugarG: z.number().finite().nonnegative(),
  sodiumMg: z.number().finite().nonnegative(),
});

/** A mapped recipe's nutrition, recomputed from the live map rows at read. */
export const RecipeNutritionSchema = z.object({
  /** whole-recipe totals summed from the mapped foods at their grams */
  totals: MacroValuesSchema,
  /** sum of the mapped grams — the raw ingredient weight */
  rawGrams: z.number().finite().nonnegative(),
  /** the owner's one-time pot weigh-in, when entered */
  cookedWeightGrams: z.number().finite().positive().nullable(),
  /** what the scale actually measures: cooked weight when present, else raw */
  basisGrams: z.number().finite().positive().nullable(),
  per100gRaw: MacroValuesSchema.nullable(),
  perCookedGram: MacroValuesSchema.nullable(),
  perPortion: MacroValuesSchema.nullable(),
});
export type RecipeNutrition = z.infer<typeof RecipeNutritionSchema>;

/** The compact food identity a map row shows once mapped. */
export const MappedFoodCardSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  provenance: FoodProvenanceSchema,
  nutrientCount: z.number().int().nonnegative(),
  per100g: z.object({
    kcal: z.number().nullable(),
    proteinG: z.number().nullable(),
    carbsG: z.number().nullable(),
    fatG: z.number().nullable(),
  }),
});
export type MappedFoodCard = z.infer<typeof MappedFoodCardSchema>;

/** One ingredient line of the mapping screen: the line, and your mapping. */
export const RecipeMapRowSchema = z.object({
  id: z.number().int(),
  sortOrder: z.number().int(),
  /** the rendered mealforge line, e.g. "1.5 lb ground beef" */
  ingredientText: z.string(),
  /** mealforge's quantity + unit verbatim — the grams parser's input */
  quantity: z.number().nullable(),
  unit: z.string().nullable(),
  mappedFood: MappedFoodCardSchema.nullable(),
  grams: z.number().finite().positive().nullable(),
});
export type RecipeMapRow = z.infer<typeof RecipeMapRowSchema>;

/** The mirror row as the Recipes section lists it. */
export const RecipeMirrorCardSchema = z.object({
  id: z.number().int(),
  mealforgeRecipeId: z.number().int().positive(),
  title: z.string(),
  servings: z.number().int().positive(),
  cookedWeightGrams: z.number().finite().positive().nullable(),
  matchState: RecipeMatchStateSchema,
  syncedAt: z.string(),
  lineCount: z.number().int().nonnegative(),
  mappedCount: z.number().int().nonnegative(),
});
export type RecipeMirrorCard = z.infer<typeof RecipeMirrorCardSchema>;

/** The full mapping-screen view: mirror + rows + computed nutrition. */
export const RecipeMapViewSchema = z.object({
  recipe: RecipeMirrorCardSchema,
  rows: z.array(RecipeMapRowSchema),
  nutrition: RecipeNutritionSchema.nullable(),
});
export type RecipeMapView = z.infer<typeof RecipeMapViewSchema>;

// ---- inputs ----

export const ImportMealforgeRecipeSchema = z.object({
  mealforgeRecipeId: z.number().int().positive(),
});
export type ImportMealforgeRecipeInput = z.infer<typeof ImportMealforgeRecipeSchema>;

/**
 * Save the mapping the owner confirmed, row by row. A row is either fully
 * mapped (food + grams) or fully unmapped (both null) — the both-or-neither
 * rule refuses half-mapped rows instead of guessing the missing half. The
 * recipe flips to `mapped` only when every row is mapped.
 */
export const SaveRecipeMapSchema = z
  .object({
    recipeId: z.number().int().positive(),
    rows: z
      .array(
        z.object({
          mapId: z.number().int().positive(),
          foodId: z.number().int().positive().nullable(),
          grams: z.number().finite().positive().max(100_000).nullable(),
        }),
      )
      .min(1)
      .max(100),
  })
  .refine(
    (input) => input.rows.every((r) => (r.foodId === null) === (r.grams === null)),
    'each row is fully mapped (food + grams) or fully unmapped — never half',
  );
export type SaveRecipeMapInput = z.infer<typeof SaveRecipeMapSchema>;

/** Enter (or clear, with null) the one-time cooked pot weight. */
export const SetCookedWeightSchema = z.object({
  recipeId: z.number().int().positive(),
  cookedWeightGrams: z.number().finite().positive().max(1_000_000).nullable(),
});
export type SetCookedWeightInput = z.infer<typeof SetCookedWeightSchema>;

/**
 * Chat logging (spec §8.4): grams or portions of a mapped recipe to a meal
 * occasion. recipeId is the mealforge recipe id Coach knows — the same id
 * import_mealforge_recipe takes. NOT retry-safe: a repeat double-logs.
 */
export const LogMealforgeRecipeSchema = z
  .object({
    date: DateKeySchema.optional(),
    mealType: MealTypeSchema,
    recipeId: z.number().int().positive(),
    grams: z.number().finite().positive().max(100_000).optional(),
    portions: z.number().finite().positive().max(100).optional(),
  })
  .refine(
    (input) => (input.grams !== undefined) !== (input.portions !== undefined),
    'pass either grams or portions, not both',
  );
export type LogMealforgeRecipeInput = z.infer<typeof LogMealforgeRecipeSchema>;

import { z } from 'zod';

import { isValidDateKey } from '../utils/dates';

// Food domain schemas — consumed by the API's tRPC inputs and shared by the
// web for result-shaping (spec §5 `foods` row, §2.1 provenance tiers).

// 'recipe' arrives with the P5 bridge: a mapped mealforge recipe becomes a
// food row keyed by sourceRef 'mealforge:<id>'; 'fatsecret' is the P8 third
// live source (label-tier data behind optional keys)
export const FoodSourceSchema = z.enum(['usda', 'off', 'fatsecret', 'user', 'recipe']);
export type FoodSource = z.infer<typeof FoodSourceSchema>;

/** The live (API) sources a search result can come from. */
export const LiveSourceSchema = z.enum(['usda', 'off', 'fatsecret']);
export type LiveSource = z.infer<typeof LiveSourceSchema>;

export const FoodProvenanceSchema = z.enum(['lab', 'label', 'user', 'recipe']);
export type FoodProvenance = z.infer<typeof FoodProvenanceSchema>;

/** Nonneg, finite, and not NaN — guard against API junk before it hits SQLite. */
const nutr = z.number().finite().nonnegative();

/** Per-100g core values; label data legitimately lacks fields. */
export const Per100gSchema = z.object({
  kcal: nutr.nullish(),
  proteinG: nutr.nullish(),
  carbsG: nutr.nullish(),
  fatG: nutr.nullish(),
  fiberG: nutr.nullish(),
  sugarG: nutr.nullish(),
  sodiumMg: nutr.nullish(),
});
export type Per100gValuesInput = z.infer<typeof Per100gSchema>;

export const PortionSchema = z.object({
  name: z.string().min(1).max(64),
  grams: z.number().finite().positive().max(100_000),
});
export type Portion = z.infer<typeof PortionSchema>;

export const MicroEntrySchema = z.object({
  name: z.string().min(1),
  unit: z.string().min(1).max(16),
  value: z.number().finite().nonnegative(),
});

/** A food row as the UI consumes it (search results, recents, detail). */
export const FoodCardSchema = z.object({
  id: z.number().int(),
  source: FoodSourceSchema,
  sourceRef: z.string().nullable(),
  barcode: z.string().nullable(),
  name: z.string(),
  brand: z.string().nullable(),
  provenance: FoodProvenanceSchema,
  nutrientCount: z.number().int().nonnegative(),
  per100g: Per100gSchema,
  portions: z.array(PortionSchema),
  isFavorite: z.boolean(),
  verified: z.boolean(),
  /** only set on detail fetches, not list rows */
  micros: z.record(z.string(), MicroEntrySchema).optional(),
});
export type FoodCard = z.infer<typeof FoodCardSchema>;

/**
 * A live (uncached) search result. Enough to badge the row and, on selection,
 * re-fetch the authoritative detail — selection always re-fetches, so this
 * preview never becomes the stored nutrition data.
 */
export const LiveFoodSchema = z.object({
  source: LiveSourceSchema,
  sourceRef: z.string(),
  name: z.string(),
  brand: z.string().nullable(),
  barcode: z.string().nullable(),
  provenance: FoodProvenanceSchema,
  nutrientCount: z.number().int().nonnegative(),
  per100g: Per100gSchema,
  portions: z.array(PortionSchema),
  /** true when the same source+ref is already in the local cache */
  cached: z.boolean(),
  /**
   * P14: answered from the bundled on-device index instead of the network.
   * Same identity as a live row (source + sourceRef), different lane.
   */
  bundled: z.boolean().optional(),
  /**
   * P14: the full micro vector a bundled row carries (the artifact is the
   * same sourced data the live detail call returns). Live preview rows still
   * leave this absent — they carry only the search response's nutrients.
   */
  micros: z.record(z.string(), MicroEntrySchema).optional(),
});
export type LiveFood = z.infer<typeof LiveFoodSchema>;

export const LiveSourceResultSchema = z.object({
  source: LiveSourceSchema,
  available: z.boolean(),
  /** human-readable reason when unavailable (timeout, 503, DNS, disabled) */
  unavailableReason: z.string().nullable(),
  results: z.array(LiveFoodSchema),
});
export type LiveSourceResult = z.infer<typeof LiveSourceResultSchema>;

/**
 * P12: a single live food's household portions, fetched lazily (one detail call
 * per row the owner opens, cached thereafter). `portions` is empty when the
 * source genuinely offers none — the UI says so and takes grams instead of
 * inventing a portion size. `cached` says whether answering cost a network call.
 */
export const FoodPortionsResultSchema = z.object({
  source: LiveSourceSchema,
  sourceRef: z.string(),
  portions: z.array(PortionSchema),
  cached: z.boolean(),
});
export type FoodPortionsResult = z.infer<typeof FoodPortionsResultSchema>;

/**
 * A micro the owner types in is strict: a typo'd field is refused, not
 * silently dropped. The tolerant `MicroEntrySchema` stays that way — it also
 * parses stored rows and the device contract, where extra keys are harmless.
 */
const CustomMicroEntrySchema = z.strictObject({
  name: z.string().min(1),
  unit: z.string().min(1).max(16),
  value: nutr,
});

/** A food the user creates in-app (FR-3). */
export const CustomFoodInputSchema = z.object({
  name: z.string().min(1).max(200),
  brand: z.string().max(120).nullish(),
  per100g: Per100gSchema,
  portions: z.array(PortionSchema).max(20).default([]),
  /** Canonical slugs (`sodium`, `vitamin-b6`, …); units are stored verbatim. */
  micros: z.record(z.string().min(1), CustomMicroEntrySchema).optional(),
});
export type CustomFoodInput = z.infer<typeof CustomFoodInputSchema>;

export const UpdateCustomFoodSchema = CustomFoodInputSchema.extend({
  id: z.number().int().positive(),
});
export type UpdateCustomFoodInput = z.infer<typeof UpdateCustomFoodSchema>;

export const BarcodeSchema = z.string().regex(/^\d{8,14}$/, 'barcode is 8–14 digits');

export const DateKeySchema = z.string().refine(isValidDateKey, 'expected YYYY-MM-DD');

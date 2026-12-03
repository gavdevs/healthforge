import { z } from 'zod';

import { DateKeySchema } from './foods';

// Diary domain (FR-1) — grams-first quantities, snapshot rule enforced at the
// service layer, occasions fixed to the four meal types.

export const MealTypeSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);
export type MealType = z.infer<typeof MealTypeSchema>;

export const MEAL_TYPES = MealTypeSchema.options;

export const EntryQuantitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('grams'), grams: z.number().finite().positive().max(100_000) }),
  z.object({ kind: z.literal('portion'), portionName: z.string().min(1) }),
]);
export type EntryQuantity = z.infer<typeof EntryQuantitySchema>;

export const LogFoodSchema = z.object({
  date: DateKeySchema,
  mealType: MealTypeSchema,
  foodId: z.number().int().positive(),
  quantity: EntryQuantitySchema,
});
export type LogFoodInput = z.infer<typeof LogFoodSchema>;

/** Quick-add: kcal + macros totals only, no food behind the entry (FR-1). */
export const QuickAddSchema = z.object({
  date: DateKeySchema,
  mealType: MealTypeSchema,
  name: z.string().min(1).max(120).default('Quick add'),
  kcal: z.number().finite().nonnegative(),
  proteinG: z.number().finite().nonnegative().optional(),
  carbsG: z.number().finite().nonnegative().optional(),
  fatG: z.number().finite().nonnegative().optional(),
  fiberG: z.number().finite().nonnegative().optional(),
  sugarG: z.number().finite().nonnegative().default(0),
  sodiumMg: z.number().finite().nonnegative().optional(),
  sugarAlcoholG: z.number().finite().nonnegative().optional(),
  includesFiber: z.boolean().optional(),
  includesSugarAlcohols: z.boolean().optional(),
});
export type QuickAddInput = z.infer<typeof QuickAddSchema>;

export const UpdateEntrySchema = z.object({
  id: z.number().int().positive(),
  mealType: MealTypeSchema.optional(),
  quantity: EntryQuantitySchema.optional(),
});
export type UpdateEntryInput = z.infer<typeof UpdateEntrySchema>;

export const DeleteEntrySchema = z.object({ id: z.number().int().positive() });

export const CopyMealSchema = z.object({
  fromDate: DateKeySchema,
  mealType: MealTypeSchema,
  toDate: DateKeySchema,
});
export type CopyMealInput = z.infer<typeof CopyMealSchema>;

export const CopyDaySchema = z.object({
  fromDate: DateKeySchema,
  toDate: DateKeySchema,
});
export type CopyDayInput = z.infer<typeof CopyDaySchema>;

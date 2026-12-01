import { z } from 'zod';

// Settings-level goals for the diary's live totals (FR-1). The full plan
// lifecycle (Coach-pushed weekly plans) is P2 — this is the simple bar the
// diary measures the day against until then.

export const GoalsSchema = z.object({
  kcal: z.number().finite().positive().max(20_000).nullish(),
  proteinG: z.number().finite().nonnegative().max(1_000).nullish(),
  carbsG: z.number().finite().nonnegative().max(2_000).nullish(),
  fatG: z.number().finite().nonnegative().max(1_000).nullish(),
});
export type Goals = z.infer<typeof GoalsSchema>;

export const SetGoalsSchema = GoalsSchema.refine(
  (g) => g.kcal != null || g.proteinG != null || g.carbsG != null || g.fatG != null,
  'at least one goal value is required',
);
export type SetGoalsInput = z.infer<typeof SetGoalsSchema>;

// The water tracker's daily goal (FR-7): a settings-level tunable, defaulting
// in code so a fresh database needs no seeding step.

export const WaterConfigSchema = z.object({
  /** ml per day the goal bar measures against */
  goalMl: z.number().finite().positive().max(10_000),
});
export type WaterConfig = z.infer<typeof WaterConfigSchema>;

export const DEFAULT_WATER_CONFIG: WaterConfig = { goalMl: 2_500 };

// Display units (P12). Storage is always metric — grams, ml, cm, kg — and the
// preference only decides how those numbers are rendered. `us` is the owner's
// default ("I don't use metric except for when weighing things"); `metric`
// keeps the old readouts available.
export const UnitsDisplaySchema = z.enum(['us', 'metric']);
export type UnitsDisplay = z.infer<typeof UnitsDisplaySchema>;

export const DEFAULT_UNITS_DISPLAY: UnitsDisplay = 'us';

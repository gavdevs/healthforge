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

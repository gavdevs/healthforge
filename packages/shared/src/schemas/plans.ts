import { z } from 'zod';

import { diffDays, isValidDateKey } from '../utils/dates';
import { DateKeySchema } from './foods';

// Nutrition plan lifecycle (FR-8). Coach pushes a weekly plan over MCP; exactly
// one plan is active at a time (partial unique index, mealforge pattern);
// history is preserved and browsable with a per-day planned-vs-actual overlay.
// kcal is the authoritative target; macro grams are coaching guidance.

export const MacroTargetsSchema = z.object({
  kcal: z.number().finite().positive().max(20_000),
  proteinG: z.number().finite().nonnegative().max(1_000),
  carbsG: z.number().finite().nonnegative().max(2_000),
  fatG: z.number().finite().nonnegative().max(1_000),
});
export type MacroTargets = z.infer<typeof MacroTargetsSchema>;

/**
 * Per-day target overrides keyed by full date ("YYYY-MM-DD") inside the plan
 * week — a weekly budget with per-day overrides (FR-8). Values are partial:
 * only the overridden fields are replaced.
 */
export const PerDayTargetsSchema = z.record(z.string(), MacroTargetsSchema.partial());
export type PerDayTargets = z.infer<typeof PerDayTargetsSchema>;

export const PushNutritionPlanSchema = z
  .object({
    name: z.string().trim().min(1).max(120).nullish(),
    /** first user-local day the plan's targets apply */
    weekStart: DateKeySchema,
    targets: MacroTargetsSchema,
    perDay: PerDayTargetsSchema.default({}),
    /** informational floor the coach wants adherence watched against */
    proteinFloorG: z.number().finite().nonnegative().max(1_000).nullish(),
    /** signed goal rate the engine should suggest around (kg/week) */
    rateGoalKgPerWeek: z.number().finite().min(-2).max(2).nullish(),
    /** plain-language reasoning, stored verbatim with the plan (FR-8) */
    rationale: z.string().trim().min(1).max(2_000),
  })
  .superRefine((p, ctx) => {
    for (const date of Object.keys(p.perDay)) {
      if (!isValidDateKey(date)) {
        ctx.addIssue({
          code: 'custom',
          message: `perDay key "${date}" is not a valid YYYY-MM-DD date`,
        });
        continue;
      }
      const offset = diffDays(date, p.weekStart);
      if (offset < 0 || offset > 6) {
        ctx.addIssue({
          code: 'custom',
          message: `perDay key "${date}" is outside the plan week (${p.weekStart}..${diffDays(date, p.weekStart) < 0 ? 'before' : 'after'} weekStart)`,
        });
      }
    }
  });
export type PushNutritionPlanInput = z.infer<typeof PushNutritionPlanSchema>;

/** Close out a plan week; omits id = the active plan (FR-8). */
export const CompleteNutritionPlanSchema = z.object({
  id: z.number().int().positive().nullish(),
});

export type PlanPushSource = 'coach' | 'manual' | 'auto';

/**
 * Why a plan stopped being the active one. Every write that flips a row to
 * `completed` records its own reason, so "no active plan" is always traceable:
 * `push` (the next week archived it), `manual` (the web's complete button),
 * `mcp` (Coach over MCP) and `rollover` (reserved for a time-based rollover —
 * no writer exists yet). Rows completed before this trail existed read `null`,
 * which is honest: the reason was never recorded.
 */
export const PLAN_COMPLETION_REASONS = ['rollover', 'push', 'manual', 'mcp'] as const;
export type PlanCompletionReason = (typeof PLAN_COMPLETION_REASONS)[number];

/** A plan row as the web UI and MCP history views consume it. */
export interface NutritionPlanView {
  id: number;
  name: string | null;
  status: 'active' | 'completed';
  weekStart: string;
  targets: MacroTargets;
  perDay: PerDayTargets;
  proteinFloorG: number | null;
  rateGoalKgPerWeek: number | null;
  rationale: string;
  pushedBy: PlanPushSource;
  /** epoch ms */
  createdAt: number;
  /** epoch ms, set when archived */
  completedAt: number | null;
  /** why it was archived; null when completed before the trail existed */
  completedReason: PlanCompletionReason | null;
}

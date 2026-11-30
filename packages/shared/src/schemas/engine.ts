import { z } from 'zod';

// Engine tunables (master spec §7, defaults §10.3). Every constant here is a
// dial, not a scientific claim: they ship as defaults with property tests,
// and the owner tunes them against real data later (spec §10 open item 3).

/** The raw tunable fields, refinements applied after (partial() needs this). */
export const EngineConfigFieldsSchema = z.object({
  /** trailing intake/weight window for the expenditure estimate */
  windowDays: z.number().int().finite().positive().max(60).default(14),
  /** per-week target change cap — small changes, never big cuts */
  adjustmentCapKcalPerDay: z.number().finite().positive().max(5_000).default(300),
  /** hard floor; hitting it flags "switch to maintenance / reverse" */
  calorieFloorKcal: z.number().finite().positive().max(10_000).default(1_500),
  /** below this fraction of window days logged → no suggestion at all */
  completenessGate: z.number().finite().positive().max(1).default(0.8),
  /** goal rates faster than this (% bodyweight/week) get an explanatory flag */
  rateCeilingPctPerWeek: z.number().finite().positive().max(5).default(1.0),
  /** classic ≈3,500 kcal/lb tissue figure */
  fatDensityKcalPerKg: z.number().finite().positive().max(20_000).default(7_700),
  leanDensityKcalPerKg: z.number().finite().positive().max(5_000).default(1_000),
  /** a day logging less than this counts as not-logged (implausible pattern) */
  minLoggedKcalPerDay: z.number().finite().nonnegative().max(5_000).default(500),
  /** fat/lean blend anchors (spec §7): slow loss → higher fat fraction */
  slowPctPerWeek: z.number().finite().nonnegative().max(5).default(0.2),
  fastPctPerWeek: z.number().finite().positive().max(10).default(1.5),
  fatFractionAtSlow: z.number().finite().positive().max(1).default(0.9),
  fatFractionAtFast: z.number().finite().positive().max(1).default(0.5),
  /** hold-protein fallback when no plan exists (g per kg bodyweight) */
  defaultProteinGPerKg: z.number().finite().positive().max(4).default(1.6),
  /** non-protein energy fraction routed to carbs when no plan preference exists */
  defaultCarbEnergyFraction: z.number().finite().positive().max(1).default(0.65),
  /** minimum trend span (days) before the engine suggests anything */
  minTrendSpanDays: z.number().int().finite().positive().max(30).default(7),
});

/** Partial update shape for the settings mutation. */
export const EngineConfigPartialSchema = EngineConfigFieldsSchema.partial();
export type EngineConfigPartialInput = z.infer<typeof EngineConfigPartialSchema>;

export const EngineConfigSchema = EngineConfigFieldsSchema.refine(
  (c) => c.fastPctPerWeek > c.slowPctPerWeek,
  {
    message: 'fastPctPerWeek must exceed slowPctPerWeek (blend curve anchors)',
  },
).refine((c) => c.fatFractionAtFast <= c.fatFractionAtSlow, {
  message: 'fatFractionAtFast must be ≤ fatFractionAtSlow (slow loss is fattier)',
});
export type EngineConfig = z.infer<typeof EngineConfigSchema>;

export const DEFAULT_ENGINE_CONFIG: EngineConfig = EngineConfigSchema.parse({});

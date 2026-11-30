import { z } from 'zod';

import { DateKeySchema } from './foods';

// Weight logging (FR-4) + the trend tunables (spec §7 trend-weight only).

export const WeightLogSchema = z.object({
  date: DateKeySchema,
  kg: z.number().finite().positive().min(20).max(400),
  notes: z.string().max(500).nullish(),
});
export type WeightLogInput = z.infer<typeof WeightLogSchema>;

/** Trend tunables live in settings and are marked defaults, not claims. */
export const TrendConfigSchema = z.object({
  /** EWMA half-life in days — default 7 (spec §7) */
  halfLifeDays: z.number().finite().positive().max(120).default(7),
  /** trailing window for the rate readout, days — default 14 */
  rateWindowDays: z.number().int().finite().positive().max(90).default(14),
});
export type TrendConfig = z.infer<typeof TrendConfigSchema>;

export const DEFAULT_TREND_CONFIG: TrendConfig = TrendConfigSchema.parse({});

export const WeightSeriesSchema = z.object({
  days: z.number().int().positive().max(1095).default(90),
});

/** Display unit only — storage is always kg. */
export const WeightUnitSchema = z.enum(['kg', 'lb']).default('kg');
export type WeightUnit = z.infer<typeof WeightUnitSchema>;

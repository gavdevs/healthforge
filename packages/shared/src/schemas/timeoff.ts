import { z } from 'zod';

import { diffDays } from '../utils/dates';
import { DateKeySchema } from './foods';

// Time-off windows (Almanac-inspired, spec §7 guardrails): a stretch of days
// (vacation, illness) excluded from the engine's averages and flagged in the
// weekly summary instead of dragging the expenditure estimate around.

export const TimeOffWindowSchema = z
  .object({
    startDate: DateKeySchema,
    endDate: DateKeySchema,
    label: z.string().trim().min(1).max(120).default('Time off'),
    notes: z.string().max(500).nullish(),
  })
  .refine((w) => diffDays(w.endDate, w.startDate) >= 0, {
    message: 'endDate must be on or after startDate',
  });
export type TimeOffWindowInput = z.infer<typeof TimeOffWindowSchema>;

export interface TimeOffWindowView {
  id: number;
  startDate: string;
  endDate: string;
  label: string;
  notes: string | null;
}

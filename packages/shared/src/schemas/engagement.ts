import { z } from 'zod';

import { DateKeySchema } from './foods';

// Engagement instrumentation — local only (spec: engagement delta). An event
// says what one client surface observed, nothing about who: `device` is a
// label (`web`, `lp3`) and never a fingerprint, there is no free text, and
// `at` is the client's own epoch-ms clock. The API stores these rows in the
// local SQLite file and derives one rollup row per local Monday-anchored week;
// no event is posted anywhere else.

export const SessionEventKindSchema = z.enum([
  'app_open',
  'restart_screen_shown',
  'door_chosen',
  'set_logged',
  'session_abandoned',
  'session_finished',
]);
export type SessionEventKind = z.infer<typeof SessionEventKindSchema>;

export const SessionDoorSchema = z.enum(['one_set', 'planned', 'plan_plus_finisher']);
export type SessionDoor = z.infer<typeof SessionDoorSchema>;

/**
 * One observed session event. `secondsToFirstSet` is null/absent when the
 * surface could not measure it — never 0 as a stand-in for unknown. `door`
 * belongs to `door_chosen` alone; the refinement below refuses it anywhere
 * else rather than silently dropping the field.
 */
export const SessionEventSchema = z
  .object({
    device: z.string().trim().min(1).max(16),
    at: z.number().int().nonnegative(),
    kind: SessionEventKindSchema,
    door: SessionDoorSchema.optional(),
    secondsToFirstSet: z.number().int().min(0).max(86_400).nullish(),
    setsPlanned: z.number().int().min(0).max(100).optional(),
    setsCompleted: z.number().int().min(0).max(100).optional(),
    variantSuggested: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind !== 'door_chosen' && value.door !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['door'],
        message: 'door is only valid on a door_chosen event',
      });
    }
  });
export type SessionEvent = z.infer<typeof SessionEventSchema>;

const DoorCountsSchema = z.object({
  one_set: z.number().int().nonnegative(),
  planned: z.number().int().nonnegative(),
  plan_plus_finisher: z.number().int().nonnegative(),
});

/** One local Monday-anchored week of the rollup (weekStart is that Monday). */
export const EngagementWeekSchema = z.object({
  weekStart: DateKeySchema,
  appOpens: z.number().int().nonnegative(),
  restartScreens: z.number().int().nonnegative(),
  doorCounts: DoorCountsSchema,
  sessionStarts: z.number().int().nonnegative(),
  medianSecondsToFirstSet: z.number().nullable(),
  completionRatio: z.number().nullable(),
  abandonedAfterSetOne: z.number().int().nonnegative(),
  events: z.number().int().nonnegative(),
});
export type EngagementWeek = z.infer<typeof EngagementWeekSchema>;

export const EngagementRollupSchema = z.object({
  weeks: z.array(EngagementWeekSchema),
  totals: z.object({
    events: z.number().int().nonnegative(),
    sessionStarts: z.number().int().nonnegative(),
    abandonedAfterSetOne: z.number().int().nonnegative(),
  }),
});
export type EngagementRollup = z.infer<typeof EngagementRollupSchema>;

export const EngagementRollupInputSchema = z.object({
  weeks: z.number().int().min(1).max(26).default(8),
});
export type EngagementRollupInput = z.infer<typeof EngagementRollupInputSchema>;

/** A stored event as the debug panel reads it back (null columns omitted). */
export const EngagementEventViewSchema = z.object({
  id: z.number().int(),
  device: z.string(),
  at: z.number().int(),
  kind: SessionEventKindSchema,
  door: SessionDoorSchema.optional(),
  secondsToFirstSet: z.number().int().optional(),
  setsPlanned: z.number().int().optional(),
  setsCompleted: z.number().int().optional(),
  variantSuggested: z.boolean(),
});
export type EngagementEventView = z.infer<typeof EngagementEventViewSchema>;

export const EngagementRecentInputSchema = z.object({
  limit: z.number().int().min(1).max(100).default(20),
});
export type EngagementRecentInput = z.infer<typeof EngagementRecentInputSchema>;

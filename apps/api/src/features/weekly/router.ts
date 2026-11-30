// tRPC surface for the weekly review (FR-9): the check-in summary the
// dashboard renders, plus the time-off windows the engine excludes.
// The MCP tools (get_weekly_summary, get_day_status, get_next_best_action)
// call the same service functions — one implementation, two surfaces.

import { DateKeySchema, TimeOffWindowSchema } from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as timeoff from '../timeoff/service';
import * as svc from './service';

const SummaryInput = z.object({
  windowDays: z.number().int().positive().max(60).optional(),
  rateGoalKgPerWeek: z.number().finite().min(-2).max(2).nullish(),
});

const DeleteWindowInput = z.object({ id: z.number().int().positive() });

const DayInput = z.object({ date: DateKeySchema.optional() });

export const weeklyRouter = router({
  summary: publicProcedure.input(SummaryInput.optional()).query(({ ctx, input }) =>
    svc.weeklySummary(ctx.db, {
      windowDays: input?.windowDays,
      rateGoalKgPerWeek: input?.rateGoalKgPerWeek ?? null,
    }),
  ),

  dayStatus: publicProcedure
    .input(DayInput.optional())
    .query(({ ctx, input }) => svc.dayStatus(ctx.db, input?.date)),

  nextBestAction: publicProcedure.query(({ ctx }) => svc.nextBestAction(ctx.db)),

  timeOffList: publicProcedure.query(({ ctx }) => timeoff.listTimeOffWindows(ctx.db)),

  timeOffCreate: publicProcedure
    .input(TimeOffWindowSchema)
    .mutation(({ ctx, input }) => timeoff.createTimeOffWindow(ctx.db, input)),

  timeOffDelete: publicProcedure.input(DeleteWindowInput).mutation(async ({ ctx, input }) => {
    await timeoff.deleteTimeOffWindow(ctx.db, input.id);
    return { deleted: input.id };
  }),
});

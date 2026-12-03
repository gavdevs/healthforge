// tRPC surface for the diary: day view, grams-first logging, quick-add,
// edit/delete, copy meal/day.

import {
  CopyDaySchema,
  CopyMealSchema,
  DateKeySchema,
  DeleteEntrySchema,
  LogFoodSchema,
  QuickAddSchema,
  UpdateEntrySchema,
} from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as svc from './service';

const DateInput = z.object({ date: DateKeySchema });

export const diaryRouter = router({
  getDay: publicProcedure
    .input(DateInput)
    .query(({ ctx, input }) => svc.getDay(ctx.db, input.date)),

  getEntry: publicProcedure
    .input(DateInput.extend(DeleteEntrySchema.shape))
    .query(({ ctx, input }) => svc.getEntryDetail(ctx.db, input)),

  logFood: publicProcedure
    .input(LogFoodSchema)
    .mutation(({ ctx, input }) => svc.logFood(ctx.db, input)),

  logQuickAdd: publicProcedure
    .input(QuickAddSchema)
    .mutation(({ ctx, input }) => svc.logQuickAdd(ctx.db, input)),

  updateEntry: publicProcedure
    .input(UpdateEntrySchema)
    .mutation(({ ctx, input }) => svc.updateEntry(ctx.db, input)),

  deleteEntry: publicProcedure.input(DeleteEntrySchema).mutation(async ({ ctx, input }) => {
    await svc.deleteEntry(ctx.db, input.id);
    return { deleted: input.id };
  }),

  copyMeal: publicProcedure
    .input(CopyMealSchema)
    .mutation(({ ctx, input }) => svc.copyMeal(ctx.db, input)),

  copyDay: publicProcedure
    .input(CopyDaySchema)
    .mutation(({ ctx, input }) => svc.copyDay(ctx.db, input)),
});

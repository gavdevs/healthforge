// tRPC surface for the P6 small trackers: the dashboard's water card and
// fasting card. The MCP tools (log_water, log_fast) call the same service
// functions — one implementation, two surfaces (§6).

import {
  DateKeySchema,
  DeleteFastSchema,
  EndFastSchema,
  LogWaterSchema,
  StartFastSchema,
  UpdateFastSchema,
  WaterConfigSchema,
} from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import { setWaterConfig } from '../settings/service';
import * as svc from './service';

const DateInput = z.object({ date: DateKeySchema });
const IdInput = z.object({ id: z.number().int().positive() });
const WaterHistoryInput = z.object({
  days: z.number().int().positive().max(90).optional(),
});

export const trackersRouter = router({
  // ---- water ----
  waterDay: publicProcedure
    .input(DateInput)
    .query(({ ctx, input }) => svc.waterDay(ctx.db, input.date)),

  waterLog: publicProcedure
    .input(LogWaterSchema)
    .mutation(({ ctx, input }) => svc.logWater(ctx.db, input)),

  waterDelete: publicProcedure.input(IdInput).mutation(async ({ ctx, input }) => {
    await svc.deleteWaterEntry(ctx.db, input.id);
    return { deleted: input.id };
  }),

  waterHistory: publicProcedure
    .input(WaterHistoryInput.optional())
    .query(({ ctx, input }) => svc.waterHistory(ctx.db, input?.days ?? 7)),

  waterSetGoal: publicProcedure
    .input(WaterConfigSchema)
    .mutation(({ ctx, input }) => setWaterConfig(ctx.db, input)),

  // ---- fasting ----
  fastOpen: publicProcedure.query(({ ctx }) => svc.openFastView(ctx.db)),

  fastStart: publicProcedure
    .input(StartFastSchema)
    .mutation(({ ctx, input }) => svc.startFast(ctx.db, input)),

  fastEnd: publicProcedure
    .input(EndFastSchema)
    .mutation(({ ctx, input }) => svc.endFast(ctx.db, input)),

  fastUpdate: publicProcedure
    .input(UpdateFastSchema)
    .mutation(({ ctx, input }) => svc.updateFast(ctx.db, input)),

  fastDelete: publicProcedure.input(DeleteFastSchema).mutation(async ({ ctx, input }) => {
    await svc.deleteFast(ctx.db, input.id);
    return { deleted: input.id };
  }),

  fastList: publicProcedure
    .input(z.object({ limit: z.number().int().positive().max(100).optional() }).optional())
    .query(({ ctx, input }) => svc.listFasts(ctx.db, input?.limit ?? 20)),
});

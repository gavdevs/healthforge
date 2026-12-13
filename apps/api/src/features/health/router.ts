// tRPC surface for the Health Connect archive (plan §6C/§6D.1). Mounted as
// `hc` in trpc.ts: `health` belongs to the liveness probe. Ingest both archives
// the batch and runs log matching — the plan has no separate match procedure.

import {
  HealthCompareInputSchema,
  HealthEffortInputSchema,
  HealthIngestSchema,
  HealthLinkInputSchema,
  HealthListInputSchema,
} from '@healthforge/shared/schemas';
import { TRPCError } from '@trpc/server';

import { publicProcedure, router } from '../../trpcInit';
import * as health from './service';

export const healthRouter = router({
  ingest: publicProcedure
    .input(HealthIngestSchema)
    .mutation(({ ctx, input }) => health.ingestSessions(ctx.db, input)),

  list: publicProcedure
    .input(HealthListInputSchema.optional())
    .query(({ ctx, input }) => health.listSessions(ctx.db, input)),

  link: publicProcedure
    .input(HealthLinkInputSchema)
    .mutation(({ ctx, input }) => health.linkSession(ctx.db, input)),

  effort: publicProcedure.input(HealthEffortInputSchema).query(({ ctx, input }) => {
    const effort = health.sessionEffort(ctx.db, input.logId);
    if (effort === null) {
      throw new TRPCError({ code: 'NOT_FOUND', message: `workout log ${input.logId} not found` });
    }
    return effort;
  }),

  compare: publicProcedure
    .input(HealthCompareInputSchema.optional())
    .query(({ ctx, input }) => health.compare(ctx.db, input)),
});

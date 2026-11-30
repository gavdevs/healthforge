// tRPC surface for weight: daily weigh-in upsert + the trend series.

import { z } from 'zod';

import { WeightLogSchema, WeightSeriesSchema } from '@healthforge/shared/schemas';

import { publicProcedure, router } from '../../trpcInit';
import * as svc from './service';

export const weightRouter = router({
  log: publicProcedure.input(WeightLogSchema).mutation(({ ctx, input }) => svc.logWeight(ctx.db, input)),

  series: publicProcedure
    .input(WeightSeriesSchema.optional())
    .query(({ ctx, input }) => svc.weightSeries(ctx.db, input?.days ?? 90)),
});

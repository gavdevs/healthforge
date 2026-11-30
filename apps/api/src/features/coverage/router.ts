// tRPC surface for the coverage view (§2.6): the diary page's day panel and
// its 7-day toggle read the same snapshots the engine's intake math uses.
// Deliberately NOT an MCP tool — Coach plans macros; coverage stays an
// informational owner view.

import { DateKeySchema } from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as svc from './service';

const DateInput = z.object({ date: DateKeySchema });

export const coverageRouter = router({
  day: publicProcedure
    .input(DateInput)
    .query(({ ctx, input }) => svc.dayCoverage(ctx.db, input.date)),

  week: publicProcedure
    .input(z.object({ endDate: DateKeySchema.optional() }).optional())
    .query(({ ctx, input }) => svc.weekCoverage(ctx.db, input?.endDate)),
});

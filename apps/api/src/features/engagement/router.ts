// Local engagement instrumentation (engagement delta): the four doors, the
// time to the first set, and the sessions that ended. Mounted on the full app
// router only; nothing here reaches an external endpoint, and the MCP surface
// does not write events.

import {
  EngagementRecentInputSchema,
  EngagementRollupInputSchema,
  SessionEventSchema,
} from '@healthforge/shared/schemas';

import { publicProcedure, router } from '../../trpcInit';
import * as engagement from './service';

export const engagementRouter = router({
  /** idempotent on (device, at, kind): a replay answers `duplicate: true` */
  record: publicProcedure
    .input(SessionEventSchema)
    .mutation(({ ctx, input }) => engagement.recordEvent(ctx.db, input)),

  /** one row per local Monday-anchored week, oldest first */
  rollup: publicProcedure
    .input(EngagementRollupInputSchema.optional())
    .query(({ ctx, input }) => engagement.weeklyRollup(ctx.db, input?.weeks ?? 8)),

  /** the debug panel's newest events */
  recent: publicProcedure
    .input(EngagementRecentInputSchema.optional())
    .query(({ ctx, input }) => engagement.recentEvents(ctx.db, input?.limit ?? 20)),
});

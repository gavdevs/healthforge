// The coach-side tRPC reads (card t_9692af91): the Today surface renders the
// weekly if-then rows verbatim, and a session shows the notes Coach left beside
// it. Writes stay on the MCP surface — the confirmation is a chat act, not a
// web form — so this router is read-only by design.

import { DateKeySchema } from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as coach from './service';

export const coachRouter = router({
  ifThen: publicProcedure.query(({ ctx }) => coach.ifThenPlan(ctx.db)),
  notes: publicProcedure
    .input(
      z.object({
        date: DateKeySchema.optional(),
        workoutLogId: z.number().int().positive().optional(),
        limit: z.number().int().positive().max(200).optional(),
      }),
    )
    .query(({ ctx, input }) =>
      coach.coachNoteList(ctx.db, {
        ...(input.date !== undefined ? { date: input.date } : {}),
        ...(input.workoutLogId !== undefined ? { workoutLogId: input.workoutLogId } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      }),
    ),
});

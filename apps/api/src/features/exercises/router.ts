// The exercise library tRPC surface (card t_a90b41c1 + t_9692af91): a
// name-ordered read of the seeded 65 rows, filterable by fine tag/family and
// by setup, and the single-movement read the detail page and Coach share.

import { GetExerciseSchema, ListExercisesInputSchema } from '@healthforge/shared/schemas';

import { publicProcedure, router } from '../../trpcInit';
import * as exercises from './service';

export const exercisesRouter = router({
  list: publicProcedure
    .input(ListExercisesInputSchema)
    .query(({ ctx, input }) => exercises.listExercises(ctx.db, input)),
  get: publicProcedure
    .input(GetExerciseSchema)
    .query(({ ctx, input }) => exercises.getExerciseDetail(ctx.db, input)),
});

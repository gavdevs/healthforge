// The exercise library tRPC surface (card t_a90b41c1): a name-ordered read of
// the seeded 65 rows, filterable by fine tag/family and by setup.

import { ListExercisesInputSchema } from '@healthforge/shared/schemas';

import { publicProcedure, router } from '../../trpcInit';
import * as exercises from './service';

export const exercisesRouter = router({
  list: publicProcedure
    .input(ListExercisesInputSchema)
    .query(({ ctx, input }) => exercises.listExercises(ctx.db, input)),
});

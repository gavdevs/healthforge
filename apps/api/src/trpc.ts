// tRPC primitives live in trpcInit.ts so feature routers can import them from
// here without a circular-evaluation trap: the trpcInit import below runs
// before any feature router, and the re-exports resolve through to it.

import { coverageRouter } from './features/coverage/router';
import { dataRouter } from './features/data/router';
import { diaryRouter } from './features/diary/router';
import { equipmentRouter } from './features/equipment/router';
import { foodsRouter } from './features/foods/router';
import { plansRouter } from './features/plans/router';
import { progressRouter } from './features/progress/router';
import { recipesRouter } from './features/recipes/router';
import { settingsRouter } from './features/settings/router';
import { trackersRouter } from './features/trackers/router';
import { weeklyRouter } from './features/weekly/router';
import { weightRouter } from './features/weight/router';
import { workoutsRouter } from './features/workouts/router';
import { publicProcedure, router } from './trpcInit';

// forge:feature-imports — the feature generator inserts router imports above this line

export type { Context } from './trpcInit';
export { publicProcedure, router } from './trpcInit';

export const appRouter = router({
  // Liveness for the Docker HEALTHCHECK and uptime checks.
  health: publicProcedure.query((): { status: string } => {
    return { status: 'ok' };
  }),
  foods: foodsRouter,
  diary: diaryRouter,
  weight: weightRouter,
  settings: settingsRouter,
  plans: plansRouter,
  progress: progressRouter,
  recipes: recipesRouter,
  workouts: workoutsRouter,
  equipment: equipmentRouter,
  coverage: coverageRouter,
  data: dataRouter,
  trackers: trackersRouter,
  weekly: weeklyRouter,
  // forge:feature-routers — the feature generator registers feature routers above this line
});

export type AppRouter = typeof appRouter;

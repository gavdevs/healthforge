// tRPC primitives live in trpcInit.ts so feature routers can import them from
// here without a circular-evaluation trap: the trpcInit import below runs
// before any feature router, and the re-exports resolve through to it.

import { coachRouter } from './features/coach/router';
import { coverageRouter } from './features/coverage/router';
import { dataRouter } from './features/data/router';
import { deviceRouter } from './features/device/router';
import { diaryRouter } from './features/diary/router';
import { engagementRouter } from './features/engagement/router';
import { equipmentRouter } from './features/equipment/router';
import { exercisesRouter } from './features/exercises/router';
import { foodsRouter } from './features/foods/router';
import { healthRouter } from './features/health/router';
import { plansRouter } from './features/plans/router';
import { progressRouter } from './features/progress/router';
import { recipesRouter } from './features/recipes/router';
import { settingsRouter } from './features/settings/router';
import { trackersRouter } from './features/trackers/router';
import { weeklyRouter } from './features/weekly/router';
import { weightRouter } from './features/weight/router';
import { workoutsRouter } from './features/workouts/router';
import { workoutSessionsRouter } from './features/workouts/session-reads-router';
import { publicProcedure, router } from './trpcInit';

// forge:feature-imports — the feature generator inserts router imports above this line

export type { Context } from './trpcInit';
export { publicProcedure, router } from './trpcInit';

// Liveness for the Docker HEALTHCHECK and uptime checks.
const health = publicProcedure.query((): { status: string } => {
  return { status: 'ok' };
});

export const appRouter = router({
  health,
  foods: foodsRouter,
  diary: diaryRouter,
  weight: weightRouter,
  settings: settingsRouter,
  plans: plansRouter,
  progress: progressRouter,
  recipes: recipesRouter,
  workouts: workoutsRouter,
  // the rebuilt session-tree reads (rebuild §5): Today, Session, History
  workoutSessions: workoutSessionsRouter,
  // `health` is the liveness procedure below, so the archive mounts as `hc`.
  hc: healthRouter,
  equipment: equipmentRouter,
  exercises: exercisesRouter,
  coach: coachRouter,
  coverage: coverageRouter,
  data: dataRouter,
  trackers: trackersRouter,
  weekly: weeklyRouter,
  // local engagement instrumentation — the four doors and their weekly rollup
  engagement: engagementRouter,
  // Lightfare device sync — the only additive HTTP surface (contract v1)
  device: deviceRouter,
  // forge:feature-routers — the feature generator registers feature routers above this line
});

/**
 * `LIGHTFARE_PROFILE=nutrition` (docs/device-sync.md): a self-hoster who wants
 * the diary half only — a phone pushing entries against foods, the diary, the
 * trackers, weight, plans and coverage, and nothing else. Workouts, progress,
 * recipes/equipment (the mealforge bridge), settings, data, weekly and the MCP
 * endpoint are not mounted at all, so a call to one is a tRPC "no procedure"
 * error rather than a hidden surface.
 *
 * `health` stays: it is the container's liveness probe, not a data surface.
 */
export const nutritionRouter = router({
  health,
  foods: foodsRouter,
  diary: diaryRouter,
  trackers: trackersRouter,
  weight: weightRouter,
  plans: plansRouter,
  coverage: coverageRouter,
  device: deviceRouter,
});

export type AppRouter = typeof appRouter;
export type NutritionRouter = typeof nutritionRouter;

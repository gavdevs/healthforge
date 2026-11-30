// tRPC surface for the workout half (FR-10): the guided log reads the active
// plan's current week and writes session logs (upsert per planned session);
// the history view reads the stats; the summary reads the completion block.
// The MCP tools (push_workout_plan, get_active_workout_plan,
// complete_workout_plan) call the same service functions.

import {
  CompleteWorkoutPlanSchema,
  LogWorkoutSessionSchema,
  PushWorkoutPlanSchema,
} from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as workouts from './service';

const StatsInput = z.object({ days: z.number().int().positive().max(365).optional() });
const LogsInput = z.object({ limit: z.number().int().positive().max(100).optional() });

export const workoutsRouter = router({
  /** the active plan + the current week's dated, done-flagged sessions */
  active: publicProcedure.query(({ ctx }) => workouts.activeWorkoutView(ctx.db)),

  /** the guided log's write path — re-logging a session replaces its log */
  log: publicProcedure
    .input(LogWorkoutSessionSchema)
    .mutation(({ ctx, input }) => workouts.logWorkoutSession(ctx.db, input)),

  /** history: volume per muscle group + per-exercise rep-max series */
  stats: publicProcedure
    .input(StatsInput.optional())
    .query(({ ctx, input }) => workouts.workoutStats(ctx.db, input?.days ?? 90)),

  /** recent logs, newest first — the list under the charts */
  logs: publicProcedure
    .input(LogsInput.optional())
    .query(({ ctx, input }) => workouts.recentWorkoutLogs(ctx.db, input?.limit ?? 20)),

  /** web-side push (Coach's MCP push is the primary path, FR-10) */
  push: publicProcedure.input(PushWorkoutPlanSchema).mutation(({ ctx, input }) => {
    const { plan, archived } = workouts.pushWorkoutPlan(ctx.db, input, 'manual');
    return { plan, archivedId: archived?.id ?? null };
  }),

  complete: publicProcedure
    .input(CompleteWorkoutPlanSchema)
    .mutation(({ ctx, input }) => workouts.completeWorkoutPlan(ctx.db, input.id)),
});

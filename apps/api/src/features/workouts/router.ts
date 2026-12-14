// tRPC surface for the workout half (FR-10): the guided log reads the active
// plan's current week and writes session logs (upsert per planned session);
// the history view reads the stats; the summary reads the completion block.
// The MCP tools (push_workout_plan, get_active_workout_plan,
// complete_workout_plan) call the same service functions.

import {
  ComparableSetsQuerySchema,
  CompleteWorkoutPlanSchema,
  ExerciseSelectorSchema,
  LogWorkoutRepsSchema,
  LogWorkoutSessionSchema,
  PushWorkoutPlanSchema,
} from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as workouts from './service';

const StatsInput = z.object({ days: z.number().int().positive().max(365).optional() });
const LogsInput = z.object({ limit: z.number().int().positive().max(100).optional() });
const ActiveInput = z.object({ allSessions: z.boolean().optional() });

export const workoutsRouter = router({
  /** the active plan + dated, done-flagged sessions (current week by default) */
  active: publicProcedure
    .input(ActiveInput.optional())
    .query(({ ctx, input }) => workouts.activeWorkoutView(ctx.db, undefined, input?.allSessions)),

  /** replace the session log, or conditionally patch selected reps */
  log: publicProcedure
    .input(z.union([LogWorkoutRepsSchema, LogWorkoutSessionSchema]))
    .mutation(({ ctx, input }) =>
      input.repsEdits === undefined
        ? workouts.logWorkoutSession(ctx.db, input)
        : workouts.logWorkoutReps(ctx.db, input),
    ),

  /** history: volume per muscle group + per-exercise rep-max series */
  stats: publicProcedure
    .input(StatsInput.optional())
    .query(({ ctx, input }) => workouts.workoutStats(ctx.db, input?.days ?? 90)),

  /** recent logs, newest first — the list under the charts */
  logs: publicProcedure
    .input(LogsInput.optional())
    .query(({ ctx, input }) => workouts.recentWorkoutLogs(ctx.db, input?.limit ?? 20)),

  /** exact-setup history for one exercise + literal set index (read-only);
   *  `excludeLogId` drops the caller's own log from matches and candidate */
  comparable: publicProcedure
    .input(ComparableSetsQuerySchema)
    .query(({ ctx, input }) => workouts.comparableSets(ctx.db, input)),

  /** the most recent performance of one movement; null when it was never logged */
  lastExercise: publicProcedure
    .input(ExerciseSelectorSchema)
    .query(({ ctx, input }) => workouts.lastExercisePerformance(ctx.db, input)),

  /** one exercise's trend points, split by load kind so kg and J never share an axis */
  exerciseHistory: publicProcedure
    .input(ExerciseSelectorSchema)
    .query(({ ctx, input }) => workouts.exerciseHistory(ctx.db, input)),

  /** web-side push (Coach's MCP push is the primary path, FR-10) */
  push: publicProcedure.input(PushWorkoutPlanSchema).mutation(({ ctx, input }) => {
    const { plan, archived } = workouts.pushWorkoutPlan(ctx.db, input, 'manual');
    return { plan, archivedId: archived?.id ?? null };
  }),

  complete: publicProcedure
    .input(CompleteWorkoutPlanSchema)
    .mutation(({ ctx, input }) => workouts.completeWorkoutPlan(ctx.db, input.id)),
});

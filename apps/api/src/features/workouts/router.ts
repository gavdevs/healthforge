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
  SessionAbandonInputSchema,
  SessionCloseInputSchema,
  SessionOpenInputSchema,
  SessionRefSchema,
  SessionTransitionInputSchema,
  SetUpsertInputSchema,
} from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as workouts from './service';
import * as sessions from './sessions';

const StatsInput = z.object({ days: z.number().int().positive().max(365).optional() });
const LogsInput = z.object({ limit: z.number().int().positive().max(100).optional() });
const ActiveInput = z.object({ allSessions: z.boolean().optional() });
const SessionRefInput = z.object({ ref: SessionRefSchema });

/**
 * The session tree's write path (§8.4, §8.6): one session per client-minted
 * `ref`, one row per set position, and status transitions that compare and set
 * `version`. `open` IS the idempotent session upsert — a retried open returns the
 * stored session, which is why there is no separate `upsert` beside it.
 *
 * `get` is this path's own read-back (the resume-by-ref check and the payload a
 * 409 carries in `cause.session`). W3's richer session read extends
 * `sessions.sessionView` rather than duplicating the tree.
 */
const sessionsRouter = router({
  open: publicProcedure
    .input(SessionOpenInputSchema)
    .mutation(({ ctx, input }) => sessions.openSession(ctx.db, input)),

  get: publicProcedure
    .input(SessionRefInput)
    .query(({ ctx, input }) => sessions.getSession(ctx.db, input.ref)),

  /** "Not today" — keeps every set, resumable by ref */
  pause: publicProcedure
    .input(SessionTransitionInputSchema)
    .mutation(({ ctx, input }) => sessions.pauseSession(ctx.db, input)),

  resume: publicProcedure
    .input(SessionTransitionInputSchema)
    .mutation(({ ctx, input }) => sessions.resumeSession(ctx.db, input)),

  close: publicProcedure
    .input(SessionCloseInputSchema)
    .mutation(({ ctx, input }) => sessions.closeSession(ctx.db, input)),

  /** Discard, confirmed — frees the plan slot, keeps the sets */
  abandon: publicProcedure
    .input(SessionAbandonInputSchema)
    .mutation(({ ctx, input }) => sessions.abandonSession(ctx.db, input)),
});

/** The set write: `PUT .../exercises/{i}/sets/{j}` in the plan's own words. */
const setsRouter = router({
  upsert: publicProcedure
    .input(SetUpsertInputSchema)
    .mutation(({ ctx, input }) => sessions.upsertSet(ctx.db, input)),
});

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

  // the normalized session tree's write path (§8.4): sessions and their sets
  sessions: sessionsRouter,
  sets: setsRouter,
});

// tRPC surface for the workout half (FR-10): the plan block's lifecycle (active /
// push / complete) and the session tree's write path (open, per-set upsert,
// pause / resume / close / abandon). The MCP tools (push_workout_plan,
// get_active_workout_plan, complete_workout_plan, log_workout) call the same
// service functions.
//
// W12 retired the JSON archive's procedures — `log`, `logs`, `stats`,
// `comparable`, `lastExercise`, `exerciseHistory` — and the old `/workouts/log`
// page that called them. Reads of the session tree live on their own router
// (`session-reads-router.ts`, mounted as `workoutSessions`).

import {
  CompleteWorkoutPlanSchema,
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

const ActiveInput = z.object({ allSessions: z.boolean().optional() });
const SessionRefInput = z.object({ ref: SessionRefSchema });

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

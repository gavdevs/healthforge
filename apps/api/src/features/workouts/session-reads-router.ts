// The session-tree reads on tRPC (rebuild §5, W3). Kept in its own router file
// and mounted as `workoutSessions` so the write path (W2) and this read surface
// can be built in parallel without editing the same object: `workouts.*` stays
// the JSON-archive surface until W12 retires it, and these are the normalized
// reads the rebuilt screens use.
//
// Every procedure here answers with nulls where data is missing — never a zero
// placeholder. See `session-reads.ts` for the list of reads and `TodayInputSchema`
// / `WorkoutHistoryInputSchema` for the inputs.

import {
  EffortInputSchema,
  ExerciseSelectorSchema,
  SessionRefInputSchema,
  TodayInputSchema,
  WorkoutHistoryInputSchema,
} from '@healthforge/shared/schemas';

import { publicProcedure, router } from '../../trpcInit';
import { effortCalibration } from './effort-reads';
import * as reads from './session-reads';

export const workoutSessionsRouter = router({
  /** Today (§5.1): plan slot, three doors or the one resume row, week strip, lapse */
  today: publicProcedure
    .input(TodayInputSchema.optional())
    .query(({ ctx, input }) => reads.todayView(ctx.db, input?.date)),

  /** one session by its `ref` — null when no session has that ref */
  session: publicProcedure
    .input(SessionRefInputSchema)
    .query(({ ctx, input }) => reads.sessionByRef(ctx.db, input.ref)),

  /** History (§5.4): receipts newest first, unfinished included, abandoned never */
  history: publicProcedure
    .input(WorkoutHistoryInputSchema.optional())
    .query(({ ctx, input }) => reads.sessionHistory(ctx.db, input)),

  /** History's calibration block (W8): felt vs the measured halves, with Δ */
  effort: publicProcedure
    .input(EffortInputSchema.optional())
    .query(({ ctx, input }) => effortCalibration(ctx.db, input)),

  /** the most recent performance of one movement — null when never performed */
  lastPerformance: publicProcedure
    .input(ExerciseSelectorSchema)
    .query(({ ctx, input }) => reads.lastPerformance(ctx.db, input)),

  /** the Exercise screen's "last 5": one recalled set per session, newest first */
  recentPerformances: publicProcedure
    .input(ExerciseSelectorSchema)
    .query(({ ctx, input }) => reads.recentPerformances(ctx.db, input)),

  /** one movement's trend, split by load kind so kg and J never share an axis */
  exerciseHistory: publicProcedure
    .input(ExerciseSelectorSchema)
    .query(({ ctx, input }) => reads.exerciseHistoryFromSessions(ctx.db, input)),
});

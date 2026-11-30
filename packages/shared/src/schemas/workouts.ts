import { z } from 'zod';

import { DateKeySchema } from './foods';

// Workout plan lifecycle (FR-10, spec §2.7/§5/§6): Coach pushes a structured
// plan — weeks → sessions → exercises with set counts, rep targets, a load
// scheme or RPE target, and progression notes — the web renders the current
// week as a guided log, and actuals land in workout_logs as sets {reps, kg,
// rpe}. The plan grid anchors on startDate; each session positions by a
// dayOffset inside its week, so every session computes to a calendar date.

export const PlannedExerciseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /** id into the exercises library when Coach knows it; else name matches */
  exerciseId: z.number().int().positive().nullish(),
  /** number of set-groups in the session */
  sets: z.number().int().min(1).max(20),
  /** rep target per set, plain text — "8-10" reps or "45-60 s" holds */
  repTarget: z.string().trim().min(1).max(40),
  /** plain-language load prescription ("80% 1RM", "2 reps in reserve") */
  loadScheme: z.string().trim().min(1).max(200).nullish(),
  /** numeric RPE target 1–10 — the load-scheme-or-RPE alternative */
  rpeTarget: z.number().finite().min(1).max(10).nullish(),
  /** progression notes in Coach's own words (FR-10) */
  notes: z.string().trim().max(1_000).nullish(),
});
export type PlannedExercise = z.infer<typeof PlannedExerciseSchema>;

export const PlannedSessionSchema = z.object({
  title: z.string().trim().min(1).max(120),
  /** day inside the plan week: 0 = the week's start date … 6 = +6 days */
  dayOffset: z.number().int().min(0).max(6),
  exercises: z.array(PlannedExerciseSchema).min(1).max(12),
});
export type PlannedSession = z.infer<typeof PlannedSessionSchema>;

export const WorkoutPlanWeekSchema = z.object({
  /** e.g. "Week 1 — accumulation"; null = unnamed */
  label: z.string().trim().min(1).max(80).nullish(),
  sessions: z.array(PlannedSessionSchema).min(1).max(10),
});
export type WorkoutPlanWeek = z.infer<typeof WorkoutPlanWeekSchema>;

export const PushWorkoutPlanSchema = z.object({
  name: z.string().trim().min(1).max(120).nullish(),
  /** user-local date the plan's week 1 begins — the week-grid anchor */
  startDate: DateKeySchema,
  weeks: z.array(WorkoutPlanWeekSchema).min(1).max(12),
  /** plain-language reasoning, stored verbatim (FR-10) */
  rationale: z.string().trim().min(1).max(2_000),
});
export type PushWorkoutPlanInput = z.infer<typeof PushWorkoutPlanSchema>;

/** Close out a plan block; omitted id = the active plan (FR-10). */
export const CompleteWorkoutPlanSchema = z.object({
  id: z.number().int().positive().nullish(),
});

export type WorkoutPushSource = 'coach' | 'manual';

/** A plan row as the web UI and MCP views consume it. */
export interface WorkoutPlanView {
  id: number;
  name: string | null;
  status: 'active' | 'completed';
  startDate: string;
  weeks: WorkoutPlanWeek[];
  rationale: string;
  pushedBy: WorkoutPushSource;
  /** epoch ms */
  createdAt: number;
  /** epoch ms, set when archived */
  completedAt: number | null;
}

// ---- session logging (the guided log's write path) ----

export const LoggedSetSchema = z.object({
  /** actual reps completed — 0 legal for a missed loaded set */
  reps: z.number().int().min(0).max(500),
  /** actual weight, kg everywhere (bodyweight-only exercises log 0) */
  kg: z.number().finite().min(0).max(600),
  rpe: z.number().finite().min(1).max(10).nullish(),
});
export type LoggedSet = z.infer<typeof LoggedSetSchema>;

export const LoggedExerciseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  exerciseId: z.number().int().positive().nullish(),
  /** one actual per planned set-group; empty rows are dropped client-side */
  sets: z.array(LoggedSetSchema).min(1).max(30),
});
export type LoggedExercise = z.infer<typeof LoggedExerciseSchema>;

export const LogWorkoutSessionSchema = z
  .object({
    date: DateKeySchema,
    /** the planned session this log fulfils — all three or none */
    planId: z.number().int().positive().nullish(),
    weekIndex: z.number().int().min(0).max(11).nullish(),
    sessionIndex: z.number().int().min(0).max(9).nullish(),
    sessionTitle: z.string().trim().min(1).max(120),
    exercises: z.array(LoggedExerciseSchema).min(1).max(20),
    durationMin: z.number().finite().positive().max(600).nullish(),
    notes: z.string().max(2_000).nullish(),
  })
  .superRefine((log, ctx) => {
    const hasPlan = log.planId !== null && log.planId !== undefined;
    const hasWeek = log.weekIndex !== null && log.weekIndex !== undefined;
    const hasSession = log.sessionIndex !== null && log.sessionIndex !== undefined;
    if (hasPlan !== hasWeek || hasPlan !== hasSession) {
      ctx.addIssue({
        code: 'custom',
        message:
          'planId, weekIndex, and sessionIndex together identify a planned session — pass all three or none',
      });
    }
  });
export type LogWorkoutSessionInput = z.infer<typeof LogWorkoutSessionSchema>;

/** A stored session log (workout_logs row). */
export interface WorkoutLogView {
  id: number;
  date: string;
  planId: number | null;
  weekIndex: number | null;
  sessionIndex: number | null;
  sessionTitle: string;
  exercises: LoggedExercise[];
  durationMin: number | null;
  notes: string | null;
  /** epoch ms */
  createdAt: number;
}

// ---- the current-week view the web renders ----

/** One planned session, dated and done-flagged. */
export interface WorkoutSessionView {
  weekIndex: number;
  sessionIndex: number;
  /** computed: startDate + weekIndex×7 + dayOffset */
  date: string;
  title: string;
  exercises: PlannedExercise[];
  /** a log exists matching plan + week + session indices */
  done: boolean;
  isToday: boolean;
  /** date <= today — the completion denominator */
  due: boolean;
  /** the fulfilling log, attached when done */
  log: WorkoutLogView | null;
}

export interface WorkoutCompletionView {
  /** plan week containing today; null before start / after expiry */
  weekIndex: number | null;
  /** sessions of the current week with computed date <= today */
  planned: number;
  done: number;
  /** round(100 × done / planned); null when nothing is planned */
  pct: number | null;
}

export interface ActiveWorkoutView {
  plan: WorkoutPlanView | null;
  /** server-local today, the anchor for weekIndex/isToday/due */
  today: string;
  completion: WorkoutCompletionView;
  /** the current plan week's sessions (empty before start / after expiry) */
  sessions: WorkoutSessionView[];
}

// ---- the weekly summary's workout block ----

export interface WorkoutsSummaryBlock {
  planId: number | null;
  planName: string | null;
  /** plan week containing today; null when no plan / not started / expired */
  weekIndex: number | null;
  /** sessions of that week with computed date <= today */
  sessionsPlanned: number;
  sessionsDone: number;
  /** round(100 × done / planned); null when nothing is planned */
  completionPct: number | null;
  note: string;
}

// ---- the history stats (volume + rep-max, FR-10) ----

export interface VolumeByMuscleGroup {
  group: string;
  /** Σ (reps × kg) over the window — counts for every listed muscle group */
  volumeKg: number;
  setCount: number;
}

export interface RepMaxPoint {
  date: string;
  /** Epley e1RM of the log's best set (kg × (1 + reps/30)); null at kg 0 */
  e1rm: number | null;
  /** the best set's raw weight and reps */
  kg: number;
  reps: number;
}

export interface RepMaxSeries {
  /** library name when resolved, else the logged name */
  exercise: string;
  /** best e1RM over the window; null for bodyweight-only logs */
  bestE1rm: number | null;
  bestKg: number | null;
  /** one point per log date (best set of that log), ascending */
  points: RepMaxPoint[];
}

export interface WorkoutStatsView {
  window: { start: string; end: string; days: number };
  logCount: number;
  /** descending by volume — the biggest movers first */
  volumeByMuscleGroup: VolumeByMuscleGroup[];
  /** descending by total tonnage — the select defaults to the first */
  repMaxes: RepMaxSeries[];
}

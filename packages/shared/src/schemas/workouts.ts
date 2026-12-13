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

// ---- equipment (P18): bands are data, modelled with an honest estimate ----

/** Equipment kinds; `band` is the only one that carries a force spec. */
export const EquipmentKindSchema = z.enum(['band', 'free_weight', 'machine', 'bodyweight']);
export type EquipmentKind = z.infer<typeof EquipmentKindSchema>;

/**
 * A band's force spec (P18 spec): `minForceN` at rest, `maxForceN` at
 * `maxElongationMm`. Copied off the band's printed labeling or measured
 * with a luggage scale — numbers the owner enters, marked as the estimate
 * basis they are. Internal unit is newtons; kg display converts via
 * NEWTONS_PER_KG in utils/bands.
 */
export const BandSpecSchema = z
  .object({
    minForceN: z.number().finite().positive().max(10_000),
    maxForceN: z.number().finite().positive().max(10_000),
    /** band length at rest, mm */
    restLengthMm: z.number().finite().positive().max(5_000),
    /** elongation where maxForceN applies, mm (the stretched length) */
    maxElongationMm: z.number().finite().positive().max(10_000),
  })
  .superRefine((spec, ctx) => {
    if (spec.maxForceN < spec.minForceN) {
      ctx.addIssue({
        code: 'custom',
        message: 'maxForceN must be at least minForceN — force never falls as a band stretches',
      });
    }
    if (spec.maxElongationMm <= spec.restLengthMm) {
      ctx.addIssue({
        code: 'custom',
        message: 'maxElongationMm must exceed restLengthMm — no load range to integrate over',
      });
    }
  });
export type BandSpec = z.infer<typeof BandSpecSchema>;

export const EquipmentSchema = z.object({
  id: z.number().int().positive(),
  label: z.string().trim().min(1).max(80),
  kind: EquipmentKindSchema,
  /** present only for bands — the force spec is the estimate basis */
  bandSpec: BandSpecSchema.nullish(),
  /** epoch ms */
  createdAt: z.number(),
  /** epoch ms */
  updatedAt: z.number(),
});
export type EquipmentView = z.infer<typeof EquipmentSchema>;

export const CreateEquipmentSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    kind: EquipmentKindSchema,
    bandSpec: BandSpecSchema.nullish(),
  })
  .superRefine((item, ctx) => {
    if (item.kind === 'band' && item.bandSpec == null) {
      ctx.addIssue({
        code: 'custom',
        message: 'a band needs a force spec (minForceN..maxForceN over rest..maxElongation)',
      });
    }
    if (item.kind !== 'band' && item.bandSpec != null) {
      ctx.addIssue({ code: 'custom', message: 'only bands carry a force spec' });
    }
  });
export type CreateEquipmentInput = z.infer<typeof CreateEquipmentSchema>;

export const UpdateEquipmentSchema = z.object({
  id: z.number().int().positive(),
  label: z.string().trim().min(1).max(80).optional(),
  kind: EquipmentKindSchema.optional(),
  /** null clears the spec; a band must always keep one */
  bandSpec: BandSpecSchema.nullish(),
});
export type UpdateEquipmentInput = z.infer<typeof UpdateEquipmentSchema>;

// ---- the band stack a set may carry (P18) ----

/**
 * One band's contribution to a set's stack: which equipment row, and
 * whether the band is doubled (a doubled band pulls as two).
 */
export const BandStackItemSchema = z.object({
  equipmentId: z.number().int().positive(),
  doubled: z.boolean(),
});
export type BandStackItem = z.infer<typeof BandStackItemSchema>;

/**
 * The equipment section of one logged set (spec): the band stack and the
 * elongation range the rep sweeps (mm). A set is one kind of load — the
 * log-level refine refuses a set carrying both a weight and a stack.
 */
export const BandStackSchema = z.object({
  stack: z.array(BandStackItemSchema).min(1).max(8),
  /** the rep's elongation range, mm (anchor-to-endpoint sweep) */
  romMm: z.number().finite().positive().max(5_000),
});
export type BandStack = z.infer<typeof BandStackSchema>;

// ---- session logging (the guided log's write path) ----

const ActualRepsSchema = z.number().int().min(0).max(500);
const SlotIndexSchema = z.number().int().nonnegative();

export const LoggedSetSchema = z.object({
  /** Zero-based position in the prescription; omitted on legacy/free logs. */
  setIndex: SlotIndexSchema.optional(),
  /** actual reps completed — 0 legal for a missed loaded set */
  reps: ActualRepsSchema,
  /** actual weight, kg everywhere (bodyweight-only exercises log 0) */
  kg: z.number().finite().min(0).max(600),
  rpe: z.number().finite().min(1).max(10).nullish(),
  /** the band stack — present only on band sets; weight sets omit it */
  equipment: BandStackSchema.nullish(),
  /** computed at log time (P18 snapshot rule) — never a client input: the
   * service recalculates band sets on every write, so a stale value cannot
   * survive, and weight sets never carry them. Null = basis missing. */
  meanForceN: z.number().finite().positive().nullish(),
  // 0 is legal: a 0-rep band set stores honest zero work (not null — the
  // basis exists), so nonnegative, not positive (review F4)
  volumeJ: z.number().finite().nonnegative().nullish(),
});
export type LoggedSet = z.infer<typeof LoggedSetSchema>;

export const LoggedExerciseSchema = z.object({
  /** Zero-based position in the prescription, even when skipped rows are omitted. */
  exerciseIndex: SlotIndexSchema.optional(),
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
    repsEdits: z.never().optional(),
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
    // P18 honest fence (spec): a set is one kind of load — a stack and a
    // nonzero weight on the same set is ambiguous data, refused.
    for (const [ei, exercise] of log.exercises.entries()) {
      for (const [si, set] of exercise.sets.entries()) {
        if (set.equipment != null && set.kg > 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['exercises', ei, 'sets', si],
            message: 'a set is one kind of load — log the band stack or the weight, not both',
          });
        }
      }
    }
  });
export type LogWorkoutSessionInput = z.infer<typeof LogWorkoutSessionSchema>;

/** A conditional patch of actual reps, not a replacement session log. */
export const LogWorkoutRepsSchema = z.strictObject({
  date: DateKeySchema,
  planId: z.number().int().positive(),
  weekIndex: z.number().int().min(0).max(11),
  sessionIndex: z.number().int().min(0).max(9),
  repsEdits: z
    .array(
      z.object({
        exerciseIndex: SlotIndexSchema,
        setIndex: SlotIndexSchema,
        reps: ActualRepsSchema,
        /** Last confirmed actual; null means there was no saved set. */
        expectedReps: ActualRepsSchema.nullable(),
      }),
    )
    .min(1)
    .max(240),
});
export type LogWorkoutRepsInput = z.infer<typeof LogWorkoutRepsSchema>;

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
  /** The current week's sessions by default, or all plan weeks if requested. */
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

// ---- the band-volume series (P18) — kept out of the weight math ----

/** One date's band work for an exercise: Σ stored volumeJ over its band sets. */
export interface BandVolumePoint {
  date: string;
  /** Σ volumeJ of that exercise's band sets logged that date, or null when
   * every band set that day stored no volume (missing force basis) */
  volumeJ: number | null;
}

export interface BandVolumeSeries {
  /** library name when resolved, else the logged name */
  exercise: string;
  /** one point per log date, ascending */
  points: BandVolumePoint[];
}

export interface WorkoutStatsView {
  window: { start: string; end: string; days: number };
  logCount: number;
  /** descending by volume — the biggest movers first */
  volumeByMuscleGroup: VolumeByMuscleGroup[];
  /** descending by total tonnage — the select defaults to the first */
  repMaxes: RepMaxSeries[];
  /** band sets' own volume series per exercise — never in the weight math */
  bandVolume: BandVolumeSeries[];
}

// ---- recall and history reads (Helios §5.1/§5.3) ----

/**
 * Which movement a read is about: the library id when the caller has one, the
 * logged name otherwise (a legacy row may carry no id). Exactly one is needed —
 * the service refuses a selector with neither.
 */
export const ExerciseSelectorSchema = z
  .object({
    exerciseId: z.number().int().positive().nullish(),
    name: z.string().trim().min(1).max(120).nullish(),
  })
  .superRefine((selector, ctx) => {
    const hasId = selector.exerciseId !== null && selector.exerciseId !== undefined;
    const hasName = selector.name !== null && selector.name !== undefined;
    if (!hasId && !hasName) {
      ctx.addIssue({
        code: 'custom',
        message: 'pass exerciseId or name — a read with no exercise identity has no answer',
      });
    }
  });
export type ExerciseSelector = z.infer<typeof ExerciseSelectorSchema>;

/**
 * The last time a movement was performed — the "Last: 12 Dec · …" strip and the
 * autofill source. `null` from the service means the exercise has never been
 * logged: there is no zero-filled placeholder, because "no data" and "a bad
 * session" are different facts.
 */
export interface LastPerformanceView {
  /** the log's date, the day it was performed */
  date: string;
  logId: number;
  /** position in the prescription; null on a legacy/free log */
  setIndex: number | null;
  /** the top set's actual reps */
  reps: number;
  /** reps in reserve, when the write path recorded it */
  rir: number | null;
  rpe: number | null;
  /** a band set's setup in words ("heavy band doubled"); null on a weight set */
  equipmentSummary: string | null;
  /** the weight in kg — null on a band set, whose load is not a mass */
  kg: number | null;
}

/** The two load kinds a trend point can belong to — and their units. */
export const EXERCISE_HISTORY_UNITS = { mass: 'kg', band: 'J' } as const;
export type ExerciseHistoryKind = keyof typeof EXERCISE_HISTORY_UNITS;
export type ExerciseHistoryUnit = (typeof EXERCISE_HISTORY_UNITS)[ExerciseHistoryKind];

/**
 * One trend point. `unit` is a function of `kind` — never of the data — so a
 * chart cannot plot a joule on a kilogram axis.
 */
export interface ExerciseHistoryPoint {
  date: string;
  kind: ExerciseHistoryKind;
  /** mass: that day's best Epley e1RM in kg; band: Σ stored volumeJ that day */
  value: number;
  unit: ExerciseHistoryUnit;
}

export interface ExerciseHistoryView {
  /** the library's spelling when the selection matched a library row */
  exercise: { exerciseId: number | null; name: string };
  /** every point, ascending by date, mass before band on a shared date */
  points: ExerciseHistoryPoint[];
  /** the same points split by kind — the only shape a chart should plot */
  series: Record<ExerciseHistoryKind, ExerciseHistoryPoint[]>;
}

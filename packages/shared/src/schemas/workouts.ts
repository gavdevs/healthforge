import { z } from 'zod';

import type { LadderBandId } from '../data/bandLadder';
import type { FineMuscleTag, MuscleFamily } from '../utils/muscleTaxonomy';
import { FINE_MUSCLE_TAGS, MUSCLE_FAMILIES } from '../utils/muscleTaxonomy';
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
  /**
   * the plan's own statement that this movement is the session's finisher —
   * absent means main. A plan that never says so gets no finisher work.
   */
  role: z.enum(['main', 'finisher']).nullish(),
  /** optional rung of the owner's band ladder (1..127); prose stays free */
  ladderStepId: z.number().int().min(1).max(127).nullish(),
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

// ---- the muscle vocabulary (fine tags, families, per-movement setup) ----

/** A canonical fine muscle tag, mirroring the shared taxonomy. */
export const MuscleTagSchema = z.enum(FINE_MUSCLE_TAGS);
/** A roll-up family, mirroring the shared taxonomy. */
export const MuscleFamilySchema = z.enum(MUSCLE_FAMILIES);
/** The card's per-movement band setup — authority, never derived. */
export const SetupSchema = z.enum(['singled', 'doubled']);
export type Setup = z.infer<typeof SetupSchema>;

// ---- equipment (P18): bands are data, modelled with an honest estimate ----

/** Equipment kinds; `band` is the only one that carries a force spec. */
export const EquipmentKindSchema = z.enum([
  'band',
  'free_weight',
  'machine',
  'bodyweight',
  'platform',
]);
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

/**
 * How a band's `lambda_lo` was arrived at. `ratio_half_force` = solved from the
 * published 2:1 rating (f(λ) = f(λ_hi)/2) — the only basis available, since no
 * manual publishes platform height or hook offset; `rig_geometry` = derived
 * from a measured rig's short position. Stored per row so the honesty travels
 * with the number.
 */
export const LambdaLoBasisSchema = z.enum(['ratio_half_force', 'rig_geometry']);
export type LambdaLoBasis = z.infer<typeof LambdaLoBasisSchema>;

export const EquipmentSchema = z.object({
  id: z.number().int().positive(),
  label: z.string().trim().min(1).max(80),
  kind: EquipmentKindSchema,
  /** present only for bands — the force spec is the estimate basis */
  bandSpec: BandSpecSchema.nullish(),
  /** published dimensions, inches — bands only; the plates publish none */
  lengthIn: z.number().finite().positive().nullable(),
  widthIn: z.number().finite().positive().nullable(),
  thicknessIn: z.number().finite().positive().nullable(),
  /** the published singled rating, lbf — a rating, never a curve point */
  ratedLbfMin: z.number().finite().positive().nullable(),
  ratedLbfMax: z.number().finite().positive().nullable(),
  // ---- the band force model (v2, docs/research/band-force-model.md) ----
  // F(λ) = C·(λ − 1/λ²), C calibrated so F(λ_hi) = ratedLbfMax. All four are
  // null on a band the model has not been calibrated for (no published rating,
  // or a hand-typed band) — a read reports that gap instead of inventing a C.
  /** C, lbf — derived from the rating, never measured */
  stiffnessLbf: z.number().finite().positive().nullable(),
  /** the ratio the rated max applies at (3.0 = the manual's stretch ceiling) */
  lambdaHi: z.number().finite().min(1).nullable(),
  /** the bottom-of-range ratio; F(λ_lo) predicts the published minimum */
  lambdaLo: z.number().finite().min(1).nullable(),
  /** how λ_lo was arrived at — see LambdaLoBasisSchema */
  lambdaLoBasis: LambdaLoBasisSchema.nullable(),
  /** the method tag: 'neo_hookean_v1' today, a measured curve later */
  forceModel: z.string().nullable(),
  /** platforms: the published working load, lb */
  workingLoadLbf: z.number().finite().positive().nullable(),
  /** platforms: how the band routes through the hardware */
  routing: z.string().nullable(),
  /** platforms: the handling and safety notes */
  handling: z.string().nullable(),
  /** free-text notes carried by a seeded row (band layer/rating/ceiling) */
  notes: z.string().nullable(),
  /** epoch ms */
  createdAt: z.number(),
  /** epoch ms */
  updatedAt: z.number(),
});
export type EquipmentView = z.infer<typeof EquipmentSchema>;

// ---- the seeded exercise library (fine tags carry their families) ----

/** A library row as the web and MCP surfaces consume it. */
export interface ExerciseView {
  id: number;
  name: string;
  setup: Setup | null;
  muscleGroups: FineMuscleTag[];
  families: MuscleFamily[];
  equipment: string[];
}

export const ListExercisesInputSchema = z.object({
  /** a fine tag (exact) or a family (membership) */
  muscleGroup: z.union([MuscleTagSchema, MuscleFamilySchema]).optional(),
  setup: SetupSchema.optional(),
});
export type ListExercisesInput = z.infer<typeof ListExercisesInputSchema>;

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

// ---- the band stack a set may carry (P18 + per-set capture) ----

/** How one band is routed for this set. Closed so comparisons stay exact. */
export const BandOrientationSchema = z.enum(['longways', 'shortways', 'unknown', 'not_applicable']);
export type BandOrientation = z.infer<typeof BandOrientationSchema>;

/** What one band is attached to for this set. Closed for exact comparisons. */
export const BandAttachmentSchema = z.enum([
  'bar',
  'handle',
  'plate',
  'foot',
  'door_anchor',
  // §13's live vocabulary is bar | handle | plate | foot | door_anchor | rope |
  // other; `rope` is the loop through a handle or bar, recorded by the live
  // logger, so the enum that reads and writes the stack has to know it.
  'rope',
  'other',
  'unknown',
  'not_applicable',
]);
export type BandAttachment = z.infer<typeof BandAttachmentSchema>;

/**
 * One band's contribution to a set's stack: which equipment row, whether
 * the band is doubled (a doubled band pulls as two), and this band's own
 * routing/spacer count. Omitted or null fields mean "not recorded" — never
 * inferred from another band or set. `doubled` remains the single/doubled
 * bit everywhere (live P18 rows, backups, force math).
 */
export const BandStackItemSchema = z.object({
  equipmentId: z.number().int().positive(),
  doubled: z.boolean(),
  orientation: BandOrientationSchema.nullish(),
  attachment: BandAttachmentSchema.nullish(),
  /** spacer count for this band this set — a count only, no geometry */
  spacers: z.number().int().min(0).max(8).nullish(),
});
export type BandStackItem = z.infer<typeof BandStackItemSchema>;

/**
 * The equipment section of one logged set (spec): the band stack and the
 * elongation range the rep sweeps (mm). A set is one kind of load — the
 * log-level refine refuses a set carrying both a weight and a stack. A
 * stack without `romMm` records its setup with no force estimate.
 */
export const BandStackSchema = z
  .object({
    stack: z.array(BandStackItemSchema).min(1).max(8),
    /** the rep's elongation range, mm — absent/null = setup recorded, no estimate */
    romMm: z.number().finite().positive().max(5_000).nullish(),
  })
  .superRefine((equipment, ctx) => {
    const seen = new Set<number>();
    for (const [index, band] of equipment.stack.entries()) {
      if (seen.has(band.equipmentId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['stack', index, 'equipmentId'],
          message:
            'each band appears once per stack — two of the same band are recorded as doubled: true, not a repeated equipmentId',
        });
      }
      seen.add(band.equipmentId);
    }
  });
export type BandStack = z.infer<typeof BandStackSchema>;

// ---- the band force model read (v2) ----
//
// Imperial only: force in lbf, lengths in in, work in in·lbf. The published
// ladder and every Harambe manual are imperial, so nothing here crosses a unit
// boundary — no kg, no mm, no joules.

/**
 * One band of a force query: the equipment row plus its doubling state. A
 * doubled band is two copies of the same curve, exactly as the published
 * "doubled" column composes.
 */
export const BandForceStackItemSchema = z.object({
  equipmentId: z.number().int().positive(),
  doubled: z.boolean(),
});
export type BandForceStackItem = z.infer<typeof BandForceStackItemSchema>;

/**
 * "What is a stack pulling at this range of motion?" — the band stack, the
 * rep's travel in inches, and optionally the reps (for work per set) and the
 * top stretch ratio (defaults to each band's calibrated ceiling). A rep is a
 * length, not a ratio: λ sweeps `romIn / restLengthIn` wide.
 */
export const BandForceQuerySchema = z.object({
  stack: z.array(BandForceStackItemSchema).min(1).max(8),
  /** inches of band travel per rep (the rep's elongation range, imperial) */
  romIn: z.number().finite().positive().max(120),
  /** reps in the set; 0 is an honest missed set (zero work, real force) */
  reps: z.number().int().min(0).max(1_000).optional(),
  /**
   * The stretch ratio the rep tops out at; omit for the band's own λ_hi (the
   * manual's 3× ceiling). The domain refuses anything past the ceiling with
   * the manual's own sentence — the bound here is deliberately loose so that
   * refusal is the error a caller sees.
   */
  topLambda: z.number().finite().gt(1).max(10).optional(),
});
export type BandForceQuery = z.infer<typeof BandForceQuerySchema>;

/** One band's contribution to a force read, with its own curve values. */
export interface BandForceBandRead {
  equipmentId: number;
  label: string;
  doubled: boolean;
  /** C, lbf */
  stiffnessLbf: number;
  lambdaHi: number;
  lambdaLo: number;
  lambdaLoBasis: LambdaLoBasis | null;
  forceModel: string;
  /** the extension ratio at the bottom and top of this rep's stroke */
  lambdaBottom: number;
  lambdaTop: number;
  /** stack contribution (× 2 when doubled), lbf */
  forceBottomLbf: number;
  forceTopLbf: number;
  workPerSetInLbf: number;
}

/**
 * The force read a coach quotes from: per-band curves, the stack's force at
 * both ends of the stroke, the stroke's mean force and the set's work — all
 * model estimates calibrated to a published rating, labelled `estimated`.
 */
export interface BandForceRead {
  forceModel: string;
  romIn: number;
  reps: number;
  bands: BandForceBandRead[];
  stackForceBottomLbf: number;
  stackForceTopLbf: number;
  /** the stroke's mean force, lbf — one number to compare band sets by */
  meanForceLbf: number;
  /** ∫F·dL over one rep, in·lbf */
  workPerSetInLbf: number;
  /** per-rep work × reps, in·lbf */
  workTotalInLbf: number;
  /** true, always: this is a model output, not a measured trace */
  estimated: true;
  /** the honesty line the caller shows beside the number */
  note: string;
}

/** One equipment row as the equipment card and the coach read it. */
export interface EquipmentForceView {
  equipmentId: number;
  label: string;
  /** the modelled range F(λ_lo)..F(λ_hi), lbf — null when no model is calibrated */
  forceRangeLbf: { minLbf: number; maxLbf: number } | null;
  stiffnessLbf: number | null;
  lambdaHi: number | null;
  lambdaLo: number | null;
  lambdaLoBasis: LambdaLoBasis | null;
  forceModel: string | null;
  notes: string | null;
}

/**
 * One equipment row's logged usage — the equipment card's USED BY column.
 *
 * `sets` counts logged set entries that carry this `equipmentId` anywhere in
 * their stack, once per set (a band listed twice on one set is still one set),
 * across every logged set: the session tree plus the pre-rebuild archive, with a
 * migrated set counted once rather than once per table. It is a fact about
 * history, not about the active plan's prescription: editing or completing a plan
 * cannot change it.
 */
export interface EquipmentUsageView {
  equipmentId: number;
  /** set entries that carried this row, deduplicated per set */
  sets: number;
}

// ---- the ladder's setup sub-steps (spacers and ropes, no force delta) ----

/**
 * The setup inputs a rung may carry: 0–4 spacers (each shortens one loop by
 * 1/2 in) and a rope of 5, 6, 12 1/2 or 29 in knot-to-tail. They are
 * recorded and labelled with the vendor's direction of effect only; they
 * never create ladder rows or a force number.
 */
export const LadderSetupSchema = z.object({
  spacers: z.number().int().min(0).max(4).optional(),
  ropeIn: z.union([z.literal(5), z.literal(6), z.literal(12.5), z.literal(29)]).optional(),
});
export type LadderSetup = z.infer<typeof LadderSetupSchema>;

// ---- session logging (the guided log's write path) ----

const ActualRepsSchema = z.number().int().min(0).max(500);
const SlotIndexSchema = z.number().int().nonnegative();

/** One cadence phase, seconds — independently optional, never derived. */
const CadencePhaseSchema = z.number().finite().min(0).max(30).nullish();

/**
 * A set's repetition tempo. Each phase is independently optional; an absent
 * phase is stored null and never inferred from a plan, another set, or the
 * session's duration. Not a comparability input.
 */
export const CadenceSchema = z
  .object({
    downS: CadencePhaseSchema,
    pauseS: CadencePhaseSchema,
    upS: CadencePhaseSchema,
  })
  .nullish()
  .transform((cadence) =>
    cadence == null
      ? null
      : {
          downS: cadence.downS ?? null,
          pauseS: cadence.pauseS ?? null,
          upS: cadence.upS ?? null,
        },
  )
  // the key itself stays optional on a draft; the service stores an absent
  // cadence as null (never an inferred tempo)
  .optional();
export type Cadence = z.infer<typeof CadenceSchema>;

export const LoggedSetSchema = z.object({
  /** Zero-based position in the prescription; omitted on legacy/free logs. */
  setIndex: SlotIndexSchema.optional(),
  /** actual reps completed — 0 legal for a missed loaded set */
  reps: ActualRepsSchema,
  /** actual weight, kg everywhere (bodyweight-only exercises log 0) */
  kg: z.number().finite().min(0).max(600),
  rpe: z.number().finite().min(1).max(10).nullish(),
  /** reps in reserve (0 = none left, 10 = ten left), independent of rpe */
  rir: z.number().finite().min(0).max(10).nullish(),
  /** repetition tempo, recorded or absent — never derived from rpe/rir */
  cadence: CadenceSchema,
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

// ---- comparable-set readback (per-set capture) ----

/**
 * The comparison query: exercise identity, literal set index, and the setup
 * to compare. `equipment: null` means a weight set — never band history.
 * `excludeLogId` drops one stored log from the answer (matches *and* the
 * mismatch candidate): the writer passes the log it just created, because
 * today's own set is not history. Omitted/null reads every log.
 */
export const ComparableSetsQuerySchema = z
  .object({
    exerciseId: z.number().int().positive().nullish(),
    name: z.string().trim().min(1).max(120).nullish(),
    setIndex: SlotIndexSchema,
    equipment: BandStackSchema.nullish(),
    excludeLogId: z.number().int().positive().nullish(),
  })
  .superRefine((query, ctx) => {
    if (query.exerciseId == null && (query.name == null || query.name.trim() === '')) {
      ctx.addIssue({
        code: 'custom',
        message: 'pass exerciseId or name — a comparison needs an exercise identity',
      });
    }
  });
export type ComparableSetsQuery = z.infer<typeof ComparableSetsQuerySchema>;

/** One exact-setup match, newest first. */
export interface ComparableSetMatch {
  date: string;
  reps: number;
  rir: number | null;
  rpe: number | null;
  logId: number;
  setIndex: number;
  equipment: BandStack | null;
}

/** Explicit none: the most recent same-exercise/same-index candidate's diff. */
export interface ComparableSetMismatch {
  message: string;
  differingFields: string[];
  candidate: {
    logId: number;
    date: string;
    setIndex: number;
    equipment: BandStack | null;
  } | null;
}

export interface ComparableSetsView {
  matches: ComparableSetMatch[];
  none: ComparableSetMismatch | null;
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

// ---- the band ladder view (P19): one service, web + MCP surfaces ----

/** One rung of the owner's ladder with the published manufacturer's rating. */
export interface LadderStepView {
  /** published row position, 1..127 */
  id: number;
  label: string;
  /** member bands, heaviest → lightest */
  bands: LadderBandId[];
  /** published resistance, lbf — the manufacturer's rating, not a spec */
  lbfSingled: [number, number];
  lbfDoubled: [number, number];
  /** the rung of the newest logged band set */
  current: boolean;
}

export interface LadderSubStepsView {
  spacerShortensLoopIn: number;
  spacersPerSet: number;
  ropeLengthsIn: number[];
  spacerEffect: string;
  ropeEffect: string;
}

export interface BandLadderView {
  /** the owner's rungs, ordered by published minimum (strictly increasing) */
  steps: LadderStepView[];
  current: LadderStepView | null;
  next: LadderStepView | null;
  previous: LadderStepView | null;
  subSteps: LadderSubStepsView;
  /** published rungs excluded because a member band is not owned */
  excludedRungs: number;
  /** equipment band labels that match no published colour */
  unmatchedBands: string[];
}

// ---- the weekly summary's workout block ----

export interface WorkoutsSummaryBlock {
  planId: number | null;
  planName: string | null;
  /** plan week containing today; null when no plan / not started / expired */
  weekIndex: number | null;
  /** sessions of that week with computed date <= today */
  sessionsPlanned: number;
  /** planned slots of that week holding a `complete` session */
  sessionsDone: number;
  /** round(100 × done / planned); null when nothing is planned */
  completionPct: number | null;
  /** logged sets of the week's non-abandoned sessions (all load kinds) */
  setsDone: number;
  /** Σ reps × kg over that week's logged mass sets; null when none carried a load */
  tonnageKg: number | null;
  /** Σ stored band work (J) over that week's logged band sets; null when none had a snapshot */
  bandWorkJ: number | null;
  note: string;
}

// ---- the history stats (volume + rep-max, FR-10) ----

export interface VolumeByMuscleGroup {
  group: string;
  /**
   * The tag's family. `'other'` marks a logged exercise that did not resolve
   * to a library row — kept visible rather than silently dropped, and outside
   * the six-family roll-up.
   */
  family: MuscleFamily | 'other';
  /** Σ (reps × kg × weight) over the window — counts for every listed tag */
  volumeKg: number;
  setCount: number;
}

export interface VolumeByFamily {
  family: MuscleFamily;
  /** the sum of the family's fine buckets, by construction */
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
  /** descending by volume — the biggest fine tags first */
  volumeByMuscleGroup: VolumeByMuscleGroup[];
  /** the six-family roll-up of the fine table, descending by volume */
  volumeByFamily: VolumeByFamily[];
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

// ---- the session-tree reads (rebuild §5, migration 0017/0018) --------------
//
// The normalized tree made three questions answerable that the JSON archive
// could not: what is open right now, what is next inside it, and what a finished
// session actually contains. These views are the read side of that — one shape
// per screen, canonical units throughout (kg, N, mm, s — the web converts to
// imperial for display, never the other way round), and every missing value
// NULL.
//
// The rule this file exists to keep (rebuild §6, W3's acceptance): a read
// returns null where the data is missing, never 0. Zero is a measurement — a
// bodyweight set, a missed attempt, a stack that was done nothing with — while
// absence is a different fact that a surface prints as an em dash. So: a
// duration that was never recorded is null, not 0; a band set with no range of
// motion stores no force and no work (null, with `forceBasis` naming what is
// missing), and a session whose sets are all bodyweight has no tonnage total at
// all rather than a confident 0 kg.

export const WorkoutSessionStatusSchema = z.enum(['active', 'paused', 'complete', 'abandoned']);
export type WorkoutSessionStatus = z.infer<typeof WorkoutSessionStatusSchema>;

export const WorkoutSetStateSchema = z.enum(['pending', 'logged', 'skipped']);
export type WorkoutSetState = z.infer<typeof WorkoutSetStateSchema>;

/**
 * Why a band set has no force interval, or `complete` when it has one. Stored on
 * the set at compute time, so "no estimate" is always stated rather than silent.
 */
export const ForceBasisSchema = z.enum([
  'complete',
  'rom_missing',
  'spec_missing',
  'model_missing',
]);
export type ForceBasis = z.infer<typeof ForceBasisSchema>;

/** How a printed duration was arrived at — the three cases of §5.4, and no other. */
export const DurationBasisSchema = z.enum(['measured', 'estimated']);
export type DurationBasis = z.infer<typeof DurationBasisSchema>;

// ---- read inputs ----

export const TodayInputSchema = z.object({
  /** the anchor day, "YYYY-MM-DD"; the server's local today when omitted */
  date: DateKeySchema.optional(),
});
export type TodayInput = z.infer<typeof TodayInputSchema>;

export const SessionRefInputSchema = z.object({
  /** the client-minted resume key — 'legacy:<id>' for a migrated session */
  ref: z.string().trim().min(1).max(120),
});
export type SessionRefInput = z.infer<typeof SessionRefInputSchema>;

export const WorkoutHistoryInputSchema = z.object({
  /** `all` keeps unfinished sessions too; abandoned ones are never history */
  filter: z.enum(['all', 'complete', 'unfinished']).optional(),
  limit: z.number().int().positive().max(50).optional(),
});
export type WorkoutHistoryInput = z.infer<typeof WorkoutHistoryInputSchema>;
export type WorkoutHistoryFilter = NonNullable<WorkoutHistoryInput['filter']>;

/** The Exercise screen's "last 5" — five is the read's own budget, not the caller's. */
export const RECENT_PERFORMANCES_LIMIT = 5;

// ---- the set ----

/** One band in a set's stack: which equipment row, in what reading order. */
export interface WorkoutSetBandView {
  equipmentId: number;
  /** the equipment row's label; null when the row has vanished (never invented) */
  label: string | null;
  position: number;
}

/** One attachment in the ordered list — "bar + door anchor" is two of these. */
export interface WorkoutSetAttachmentView {
  attachment: BandAttachment;
  /** the catalog implement when it exists (a specific bar, handles, a plate) */
  equipmentId: number | null;
  /** the owner's own words for `other` */
  label: string | null;
  position: number;
}

/**
 * The stack setup, entered once for the whole set (§13): a stack shares its
 * routing, spacers and platform, so the model has one answer per set and not one
 * per band.
 */
export interface WorkoutSetSetupView {
  doubled: boolean;
  orientation: BandOrientation | null;
  spacers: number | null;
  platformId: number | null;
  ropeLoops: number | null;
}

/**
 * The stored force snapshot for a set with a complete basis: the model interval
 * at both ends of the sweep, the modelled work, the elongation it was taken at,
 * and the method that produced it. These are ESTIMATES — the surface labels them
 * `est.` — and they are a snapshot: a later model does not rewrite them.
 */
export interface WorkoutSetForceView {
  loN: number;
  hiN: number;
  workJ: number;
  lambdaLo: number | null;
  lambdaHi: number | null;
  /** 'neo_hookean_v1' today; the tag is how two curves stay distinguishable */
  method: string;
  computedAt: number | null;
}

/** One set row. Pending sets are present but carry no actuals — never filled from targets. */
export interface WorkoutSetView {
  position: number;
  state: WorkoutSetState;
  /** actual reps; null unless the set is logged (0 is a legal recorded attempt) */
  reps: number | null;
  /** the mass in kg; null on a band set, 0 only for a logged bodyweight set */
  kg: number | null;
  rir: number | null;
  rpe: number | null;
  /** the sweep, mm — remembered from the last time, null when nothing is known */
  romMm: number | null;
  /** tempo phases, seconds — independently recorded, never inferred; null = not recorded */
  cadence: { downS: number | null; pauseS: number | null; upS: number | null } | null;
  setup: WorkoutSetSetupView;
  attachments: WorkoutSetAttachmentView[];
  bands: WorkoutSetBandView[];
  /** a band set's load in words ("heavy band single"); null on a mass set */
  bandSummary: string | null;
  /** the attachments in words ("bar + door anchor"); null when there are none */
  attachmentSummary: string | null;
  /** null when there is no interval to show — `forceBasis` says why */
  force: WorkoutSetForceView | null;
  forceBasis: ForceBasis | null;
  /** 1 means a migrated stack disagreed; the per-band truth is in `legacyBandSetup` */
  setupVariance: boolean;
  /** the original per-band setup, verbatim JSON, when `setupVariance` is set */
  legacyBandSetup: string | null;
}

// ---- the exercise slot ----

/** One exercise slot of a session, with its set rows in position order. */
export interface WorkoutExerciseView {
  position: number;
  /** the library row when the movement was known; null for a typed-in name */
  exerciseId: number | null;
  /** the name as logged — never re-read from the library (a rename is not a rewrite) */
  name: string;
  targetSets: number | null;
  /** the prescription's reps expression, verbatim ('8', '8–12') */
  targetReps: string | null;
  targetLoad: string | null;
  targetRpe: number | null;
  notes: string | null;
  sets: WorkoutSetView[];
  /** sets with state 'logged' — a real count, so 0 is honest here */
  setsLogged: number;
  setsTotal: number;
}

// ---- the session ----

/** Where the owner is: the first set that still has nothing recorded on it. */
export interface WorkoutNextSetView {
  exercisePosition: number;
  setPosition: number;
}

/** A whole session, as one read: the tree the session screen renders and History expands. */
export interface WorkoutSessionTreeView {
  ref: string;
  date: string;
  title: string;
  status: WorkoutSessionStatus;
  /** the CAS token the close/pause writes must carry */
  version: number;
  planId: number | null;
  weekIndex: number | null;
  sessionIndex: number | null;
  startedAt: number | null;
  endedAt: number | null;
  /** the recorded duration; null when the session never recorded one */
  durationMin: number | null;
  /** minutes since `startedAt` for an open session; null once it is closed or never started */
  elapsedMin: number | null;
  /** the felt half of the calibration, 0–10; null when the question was skipped */
  feltRpe: number | null;
  notes: string | null;
  /** true when the row was migrated from `workout_logs` — the receipt says so */
  legacy: boolean;
  exercises: WorkoutExerciseView[];
  setsLogged: number;
  setsTotal: number;
  next: WorkoutNextSetView | null;
  /** Σ modelled work over logged band sets with a basis; null when none has one */
  workJ: number | null;
  /** Σ reps × kg over logged mass sets; null when no set carried a positive mass */
  tonnageKg: number | null;
}

// ---- Today ----

/**
 * One logged set as Today prints it: the movement, what was done, and the setup
 * the force estimate came from. `force` is null when the model had no complete
 * basis, and `forceBasis` names the missing piece — a set with no interval is
 * stated, never filled with a zero.
 */
export interface WorkoutTodaySetView {
  position: number;
  exercisePosition: number;
  /** the movement's name as it was logged */
  exercise: string;
  state: WorkoutSetState;
  reps: number | null;
  rir: number | null;
  rpe: number | null;
  /** the mass in kg; null on a band set, whose load is not a mass */
  kg: number | null;
  /** the sweep the estimate was taken at, mm; null when none was recorded */
  romMm: number | null;
  /** the bands in stack order, in the owner's own labels */
  bands: string[];
  /** how the stack was rigged, as recorded; null when nothing was recorded */
  orientation: BandOrientation | null;
  /** `bar + door anchor`; null when the set carried no attachments */
  attachmentSummary: string | null;
  spacers: number | null;
  /** the set's own doubling — a copy count on the stack, not a second band */
  doubled: boolean;
  force: WorkoutSetForceView | null;
  forceBasis: ForceBasis | null;
}

/** One recalled set with the day it happened — door 01's and next-up's detail. */
export interface WorkoutTodayRecallView extends WorkoutTodaySetView {
  date: string;
  sessionRef: string;
}

/**
 * A session's work, as Today's visible rows and its accordions state it. The
 * totals are sums over the logged band sets that have a basis; every one of them
 * is null when no set qualifies, because a total over no contribution is not
 * "0 work done", it is a number with no basis.
 */
export interface WorkoutTodayWorkView {
  ref: string;
  date: string;
  title: string;
  status: WorkoutSessionStatus;
  setsLogged: number;
  setsTotal: number;
  setsSkipped: number;
  /** logged sets that carried a band stack */
  setsWithBands: number;
  /** Σ modelled work over the logged band sets that have a basis, joules */
  workJ: number | null;
  /** the lowest interval end and the highest, across the sets that have one, newtons */
  forceLoN: number | null;
  forceHiN: number | null;
  /** the mean of the per-set mean forces, newtons — the session's one force number */
  meanForceN: number | null;
  /**
   * 10 × mean force ÷ the stacks' rated maximum, 0–10: the modelled load on the
   * same scale as felt effort, so the two can be subtracted. Null without both.
   */
  loadIndex: number | null;
  /** the felt half of the calibration, 0–10; null when the question was skipped */
  feltRpe: number | null;
  notes: string | null;
  /** the logged and skipped sets, in exercise-then-set order */
  sets: WorkoutTodaySetView[];
}

/**
 * The movement a planned session starts with, and the last time it was done.
 * `last` is null when the movement has never been performed: there is no
 * zero-filled stand-in for "never", and `sessions` is 0 rather than missing.
 */
export interface WorkoutTodayFirstView {
  name: string;
  exerciseId: number | null;
  sets: number;
  /** the prescription's reps expression, verbatim */
  repTarget: string;
  loadScheme: string | null;
  /** the recalled set of the most recent performance */
  last: WorkoutTodayRecallView | null;
  /** sessions that performed this movement */
  sessions: number;
  /** the best reps on record for it; null when never performed */
  bestReps: number | null;
  /** the last five performances, newest first — the Exercise-history accordion */
  recent: WorkoutTodayRecallView[];
}

/** One starting door of §5.1 — at most three, always smallest first. */
export interface WorkoutDoorView {
  kind: 'one-set' | 'planned' | 'finisher';
  title: string;
  /** the planned slot this door opens; null for the one-set door */
  weekIndex: number | null;
  sessionIndex: number | null;
  /** exercises and sets behind the door; null when it has no prescription */
  exercises: number | null;
  sets: number | null;
  /** the printed duration; null = nothing to defend, the row shows an em dash */
  durationMin: number | null;
  /** how `durationMin` was arrived at; null exactly when `durationMin` is null */
  durationBasis: DurationBasis | null;
  /**
   * The movement the door opens with, its setup and its last performance — what
   * turns a label into information. Null on a door with no prescription (the
   * one-set door) and on one whose first movement cannot be identified.
   */
  first: WorkoutTodayFirstView | null;
  /** the most recent set of this door's own work; null when it was never done */
  last: WorkoutTodayRecallView | null;
}

/** The open session row that replaces the doors. */
export interface WorkoutResumeView {
  ref: string;
  title: string;
  status: 'active' | 'paused';
  elapsedMin: number | null;
  setsLogged: number;
  setsTotal: number;
  next: WorkoutNextSetView | null;
}

/**
 * One cell of the week strip: a mark, never a verdict. `recorded` = a session
 * exists on that day, `today` = the anchor day with nothing yet on it, `nothing`
 * = a gap. There is deliberately no `missed` state (§9.1, §11).
 */
export interface WorkoutWeekCellView {
  date: string;
  /** 'Mon' … 'Sun' */
  weekday: string;
  state: 'recorded' | 'today' | 'nothing';
  /** the plan's session on this day; null when the plan has nothing planned */
  planned: string | null;
  /** the title of the session on record that day; null when nothing is recorded */
  recorded: string | null;
}

/** The lapse line — only when there is one, and stated once, never as a debt. */
export interface WorkoutLapseView {
  /** the day of the last completed session */
  date: string;
  /** whole days between that day and the anchor */
  days: number;
}

export interface WorkoutTodayView {
  /** the anchor day the read was taken at */
  date: string;
  plan: {
    id: number;
    name: string | null;
    /** the plan week containing the anchor; null before the start / after the end */
    weekIndex: number | null;
    weekLabel: string | null;
  } | null;
  /** the open session; when set, `doors` is empty — one decision at a time */
  resume: WorkoutResumeView | null;
  doors: WorkoutDoorView[];
  week: WorkoutWeekCellView[];
  lapse: WorkoutLapseView | null;
  /**
   * The day's work — the anchor day's session, else the most recent one — as the
   * visible band-work and effort rows and the accordions state it. Null only when
   * nothing has ever been logged.
   */
  work: WorkoutTodayWorkView | null;
  /** completed sessions on record — a count, so 0 is the honest empty answer */
  sessionCount: number;
  /** the day of the most recent completed session; null when there is none */
  lastSessionDate: string | null;
  /** `used` counts the band rows that appear in at least one logged set */
  equipment: { bands: number; plates: number; other: number; used: number };
  /** true when nothing has ever been logged and no plan exists — the empty state */
  empty: boolean;
}

// ---- History ----

export interface WorkoutHistoryView {
  /** the filter the read actually applied */
  filter: WorkoutHistoryFilter;
  /** newest first, capped by the limit */
  rows: WorkoutSessionTreeView[];
  /** sessions matching the filter, ignoring the limit */
  total: number;
}

// ---- last performance, read from the session tree ----

/**
 * The last time a movement was performed, read from the session tree (the JSON
 * archive's `LastPerformanceView` is the migration-era twin and keeps its shape
 * until W12 retires that path). Null from the service means never performed:
 * there is no zero-filled placeholder, because "no data" and "a bad set" are
 * different facts.
 */
export interface WorkoutLastPerformanceView {
  date: string;
  sessionRef: string;
  title: string;
  exercisePosition: number;
  /** the recalled set's position — the highest that actually happened */
  setPosition: number;
  reps: number;
  rir: number | null;
  rpe: number | null;
  /** the mass in kg; null on a band set, whose load is not a mass */
  kg: number | null;
  /** a band set's load in words; null on a mass set */
  bandSummary: string | null;
  /**
   * the sweep that set was recorded at, mm — and therefore what the *next* set
   * of this movement is estimated at (§12: ROM is remembered, not typed). Null
   * when that set never recorded one, which is a state and not a zero.
   */
  romMm: number | null;
  /** the stored interval, i.e. the estimate the surface prints with its `est.` */
  force: WorkoutSetForceView | null;
  forceBasis: ForceBasis | null;
}

/** The Exercise screen's "last 5": one recalled set per session, newest first. */
export interface WorkoutRecentPerformancesView {
  exercise: { exerciseId: number | null; name: string };
  performances: WorkoutLastPerformanceView[];
}

// ---- effort calibration, read from the session tree ----

/** The span the History block draws (§5): 28 days, one line, no second window. */
export const EFFORT_WINDOW_DAYS = 28;

/** The read's ceiling — a caller may ask for less, never for an unbounded span. */
export const EFFORT_MAX_DAYS = 90;

export const EffortInputSchema = z.object({
  /** the window in days; omitted = 28 */
  days: z.number().int().min(1).max(EFFORT_MAX_DAYS).optional(),
});
export type EffortInput = z.infer<typeof EffortInputSchema>;

/**
 * One finished session on the calibration table. Every field is a measurement
 * the tables actually hold, and a missing one is null — never a zero:
 *
 * - `felt` is the owner's own 0–10 rating from the close sheet; null when the
 *   question was skipped, and never derived from the sets (that would fabricate
 *   his half of the calibration and make Δ zero by construction);
 * - `strength` and `hr` are the two modelled halves of the effort index on its
 *   0–100 scale; `strength` is null when no set performed a rep, and `hr` is
 *   null without a linked health session (or without a usable HR basis);
 * - `strain` is the device's own number on its own 0–21 scale — copied, never
 *   rescaled onto the index;
 * - `delta` is `felt` minus the strength estimate read on the same 0–10, i.e.
 *   calibration of the two human-comparable halves. HR and strain never enter
 *   it.
 */
export interface WorkoutEffortRowView {
  ref: string;
  date: string;
  title: string;
  felt: number | null;
  strength: number | null;
  hr: number | null;
  strain: number | null;
  delta: number | null;
}

/** The calibration block's read: the window it applied and its rows, newest first. */
export interface WorkoutEffortView {
  days: number;
  /** finished sessions only — an open session has no felt rating to calibrate */
  rows: WorkoutEffortRowView[];
}

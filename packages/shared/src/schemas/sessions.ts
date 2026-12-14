// The session tree's wire contract: one session, ordered exercise slots, and the
// sets the owner touches (docs/plans/workouts-rebuild.md §8, tasks 2.1).
//
// Why this file exists at all: the old write path replaced a whole `workout_logs`
// JSON row, so a half-finished session had no state and a retry could rewrite
// history. Here a session has a client-minted `ref` (the resume key), a status and
// a `version`; a set is written by its stable position; and the setup of a band
// stack is entered ONCE per set with its attachments as an ordered list (§13,
// owner iteration 2026-12-14 (b)).
//
// The rules enforced here are the ones that are pure input checks — a set is one
// kind of load, a logged set carries reps, `pending`/`skipped` carry no actuals,
// a band appears once per stack (doubling is a flag), `other` needs its label.
// Everything that needs the database (equipment rows, the force snapshot, CAS
// against the stored version) lives in `apps/api/src/features/workouts/sessions.ts`
// and refuses with the same words.

import { z } from 'zod';

import { DateKeySchema } from './foods';
import { BandOrientationSchema, CadenceSchema } from './workouts';

// ---- enums the service and the tables share ----

/**
 * Why a band set has — or has not — a force interval. Never a silent null.
 *
 * Named `SetForceBasis*` so it cannot collide with the read surface's own basis
 * enum: both lanes describe the same stored column, and two `export *`s of one
 * name would leave the merged package failing to typecheck.
 */
export const SetForceBasisSchema = z.enum([
  'complete',
  'rom_missing',
  'spec_missing',
  'model_missing',
]);
export type SetForceBasis = z.infer<typeof SetForceBasisSchema>;

/** The session's status. Only `complete` counts toward completion and totals. */
export const SessionStatusSchema = z.enum(['active', 'paused', 'complete', 'abandoned']);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

/** The set's state. Only `logged` carries actuals; `skipped` keeps the receipt. */
export const SetStateSchema = z.enum(['pending', 'logged', 'skipped']);
export type SetState = z.infer<typeof SetStateSchema>;

/**
 * The attachment vocabulary of §13 — a *subset* of `BandAttachmentSchema`: the
 * live logger offers implements the owner can actually have on the rig, so
 * `unknown` / `not_applicable` are not inputs (a stack with no attachment simply
 * sends none). `other` carries the owner's own words in `label`. The subset
 * relation is asserted in `sessions.test.ts`.
 */
export const SET_ATTACHMENT_VOCABULARY = [
  'bar',
  'handle',
  'plate',
  'foot',
  'door_anchor',
  'rope',
  'other',
] as const;
export const SetAttachmentSchema = z.enum(SET_ATTACHMENT_VOCABULARY);
export type SetAttachment = z.infer<typeof SetAttachmentSchema>;

// ---- identity ----

/**
 * The resume key: a client-minted uuid v4, unique per profile. Bounded and
 * permissive rather than a strict uuid regex on purpose — it is an opaque
 * address, and a migrated row's `legacy:<id>` is a legitimate stored value; the
 * write path refuses a non-active session by status, not by spelling.
 */
export const SessionRefSchema = z
  .string()
  .trim()
  .min(8)
  .max(64)
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9:_-]*$/,
    'the ref is the client-minted key: letters, digits, "-" and ":" only',
  );

/** The planned slot a session fulfils — all three, or none. */
export const SessionSlotSchema = z.object({
  planId: z.number().int().positive(),
  weekIndex: z.number().int().nonnegative(),
  sessionIndex: z.number().int().nonnegative(),
});
export type SessionSlot = z.infer<typeof SessionSlotSchema>;

// ---- inputs ----

/**
 * One exercise slot. `position` is the identity inside the session and is stable
 * for the session's lifetime; `name` is denormalised on purpose, so editing the
 * library never rewrites a logged session.
 */
export const SessionExerciseInputSchema = z.object({
  position: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(120),
  /** the library row when one exists; null/absent when the owner typed a name */
  exerciseId: z.number().int().positive().nullish(),
  targetSets: z.number().int().min(1).max(30).nullish(),
  /** the prescription's reps expression, verbatim ('8' | '8–12') */
  targetReps: z.string().trim().min(1).max(40).nullish(),
  targetLoad: z.string().trim().min(1).max(200).nullish(),
  targetRpe: z.number().finite().min(0).max(10).nullish(),
  notes: z.string().trim().max(1_000).nullish(),
});
export type SessionExerciseInput = z.infer<typeof SessionExerciseInputSchema>;

/**
 * The stack setup, entered ONCE for the whole set (§13): "when I'm stacking bars,
 * I don't want to enter doubled, attachment, orientation, spacers for each band."
 * `doubled` is the copy count for the whole stack, never a second band row.
 */
export const SetSetupInputSchema = z.object({
  doubled: z.boolean().optional(),
  orientation: BandOrientationSchema.nullish(),
  /** spacer count 0–8 — a count only, no geometry */
  spacers: z.number().int().min(0).max(8).nullish(),
  /** the platform the stack is rigged on, when it is a catalog row */
  platformId: z.number().int().positive().nullish(),
  /** rope loops through the handle/bar, a count */
  ropeLoops: z.number().int().min(0).max(8).nullish(),
});
export type SetSetupInput = z.infer<typeof SetSetupInputSchema>;

/** One band of the stack: identity only — the setup is the set's. */
export const SetBandInputSchema = z.object({
  equipmentId: z.number().int().positive(),
});
export type SetBandInput = z.infer<typeof SetBandInputSchema>;

/**
 * One attachment, in reading order: a bar plus a door anchor is two rows. The
 * catalog row is optional (a specific bar becomes distinguishable later), and
 * `other` must say what it is.
 */
export const SetAttachmentInputSchema = z
  .object({
    attachment: SetAttachmentSchema,
    equipmentId: z.number().int().positive().nullish(),
    label: z.string().trim().min(1).max(60).nullish(),
  })
  .superRefine((attachment, ctx) => {
    if (attachment.attachment === 'other' && attachment.label == null) {
      ctx.addIssue({
        code: 'custom',
        path: ['label'],
        message:
          'an "other" attachment needs its label — the vocabulary grows by the owner\'s words',
      });
    }
  });
export type SetAttachmentInput = z.infer<typeof SetAttachmentInputSchema>;

const ActualRepsSchema = z.number().int().min(0).max(500);

/**
 * A set write: `PUT /workouts.sessions/{ref}/exercises/{i}/sets/{j}` in the plan,
 * `workouts.sets.upsert` on the wire. Keyed by `(session_exercise_id, position)`,
 * so a retry is a no-op and an edit is an update — never a second row.
 *
 * `exercise` carries the slot the set belongs to, so one call is enough for a
 * phone that resumes with only its own draft in hand; the slot is upserted by
 * `position` under the same discipline as the set.
 */
export const SetUpsertInputSchema = z
  .object({
    ref: SessionRefSchema,
    exercise: SessionExerciseInputSchema,
    /** 0-based position inside the slot; stable across retries */
    position: z.number().int().nonnegative().max(50),
    state: SetStateSchema.default('logged'),
    /** actual reps — 0 is a legal recorded attempt; required when `logged` */
    reps: ActualRepsSchema.nullish(),
    /** the mass, kg everywhere; 0 is bodyweight, never a measured load */
    kg: z.number().finite().min(0).max(600).nullish(),
    rir: z.number().finite().min(0).max(10).nullish(),
    rpe: z.number().finite().min(0).max(10).nullish(),
    /** tempo: recorded or absent, never inferred from rpe */
    cadence: CadenceSchema,
    /** the rep's sweep, mm — the basis of the force estimate */
    romMm: z.number().finite().positive().max(5_000).nullish(),
    /** ONE setup object per set (§13), never per band */
    setup: SetSetupInputSchema.optional(),
    /** the stack, in order; empty/absent = a mass (or bodyweight) set */
    bands: z.array(SetBandInputSchema).max(8).optional(),
    /** ordered attachments: bar + door anchor is two entries */
    attachments: z.array(SetAttachmentInputSchema).max(6).optional(),
  })
  .superRefine((input, ctx) => {
    const state = input.state ?? 'logged';
    const bands = input.bands ?? [];
    const attachments = input.attachments ?? [];

    // §8.3.1 — one kind of load. A bodyweight set is kg = 0, not a stack.
    if (bands.length > 0 && input.kg != null && input.kg > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['kg'],
        message: `set ${input.exercise.position}.${input.position} is one kind of load: a positive mass or a band stack, never both`,
      });
    }

    // §8.3.2 — a logged set carries its reps (0 is a legal attempt), and a
    // pending/skipped row carries no actuals at all.
    const actuals =
      input.reps != null ||
      input.kg != null ||
      input.rir != null ||
      input.rpe != null ||
      input.romMm != null ||
      input.cadence != null ||
      input.setup !== undefined ||
      bands.length > 0 ||
      attachments.length > 0;

    if (state === 'logged') {
      if (input.reps == null) {
        ctx.addIssue({
          code: 'custom',
          path: ['reps'],
          message: `set ${input.exercise.position}.${input.position}: a logged set needs its reps — 0 is a legal recorded attempt, empty is not`,
        });
      }
      if (input.kg == null && bands.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['kg'],
          message: `set ${input.exercise.position}.${input.position}: a logged set records its load — kg (0 for bodyweight) or the band stack`,
        });
      }
    } else if (actuals) {
      ctx.addIssue({
        code: 'custom',
        path: ['state'],
        message: `set ${input.exercise.position}.${input.position} is ${state}: only a logged set carries actuals, this write carries some`,
      });
    }

    // §8.3.4 — one row per equipment per set; two of the same band is doubled.
    const seen = new Set<number>();
    for (const [index, band] of bands.entries()) {
      if (seen.has(band.equipmentId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['bands', index, 'equipmentId'],
          message:
            'each band appears once per set — two of the same band are recorded as setup.doubled: true, not a repeated row',
        });
      }
      seen.add(band.equipmentId);
    }

    // attachments are an ordered list, so two identical positions cannot exist;
    // duplicates of the same *implement* are allowed (they are two rows only if
    // the owner really means two, and the order is the reading order).
  });
export type SetUpsertInput = z.infer<typeof SetUpsertInputSchema>;

/**
 * Open (or re-open) a session by its `ref`: the idempotent upsert of §8.4, the
 * `PUT /workouts.sessions{ref}` of the plan. Reopening the same ref never creates
 * a second session; a retried open after a lost response returns the stored one.
 *
 * `exercises` seeds the slots (and one `pending` set per prescribed set) so a
 * partial session has real pending rows for the NEXT marker. Omitted with a
 * `plan` slot, the plan's own prescription seeds them.
 */
export const SessionOpenInputSchema = z
  .object({
    ref: SessionRefSchema,
    date: DateKeySchema,
    title: z.string().trim().min(1).max(120),
    /** the planned slot this fulfils; absent for a free session ("One set") */
    plan: SessionSlotSchema.nullish(),
    /** epoch ms; defaults to now — never back-dated by the server */
    startedAt: z.number().int().positive().nullish(),
    exercises: z.array(SessionExerciseInputSchema).max(40).optional(),
  })
  .superRefine((input, ctx) => {
    const positions = new Set<number>();
    for (const [index, exercise] of (input.exercises ?? []).entries()) {
      if (positions.has(exercise.position)) {
        ctx.addIssue({
          code: 'custom',
          path: ['exercises', index, 'position'],
          message: `exercise position ${exercise.position} appears twice — a slot is identified by its position`,
        });
      }
      positions.add(exercise.position);
    }
  });
export type SessionOpenInput = z.infer<typeof SessionOpenInputSchema>;

/** `pause` / `resume` / `abandon`: identity plus the CAS token, nothing else. */
export const SessionTransitionInputSchema = z.object({
  ref: SessionRefSchema,
  /** the version the caller read; a stale one is refused with the current session */
  version: z.number().int().nonnegative(),
});
export type SessionTransitionInput = z.infer<typeof SessionTransitionInputSchema>;

/**
 * `discard` carries its confirmation: the UI asks first ("Discard, confirmed"),
 * and the server refuses an unconfirmed abandon so a stray write can never free a
 * slot.
 */
export const SessionAbandonInputSchema = SessionTransitionInputSchema.extend({
  confirm: z.literal(true),
});
export type SessionAbandonInput = z.infer<typeof SessionAbandonInputSchema>;

/**
 * Close a session. `feltRpe` is the felt half of the calibration (0–10), stored
 * separately from anything measured. `durationMin` is recorded when the caller
 * measured it; otherwise the service derives it from the stored start and end
 * (an integer count of real minutes, not a guess at a plan's estimate).
 */
export const SessionCloseInputSchema = SessionTransitionInputSchema.extend({
  feltRpe: z.number().finite().min(0).max(10).nullish(),
  notes: z.string().trim().max(2_000).nullish(),
  durationMin: z.number().finite().min(0).max(1_440).nullish(),
  /** epoch ms; defaults to now */
  endedAt: z.number().int().positive().nullish(),
});
export type SessionCloseInput = z.infer<typeof SessionCloseInputSchema>;

// ---- views ----

/** The stored force interval: a snapshot of the model, with the reason for a null. */
export const SetForceViewSchema = z.object({
  /** newtons at the bottom / top of the sweep */
  loN: z.number().nullable(),
  hiN: z.number().nullable(),
  /** reps × the modelled work of one rep, joules */
  workJ: z.number().nullable(),
  lambdaLo: z.number().nullable(),
  lambdaHi: z.number().nullable(),
  /** 'neo_hookean_v1' | null — a future measured curve gets its own tag */
  method: z.string().nullable(),
  /** why there is (or is not) a number; null only for a set with no stack */
  basis: SetForceBasisSchema.nullable(),
  /** epoch ms of the snapshot */
  computedAt: z.number().nullable(),
});
export type SetForceView = z.infer<typeof SetForceViewSchema>;

/** The setup as stored: stack-level (§13). */
export const SetSetupViewSchema = z.object({
  doubled: z.boolean(),
  orientation: BandOrientationSchema.nullable(),
  spacers: z.number().nullable(),
  platformId: z.number().nullable(),
  ropeLoops: z.number().nullable(),
});
export type SetSetupView = z.infer<typeof SetSetupViewSchema>;

export const SetBandViewSchema = z.object({
  position: z.number().int().nonnegative(),
  equipmentId: z.number().int().positive(),
});
export type SetBandView = z.infer<typeof SetBandViewSchema>;

export const SetAttachmentViewSchema = z.object({
  position: z.number().int().nonnegative(),
  attachment: SetAttachmentSchema,
  equipmentId: z.number().nullable(),
  label: z.string().nullable(),
});
export type SetAttachmentView = z.infer<typeof SetAttachmentViewSchema>;

export const SetViewSchema = z.object({
  id: z.number().int().positive(),
  position: z.number().int().nonnegative(),
  state: SetStateSchema,
  reps: z.number().nullable(),
  /** null on a band set: a stack has no mass */
  kg: z.number().nullable(),
  rir: z.number().nullable(),
  rpe: z.number().nullable(),
  cadence: z
    .object({
      downS: z.number().nullable(),
      pauseS: z.number().nullable(),
      upS: z.number().nullable(),
    })
    .nullable(),
  romMm: z.number().nullable(),
  setup: SetSetupViewSchema,
  /** 1 = migrated from a legacy stack whose entries disagreed — read legacyBandSetup */
  setupVariance: z.boolean(),
  legacyBandSetup: z.string().nullable(),
  bands: z.array(SetBandViewSchema),
  attachments: z.array(SetAttachmentViewSchema),
  /** null when the set carries no stack (nothing to estimate, nothing to explain) */
  force: SetForceViewSchema.nullable(),
  /** epoch ms */
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type SetView = z.infer<typeof SetViewSchema>;

export const SessionExerciseViewSchema = z.object({
  id: z.number().int().positive(),
  position: z.number().int().nonnegative(),
  exerciseId: z.number().nullable(),
  /** the name as logged — never re-read from the library */
  name: z.string(),
  targetSets: z.number().nullable(),
  targetReps: z.string().nullable(),
  targetLoad: z.string().nullable(),
  targetRpe: z.number().nullable(),
  notes: z.string().nullable(),
  sets: z.array(SetViewSchema),
});
export type SessionExerciseView = z.infer<typeof SessionExerciseViewSchema>;

/** One session as every surface reads it: identity, status/version, and the tree. */
export const SessionViewSchema = z.object({
  id: z.number().int().positive(),
  ref: z.string(),
  date: z.string(),
  planId: z.number().nullable(),
  weekIndex: z.number().nullable(),
  sessionIndex: z.number().nullable(),
  title: z.string(),
  status: SessionStatusSchema,
  /** the CAS token; every transition returns the new value */
  version: z.number().int().nonnegative(),
  /** epoch ms */
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  durationMin: z.number().nullable(),
  /** the felt half of the calibration, 0–10 — never a score */
  feltRpe: z.number().nullable(),
  notes: z.string().nullable(),
  /** the workout_logs row a migrated session came from (§8.5); null when live */
  legacyLogId: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
  exercises: z.array(SessionExerciseViewSchema),
});
export type SessionView = z.infer<typeof SessionViewSchema>;

// The MCP bulk-log wire contract (docs/plans/workouts-rebuild.md §8.6,
// openspec/changes/rebuild-workouts/tasks.md 6.1).
//
// `log_workout` stayed the bulk path — one call logs a whole session — but it is
// no longer a JSON row of its own: it writes the 0017/0018 tables through the
// same service the web logger and the phone use (`openSession` → `upsertSet` per
// row → `closeSession`), so there is exactly one write path and no second shape
// of truth.
//
// Owner iteration 2026-12-14 (b) is the reason for this file's field names: the
// stack's setup (`doubled`, `orientation`, `spacers`, `platformId`, `ropeLoops`)
// is entered ONCE for the set, never per band; the bands are an identity list;
// and the attachments are a PLURAL ordered list, because a bar plus a door
// anchor is two rows rather than one word.
//
// `setIndex` / `exerciseIndex` keep their MCP spelling (they are the 0-based
// positions of `workout_sets.position` and `workout_session_exercises.position`);
// the existing coach prompts and the doc rows use them, and renaming a wire
// field buys nothing a rebuild card should pay for.

import { z } from 'zod';

import { DateKeySchema } from './foods';
import { SessionRefSchema, SetAttachmentInputSchema, SetSetupInputSchema } from './sessions';
import { CadenceSchema } from './workouts';

/** One band of the stack: identity only — the setup is the set's (§13). */
export const McpSetBandSchema = z.object({
  equipmentId: z.number().int().positive(),
});
export type McpSetBand = z.infer<typeof McpSetBandSchema>;

/**
 * One logged set, as the coach sends it. `kg` is the mass everywhere (0 for a
 * bodyweight set) and is absent on a band set: a stack records no mass, and a
 * stack plus a positive kg is refused by the service, not quietly merged.
 */
export const McpLoggedSetSchema = z.object({
  /** 0-based position inside the exercise; defaults to the array index */
  setIndex: z.number().int().nonnegative().max(50).optional(),
  /** actual reps — 0 is a legal recorded attempt */
  reps: z.number().int().min(0).max(500),
  kg: z.number().finite().min(0).max(600).nullish(),
  rpe: z.number().finite().min(0).max(10).nullish(),
  rir: z.number().finite().min(0).max(10).nullish(),
  /** tempo: recorded or absent, never inferred */
  cadence: CadenceSchema,
  /** the rep's sweep, mm — the basis of the force estimate; null = no estimate */
  romMm: z.number().finite().positive().max(5_000).nullish(),
  /** the stack's setup, entered ONCE for the set */
  setup: SetSetupInputSchema.optional(),
  /** the stack, in reading order; absent/empty = a mass (or bodyweight) set */
  bands: z.array(McpSetBandSchema).max(8).optional(),
  /** the attachments as an ordered list: bar + door anchor is two entries */
  attachments: z.array(SetAttachmentInputSchema).max(6).optional(),
});
export type McpLoggedSet = z.infer<typeof McpLoggedSetSchema>;

export const McpLoggedExerciseSchema = z.object({
  /** 0-based slot position; defaults to the array index */
  exerciseIndex: z.number().int().nonnegative().max(39).optional(),
  name: z.string().trim().min(1).max(120),
  exerciseId: z.number().int().positive().nullish(),
  sets: z.array(McpLoggedSetSchema).min(1).max(30),
});
export type McpLoggedExercise = z.infer<typeof McpLoggedExerciseSchema>;

/**
 * The whole call. `sessionRef` is optional and is the idempotency key: a coach
 * that mints one gets the same "a retry is not a second session" property the
 * phone has. Without it the ref is derived — deterministic for a planned slot
 * (`mcp:<plan>:<week>:<session>`) and minted per call for a free session, so a
 * repeated free-session call without a ref is a second session, by design.
 */
export const McpLogWorkoutInputSchema = z
  .object({
    date: DateKeySchema,
    planId: z.number().int().positive().nullish(),
    weekIndex: z.number().int().min(0).max(11).nullish(),
    sessionIndex: z.number().int().min(0).max(9).nullish(),
    sessionTitle: z.string().trim().min(1).max(120),
    sessionRef: SessionRefSchema.optional(),
    exercises: z.array(McpLoggedExerciseSchema).min(1).max(20),
    /** a measured duration; the session's start is derived from it when given */
    durationMin: z.number().finite().positive().max(600).nullish(),
    /** the felt half of the calibration, 0–10 — asked once, never inferred */
    feltRpe: z.number().finite().min(0).max(10).nullish(),
    notes: z.string().trim().max(2_000).nullish(),
  })
  .superRefine((input, ctx) => {
    const parts = [input.planId, input.weekIndex, input.sessionIndex];
    const given = parts.filter((part) => part !== null && part !== undefined).length;
    if (given !== 0 && given !== 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['planId'],
        message:
          'planId, weekIndex and sessionIndex together identify a planned session — pass all three or none',
      });
    }
  });
export type McpLogWorkoutInput = z.infer<typeof McpLogWorkoutInputSchema>;

/**
 * The comparison query: the exercise, the literal set position, and the exact
 * setup to compare. The setup is optional — omitted, it is read back from the
 * most recent stored set at that position (so a coach that has just logged a set
 * can ask "what did I do last time?" without restating the rig).
 */
export const McpComparableQuerySchema = z
  .object({
    exerciseId: z
      .number()
      .int()
      .positive()
      .nullish()
      .describe('the library id; with a name too, the id decides'),
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .nullish()
      .describe('the logged spelling of the movement'),
    /** the set's 0-based position (the `setIndex` of the log that wrote it) */
    setIndex: z
      .number()
      .int()
      .nonnegative()
      .max(50)
      .describe("the set's 0-based position — the setIndex of the log that wrote it"),
    /** the rig to compare; omitted reads it from the newest stored attempt */
    setup: SetSetupInputSchema.optional().describe(
      "the set's one setup object (doubled, orientation, spacers, platformId, ropeLoops)",
    ),
    bands: z
      .array(McpSetBandSchema)
      .max(8)
      .optional()
      .describe('the stack as equipment ids; order is not part of the rig'),
    attachments: z
      .array(SetAttachmentInputSchema)
      .max(6)
      .optional()
      .describe('the ordered attachments — a bar plus a door anchor is two entries'),
    romMm: z
      .number()
      .finite()
      .positive()
      .max(5_000)
      .nullish()
      .describe('the sweep to compare, mm — omitted/null matches only a set with no sweep'),
    /** drop this session from the answer — pass the ref log_workout returned */
    excludeSessionRef: SessionRefSchema.optional().describe(
      'drop this session from the answer — pass the sessionRef log_workout returned',
    ),
  })
  .superRefine((query, ctx) => {
    if (query.exerciseId == null && (query.name == null || query.name.trim() === '')) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: 'pass exerciseId or name — a comparison needs an exercise identity',
      });
    }
  });
export type McpComparableQuery = z.infer<typeof McpComparableQuerySchema>;

/** The ref a bulk log uses for a planned slot when the caller mints none. */
export function bulkLogRefForSlot(planId: number, weekIndex: number, sessionIndex: number): string {
  return `mcp:${planId}:${weekIndex}:${sessionIndex}`;
}

/** The ref a bulk log mints for a free (unplanned) session. */
export function bulkLogRefForFreeSession(date: string, minted: string): string {
  return `mcp:${date}:${minted}`;
}

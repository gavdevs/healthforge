// The coach-side contracts (card t_9692af91, plan §4A): the exercise guide the
// coach reads before answering "how do I do a Z Press", the if-then ritual it
// sets with the owner, and the append-only note it leaves on a session.
//
// Every guarded write carries `confirm` in the MCP tool schema and the handler
// refuses without it — omission produces an effect-specific error, not a
// generic validation error (docs/mcp-write-contract.md).

import { z } from 'zod';

import { DateKeySchema } from './foods';

// ---- the weekly if-then ritual ----

/** Training days are named, not numbered, in every payload the coach sees. */
export const WEEKDAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WeekdaySchema = z.enum(WEEKDAYS);

/** ISO weekday index: Monday = 0 … Sunday = 6 (the column's own order). */
export function weekdayIndex(day: Weekday): number {
  return WEEKDAYS.indexOf(day);
}

export function weekdayName(index: number): Weekday {
  const day = WEEKDAYS[index];
  if (day === undefined) throw new Error(`no weekday at index ${index}`);
  return day;
}

/** One training day: "if {cue} → {action}". Both halves are the owner's words. */
export const IfThenDaySchema = z.object({
  day: WeekdaySchema,
  cue: z.string().trim().min(1).max(200),
  action: z.string().trim().min(1).max(200),
});
export type IfThenDay = z.infer<typeof IfThenDaySchema>;

/**
 * The write: `days` upserts those days (one row per day — a re-set replaces),
 * `clear` removes them. Reversible by construction: the response carries the
 * rows it replaced, and the row it replaced is what `days` writes back.
 */
export const SetIfThenPlanSchema = z
  .object({
    days: z.array(IfThenDaySchema).min(1).max(7).optional(),
    clear: z.array(WeekdaySchema).min(1).max(7).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.days === undefined && input.clear === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'set_if_then_plan needs days to write, clear to remove, or both',
      });
    }
    const written = (input.days ?? []).map((row) => row.day);
    const duplicates = written.filter((day, index) => written.indexOf(day) !== index);
    for (const day of duplicates) {
      ctx.addIssue({
        code: 'custom',
        path: ['days'],
        message: `${day} appears twice — one row per training day`,
      });
    }
    for (const day of input.clear ?? []) {
      if (written.includes(day)) {
        ctx.addIssue({
          code: 'custom',
          path: ['clear'],
          message: `${day} is both written and cleared in one call`,
        });
      }
    }
  });
export type SetIfThenPlanInput = z.infer<typeof SetIfThenPlanSchema>;

/** The whole weekly plan, Monday-first. */
export interface IfThenPlanView {
  days: IfThenDay[];
  /** epoch ms of the newest row write; null when nothing is set */
  updatedAt: number | null;
}

// ---- the coach's append-only note ----

/**
 * A note about a session or a movement inside it. There is no update or delete
 * input anywhere: a note is appended beside the log, never merged into it.
 */
export const CoachNoteSchema = z.object({
  /** the session's date; defaults to the referenced log's date, then to today */
  date: DateKeySchema.optional(),
  /** the logged session this note is about */
  workoutLogId: z.number().int().positive().optional(),
  /** narrows the note to one movement of that session */
  exerciseName: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().min(1).max(2_000),
});
export type CoachNoteInput = z.infer<typeof CoachNoteSchema>;

export interface CoachNoteView {
  id: number;
  date: string;
  workoutLogId: number | null;
  sessionTitle: string | null;
  exerciseName: string | null;
  note: string;
  author: string;
  /** epoch ms */
  createdAt: number;
}

// ---- the exercise guide (read) ----

/** Exactly one identity: a library id, or a name the owner said. */
export const GetExerciseSchema = z
  .object({
    exerciseId: z.number().int().positive().optional(),
    name: z.string().trim().min(1).max(120).optional(),
  })
  .superRefine((input, ctx) => {
    const given = Number(input.exerciseId !== undefined) + Number(input.name !== undefined);
    if (given !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'get_exercise needs exactly one of exerciseId or name',
      });
    }
  });
export type GetExerciseInput = z.infer<typeof GetExerciseSchema>;

export const DEMO_SOURCES = ['harambe_site', 'youtube', 'none'] as const;
export type DemoSource = (typeof DEMO_SOURCES)[number];
export const DEMO_MEDIA = ['linked', 'local'] as const;
export type DemoMedia = (typeof DEMO_MEDIA)[number];

/** A guide field the library row does not carry — named, never invented. */
export const GUIDE_GAPS = ['instructions', 'cues', 'demo'] as const;
export type GuideGap = (typeof GUIDE_GAPS)[number];

export interface ExerciseGuideView {
  /** markdown ordered list of steps in our own words; null = not written yet */
  instructionsMd: string | null;
  /** markdown bullet list of 2–4 short cues; null = not written yet */
  cuesMd: string | null;
  demoUrl: string | null;
  demoSource: DemoSource | null;
  demoMedia: DemoMedia | null;
  source: string | null;
  sourceUrl: string | null;
  /** what this row is still missing, so the caller can say so out loud */
  gaps: GuideGap[];
}

/** The most recent logged session of the movement, sets verbatim. Distinct from
 * workouts' `LastPerformanceView`, which is the single set a "last time" strip
 * recalls; this one carries the whole session's sets for the exercise detail. */
export interface ExerciseLastSessionView {
  /**
   * the `workout_logs` row this session was migrated from; null for a session
   * logged after the rebuild (the archive stopped taking writes in W10)
   */
  logId: number | null;
  /** the session's own address — always present, migrated or live */
  sessionRef: string | null;
  date: string;
  sessionTitle: string;
  exerciseName: string;
  exerciseIndex: number | null;
  /** epoch ms */
  loggedAt: number;
  sets: Array<{
    setIndex: number | null;
    reps: number;
    kg: number;
    rpe: number | null;
    /** true when the stored set carries a band stack instead of a weight */
    banded: boolean;
  }>;
}

export interface ExerciseDetailView {
  id: number;
  name: string;
  setup: 'singled' | 'doubled' | null;
  muscleGroups: string[];
  families: string[];
  equipment: string[];
  guide: ExerciseGuideView;
  /** null when the movement has never been logged — never a fabricated zero */
  lastPerformance: ExerciseLastSessionView | null;
}

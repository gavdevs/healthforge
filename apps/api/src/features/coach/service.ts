// The coach's two small writes (card t_9692af91, plan §4A) — one service
// behind both surfaces, exactly like log_water/log_fast:
//
//  • the if-then ritual: one row per training day, upserted by (profile, day)
//    so a re-set replaces the day instead of stacking a second intention on
//    it. Reversible: the write returns what it replaced, and `clear` removes
//    a day outright.
//  • coach_note: append-only. There is no update and no delete here on
//    purpose — a note sits beside a logged set, it never rewrites one.

import type {
  CoachNoteInput,
  CoachNoteView,
  IfThenDay,
  IfThenPlanView,
  SetIfThenPlanInput,
} from '@healthforge/shared/schemas';
import { weekdayIndex, weekdayName } from '@healthforge/shared/schemas';
import { todayKey } from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { coachNotes, ifThenPlans, workoutLogs } from '../../db/schema';

// ---- the if-then ritual ----

interface IfThenRow {
  dayOfWeek: number;
  cue: string;
  action: string;
  updatedAt: Date;
}

function rowToDay(row: IfThenRow): IfThenDay {
  return { day: weekdayName(row.dayOfWeek), cue: row.cue, action: row.action };
}

function orderedDays(days: readonly IfThenDay[]): IfThenDay[] {
  return [...days].sort((a, b) => weekdayIndex(a.day) - weekdayIndex(b.day));
}

/** The weekly plan, Monday-first — an empty list when nothing is set. */
export function ifThenPlan(db: Db): IfThenPlanView {
  const rows = db
    .select({
      dayOfWeek: ifThenPlans.dayOfWeek,
      cue: ifThenPlans.cue,
      action: ifThenPlans.action,
      updatedAt: ifThenPlans.updatedAt,
    })
    .from(ifThenPlans)
    .orderBy(asc(ifThenPlans.dayOfWeek))
    .all() as IfThenRow[];
  const newest = rows.reduce<Date | null>(
    (latest, row) => (latest === null || row.updatedAt > latest ? row.updatedAt : latest),
    null,
  );
  return { days: rows.map(rowToDay), updatedAt: newest === null ? null : newest.getTime() };
}

export interface SetIfThenPlanResult {
  plan: IfThenPlanView;
  /** the rows this call replaced — write them back to undo it */
  replaced: IfThenDay[];
  /** the rows this call removed — same undo, in reverse */
  cleared: IfThenDay[];
}

/**
 * Upsert one row per named day and/or clear named days, in one transaction.
 * A day is named, so the payload can never carry an impossible weekday; the
 * column's CHECK is the second fence.
 */
export function setIfThenPlan(db: Db, input: SetIfThenPlanInput): SetIfThenPlanResult {
  const writes = orderedDays(input.days ?? []);
  const clears = input.clear ?? [];
  const { replaced, cleared } = db.transaction(
    (tx) => {
      const wanted = [...writes.map((row) => weekdayIndex(row.day)), ...clears.map(weekdayIndex)];
      const existing =
        wanted.length === 0
          ? []
          : (tx
              .select({
                dayOfWeek: ifThenPlans.dayOfWeek,
                cue: ifThenPlans.cue,
                action: ifThenPlans.action,
                updatedAt: ifThenPlans.updatedAt,
              })
              .from(ifThenPlans)
              .where(inArray(ifThenPlans.dayOfWeek, wanted))
              .all() as IfThenRow[]);
      const priorByDay = new Map(existing.map((row) => [row.dayOfWeek, rowToDay(row)]));

      const replaced: IfThenDay[] = [];
      const cleared: IfThenDay[] = [];
      const now = new Date();
      for (const row of writes) {
        const dayOfWeek = weekdayIndex(row.day);
        const prior = priorByDay.get(dayOfWeek);
        if (prior !== undefined) replaced.push(prior);
        tx.insert(ifThenPlans)
          .values({ dayOfWeek, cue: row.cue, action: row.action, updatedAt: now })
          .onConflictDoUpdate({
            target: [ifThenPlans.profileId, ifThenPlans.dayOfWeek],
            set: { cue: row.cue, action: row.action, updatedAt: now },
          })
          .run();
        priorByDay.set(dayOfWeek, row);
      }
      for (const day of clears) {
        const dayOfWeek = weekdayIndex(day);
        const prior = priorByDay.get(dayOfWeek);
        if (prior !== undefined) {
          cleared.push(prior);
          tx.delete(ifThenPlans).where(eq(ifThenPlans.dayOfWeek, dayOfWeek)).run();
        }
      }
      return { replaced, cleared };
    },
    { behavior: 'immediate' },
  );
  return { plan: ifThenPlan(db), replaced, cleared };
}

// ---- coach_note (append-only) ----

interface CoachNoteRow {
  id: number;
  date: string;
  workoutLogId: number | null;
  sessionTitle: string | null;
  exerciseName: string | null;
  note: string;
  author: string;
  createdAt: Date;
}

function rowToNote(row: CoachNoteRow): CoachNoteView {
  return {
    id: row.id,
    date: row.date,
    workoutLogId: row.workoutLogId,
    sessionTitle: row.sessionTitle,
    exerciseName: row.exerciseName,
    note: row.note,
    author: row.author,
    createdAt: row.createdAt.getTime(),
  };
}

const NOTE_COLUMNS = {
  id: coachNotes.id,
  date: coachNotes.date,
  workoutLogId: coachNotes.workoutLogId,
  sessionTitle: coachNotes.sessionTitle,
  exerciseName: coachNotes.exerciseName,
  note: coachNotes.note,
  author: coachNotes.author,
  createdAt: coachNotes.createdAt,
};

/**
 * Append a note. When it names a logged session the note borrows that log's
 * date and title and leaves the log row untouched — the note is a new row,
 * never an edit.
 */
export function appendCoachNote(db: Db, input: CoachNoteInput): CoachNoteView {
  let date = input.date;
  let sessionTitle: string | null = null;
  if (input.workoutLogId !== undefined) {
    const log = db
      .select({
        id: workoutLogs.id,
        date: workoutLogs.date,
        sessionTitle: workoutLogs.sessionTitle,
      })
      .from(workoutLogs)
      .where(eq(workoutLogs.id, input.workoutLogId))
      .get();
    if (log === undefined) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `no workout log ${input.workoutLogId} — a note attaches to a session that exists`,
      });
    }
    sessionTitle = log.sessionTitle;
    if (date === undefined) date = log.date;
    if (input.date !== undefined && input.date !== log.date) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `workout log ${log.id} is dated ${log.date}, not ${input.date} — omit date when naming the log`,
      });
    }
  }
  const row = db
    .insert(coachNotes)
    .values({
      date: date ?? todayKey(),
      workoutLogId: input.workoutLogId ?? null,
      sessionTitle,
      exerciseName: input.exerciseName ?? null,
      note: input.note,
    })
    .returning(NOTE_COLUMNS)
    .get() as CoachNoteRow;
  return rowToNote(row);
}

/** Notes newest first, optionally narrowed to a date or a logged session. */
export function coachNoteList(
  db: Db,
  filter: { date?: string; workoutLogId?: number; limit?: number } = {},
): CoachNoteView[] {
  const clauses = [
    filter.date === undefined ? undefined : eq(coachNotes.date, filter.date),
    filter.workoutLogId === undefined
      ? undefined
      : eq(coachNotes.workoutLogId, filter.workoutLogId),
  ].filter((clause) => clause !== undefined);
  const query = db
    .select(NOTE_COLUMNS)
    .from(coachNotes)
    .orderBy(desc(coachNotes.date), desc(coachNotes.id))
    .limit(filter.limit ?? 50);
  const rows = (
    clauses.length === 0 ? query : query.where(and(...clauses))
  ).all() as CoachNoteRow[];
  return rows.map(rowToNote);
}

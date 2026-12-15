// A `workout_logs` writer for TESTS — the archive is read-only in production.
//
// Since W10 the session tree (`workout_sessions` → … → `workout_set_bands`) is the
// only write path, and W12 deleted the last archive writer that shipped
// (`workouts.log` / `logWorkoutSession`). Several tests still need to describe a
// database that *predates* the rebuild — five archive rows, a stack that exists
// only in the archive, a health link stored on the old column — so that fixture
// lives here, in one place, and nothing under `features/` imports it.
//
// It writes what it is given. It computes no force interval and no snapshot: those
// are the session tree's job now (see `features/workouts/sessions.ts`), and a test
// that wants a stored snapshot has to write the tree.

import type {
  LoggedExercise,
  LogWorkoutSessionInput,
  WorkoutLogView,
} from '@healthforge/shared/schemas';

import type { Db } from './client';

interface ArchiveRow {
  id: number;
  date: string;
  plan_id: number | null;
  week_index: number | null;
  session_index: number | null;
  session_title: string;
  exercises: string;
  duration_min: number | null;
  notes: string | null;
  created_at: number | null;
}

function asMs(value: number | null): number {
  return value ?? 0;
}

function readRow(db: Db, id: number): WorkoutLogView {
  const row = db.$client
    .prepare(
      `SELECT id, date, plan_id, week_index, session_index, session_title, exercises,
              duration_min, notes, created_at
       FROM workout_logs WHERE id = ?`,
    )
    .get(id) as ArchiveRow | undefined;
  if (row === undefined)
    throw new Error(`archive fixture: workout_logs ${id} vanished after write`);
  return {
    id: row.id,
    date: row.date,
    planId: row.plan_id,
    weekIndex: row.week_index,
    sessionIndex: row.session_index,
    sessionTitle: row.session_title,
    exercises: JSON.parse(row.exercises) as LoggedExercise[],
    durationMin: row.duration_min,
    notes: row.notes,
    createdAt: asMs(row.created_at),
  };
}

/**
 * Insert one archive row, replacing the row that already holds the same planned
 * slot (the archive's own `workout_logs_plan_session_unique` semantics). A row
 * with no plan triple appends.
 */
export function insertArchiveLog(db: Db, input: LogWorkoutSessionInput): WorkoutLogView {
  const hasPlanRef = input.planId != null && input.weekIndex != null && input.sessionIndex != null;
  const exercises = JSON.stringify(input.exercises);
  const now = Date.now();

  if (hasPlanRef) {
    const existing = db.$client
      .prepare(
        `SELECT id FROM workout_logs
         WHERE plan_id = ? AND week_index = ? AND session_index = ?`,
      )
      .get(input.planId, input.weekIndex, input.sessionIndex) as { id: number } | undefined;
    if (existing !== undefined) {
      db.$client
        .prepare(
          `UPDATE workout_logs
           SET date = ?, session_title = ?, exercises = ?, duration_min = ?, notes = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.date,
          input.sessionTitle,
          exercises,
          input.durationMin ?? null,
          input.notes ?? null,
          now,
          existing.id,
        );
      return readRow(db, existing.id);
    }
  }

  const inserted = db.$client
    .prepare(
      `INSERT INTO workout_logs
         (profile_id, date, plan_id, week_index, session_index, session_title, exercises,
          duration_min, notes, created_at, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id`,
    )
    .get(
      input.date,
      hasPlanRef ? input.planId : null,
      hasPlanRef ? input.weekIndex : null,
      hasPlanRef ? input.sessionIndex : null,
      input.sessionTitle,
      exercises,
      input.durationMin ?? null,
      input.notes ?? null,
      now,
      now,
    ) as { id: number };
  return readRow(db, inserted.id);
}

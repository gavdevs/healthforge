// The exercise library read surface (card t_a90b41c1, D4/D6). The table is
// seeded by migration 0012 — 14 legacy rows plus the 51 Harambe movements —
// so this module only reads, validates, and exposes it. Every stored tag must
// be a canonical fine tag; a row that drifts fails loudly instead of being
// silently bucketed.

import type {
  ExerciseDetailView,
  ExerciseGuideView,
  ExerciseLastSessionView,
  ExerciseView,
  GetExerciseInput,
  GuideGap,
  ListExercisesInput,
} from '@healthforge/shared/schemas';
import { DEMO_MEDIA, DEMO_SOURCES } from '@healthforge/shared/schemas';
import {
  type FineMuscleTag,
  familyOfTag,
  isFineMuscleTag,
  isMuscleFamily,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';

import type { Db } from '../../db/client';

interface ExerciseRow {
  id: number;
  name: string;
  setup: string | null;
  muscle_groups: unknown;
  equipment: unknown;
}

function stringArray(value: unknown, field: string, name: string): string[] {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `exercise "${name}" has an unreadable ${field}`,
      });
    }
  }
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `exercise "${name}" has a malformed ${field}`,
    });
  }
  return parsed;
}

function rowToView(row: ExerciseRow): ExerciseView {
  const muscleGroups = stringArray(row.muscle_groups, 'muscle_groups', row.name).map((tag) => {
    if (!isFineMuscleTag(tag)) {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `exercise "${row.name}" carries unknown muscle tag "${tag}"`,
      });
    }
    return tag;
  }) satisfies FineMuscleTag[];

  let setup: ExerciseView['setup'] = null;
  if (row.setup !== null) {
    if (row.setup !== 'singled' && row.setup !== 'doubled') {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `exercise "${row.name}" carries unknown setup "${row.setup}"`,
      });
    }
    setup = row.setup;
  }

  return {
    id: row.id,
    name: row.name,
    setup,
    muscleGroups,
    families: [...new Set(muscleGroups.map((tag) => familyOfTag(tag)))],
    equipment: stringArray(row.equipment, 'equipment', row.name),
  };
}

/**
 * The library, name-ordered. A filter's `muscleGroup` matches a fine tag
 * exactly or a family by membership; `setup` matches the card's own value
 * (a filtered list never includes the two null-setup bodyweight movements).
 */
export function listExercises(db: Db, filter: ListExercisesInput = {}): ExerciseView[] {
  const rows = db.$client
    .prepare('SELECT id, name, setup, muscle_groups, equipment FROM exercises ORDER BY name')
    .all() as ExerciseRow[];
  const views = rows.map(rowToView);
  return views.filter((exercise) => {
    if (filter.muscleGroup !== undefined) {
      const wanted = filter.muscleGroup;
      const matches = isFineMuscleTag(wanted)
        ? exercise.muscleGroups.includes(wanted)
        : isMuscleFamily(wanted) && exercise.families.includes(wanted);
      if (!matches) return false;
    }
    if (filter.setup !== undefined && exercise.setup !== filter.setup) return false;
    return true;
  });
}

// ---- the guide + last performance (card t_9692af91, plan §7.2) ----

interface ExerciseGuideRow extends ExerciseRow {
  instructions_md: string | null;
  cues_md: string | null;
  demo_url: string | null;
  demo_source: string | null;
  demo_media: string | null;
  source: string | null;
  source_url: string | null;
}

const GUIDE_COLUMNS = `id, name, setup, muscle_groups, equipment, instructions_md, cues_md,
  demo_url, demo_source, demo_media, source, source_url`;

function oneOf<T extends string>(
  value: string | null,
  allowed: readonly T[],
  field: string,
  name: string,
): T | null {
  if (value === null) return null;
  if (!(allowed as readonly string[]).includes(value)) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `exercise "${name}" carries unknown ${field} "${value}"`,
    });
  }
  return value as T;
}

function guideOf(row: ExerciseGuideRow): ExerciseGuideView {
  const instructionsMd = row.instructions_md;
  const cuesMd = row.cues_md;
  const demoUrl = row.demo_url;
  const gaps: GuideGap[] = [];
  // honest gaps, never a placeholder sentence
  if (instructionsMd === null) gaps.push('instructions');
  if (cuesMd === null) gaps.push('cues');
  if (demoUrl === null) gaps.push('demo');
  return {
    instructionsMd,
    cuesMd,
    demoUrl,
    demoSource: oneOf(row.demo_source, DEMO_SOURCES, 'demo_source', row.name),
    demoMedia: oneOf(row.demo_media, DEMO_MEDIA, 'demo_media', row.name),
    source: row.source,
    sourceUrl: row.source_url,
    gaps,
  };
}

/**
 * The most recent logged performance of a movement — read from the session tree,
 * not the JSON archive (rebuild §5; card t_3b88d2d8). The archive stopped taking
 * writes in W10, so a movement logged today would otherwise read "never logged".
 *
 * The newest non-abandoned session holding at least one `logged` set of this
 * movement wins; its logged sets come back verbatim, pending and skipped rows
 * included as nothing. Null when the movement has never been logged — never an
 * empty performance, never a zero. `logId` is the migrated archive row when the
 * session came from one and null for a live session; `sessionRef` is the address
 * that always exists.
 */
function lastPerformance(
  db: Db,
  exercise: { id: number; name: string },
): ExerciseLastSessionView | null {
  const row = db.$client
    .prepare(
      `SELECT s.id AS session_id, s.ref AS ref, s.date AS date, s.title AS title,
              s.legacy_log_id AS legacy_log_id, s.ended_at AS ended_at,
              s.created_at AS created_at,
              se.id AS exercise_id, se.name AS exercise_name, se.position AS exercise_position
         FROM workout_session_exercises se
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE s.status <> 'abandoned'
          AND (se.exercise_id = ? OR lower(trim(se.name)) = lower(?))
          AND EXISTS (
            SELECT 1 FROM workout_sets ws
             WHERE ws.session_exercise_id = se.id AND ws.state = 'logged'
          )
        ORDER BY s.date DESC, COALESCE(s.ended_at, s.created_at) DESC, s.id DESC,
                 se.position ASC
        LIMIT 1`,
    )
    .get(exercise.id, exercise.name.trim()) as
    | {
        session_id: number;
        ref: string;
        date: string;
        title: string;
        legacy_log_id: number | null;
        ended_at: number | null;
        created_at: number;
        exercise_id: number;
        exercise_name: string;
        exercise_position: number;
      }
    | undefined;
  if (row === undefined) return null;

  const sets = db.$client
    .prepare(
      `SELECT ws.position AS position, ws.reps AS reps, ws.kg AS kg, ws.rpe AS rpe,
              (SELECT COUNT(*) FROM workout_set_bands b WHERE b.set_id = ws.id) AS band_rows,
              ws.legacy_band_setup AS legacy_band_setup
         FROM workout_sets ws
        WHERE ws.session_exercise_id = ? AND ws.state = 'logged'
        ORDER BY ws.position`,
    )
    .all(row.exercise_id) as Array<{
    position: number;
    reps: number;
    kg: number | null;
    rpe: number | null;
    band_rows: number;
    legacy_band_setup: string | null;
  }>;

  return {
    logId: row.legacy_log_id,
    sessionRef: row.ref,
    date: row.date,
    sessionTitle: row.title,
    exerciseName: row.exercise_name,
    exerciseIndex: row.exercise_position,
    loggedAt: row.ended_at ?? row.created_at,
    sets: sets.map((set) => ({
      setIndex: set.position,
      reps: set.reps,
      // a band set has no mass; the legacy shape reports 0 there and `banded` says why
      kg: set.kg ?? 0,
      rpe: set.rpe,
      banded: set.band_rows > 0 || set.legacy_band_setup !== null,
    })),
  };
}

/** One library row with its authored guide and its last logged performance. */
export function getExerciseDetail(db: Db, input: GetExerciseInput): ExerciseDetailView {
  const row =
    input.exerciseId !== undefined
      ? (db.$client
          .prepare(`SELECT ${GUIDE_COLUMNS} FROM exercises WHERE id = ?`)
          .get(input.exerciseId) as ExerciseGuideRow | undefined)
      : (db.$client
          .prepare(`SELECT ${GUIDE_COLUMNS} FROM exercises WHERE name = ? COLLATE NOCASE`)
          .get(input.name ?? '') as ExerciseGuideRow | undefined);
  if (row === undefined) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message:
        input.exerciseId !== undefined
          ? `no exercise ${input.exerciseId} in the library — list_exercises has every row`
          : `no exercise named "${input.name ?? ''}" in the library — list_exercises has every row`,
    });
  }
  const view = rowToView(row);
  return {
    ...view,
    guide: guideOf(row),
    lastPerformance: lastPerformance(db, { id: row.id, name: row.name }),
  };
}

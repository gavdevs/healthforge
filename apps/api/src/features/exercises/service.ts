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
  LoggedExercise,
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

interface LogRow {
  id: number;
  date: string;
  session_title: string;
  exercises: unknown;
  created_at: number;
}

function parseLogged(value: unknown, logId: number): LoggedExercise[] {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: `workout log ${logId} has unreadable exercises`,
      });
    }
  }
  if (!Array.isArray(parsed)) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `workout log ${logId} has malformed exercises`,
    });
  }
  return parsed as LoggedExercise[];
}

/**
 * The most recent logged performance of a movement: the newest session whose
 * exercise list names it, with that session's stored sets verbatim. Null when
 * the movement has never been logged — never an empty performance, never a
 * zero.
 */
function lastPerformance(
  db: Db,
  exercise: { id: number; name: string },
): ExerciseLastSessionView | null {
  const rows = db.$client
    .prepare(
      `SELECT id, date, session_title, exercises, created_at
         FROM workout_logs ORDER BY date DESC, created_at DESC, id DESC`,
    )
    .all() as LogRow[];
  const wanted = exercise.name.trim().toLowerCase();
  for (const row of rows) {
    const entries = parseLogged(row.exercises, row.id);
    const entry = entries.find(
      (candidate) =>
        (candidate.exerciseId != null && candidate.exerciseId === exercise.id) ||
        candidate.name.trim().toLowerCase() === wanted,
    );
    if (entry === undefined) continue;
    return {
      logId: row.id,
      date: row.date,
      sessionTitle: row.session_title,
      exerciseName: entry.name,
      exerciseIndex: entry.exerciseIndex ?? null,
      loggedAt: row.created_at,
      sets: entry.sets.map((set) => ({
        setIndex: set.setIndex ?? null,
        reps: set.reps,
        kg: set.kg,
        rpe: set.rpe ?? null,
        banded: set.equipment != null,
      })),
    };
  }
  return null;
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

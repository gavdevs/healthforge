// The exercise library read surface (card t_a90b41c1, D4/D6). The table is
// seeded by migration 0012 — 14 legacy rows plus the 51 Harambe movements —
// so this module only reads, validates, and exposes it. Every stored tag must
// be a canonical fine tag; a row that drifts fails loudly instead of being
// silently bucketed.

import type { ExerciseView, ListExercisesInput } from '@healthforge/shared/schemas';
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

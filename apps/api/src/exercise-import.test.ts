// The Harambe import (D4) and the migration drift guard (D5). The pure mapping
// is exercised against the captured 58 cards; the second half migrates an
// in-memory database and proves the shipped SQL reproduces the import output
// and the typed equipment inventory exactly — a migration edited without the
// module fails here.

import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from './db/client';
import { EQUIPMENT_INVENTORY } from './features/equipment/inventory';
import { listEquipment } from './features/equipment/service';
import {
  HARAMBE_CARD_COUNT,
  HARAMBE_MOVEMENT_COUNT,
  HarambeExerciseCardSchema,
  type ImportedMovement,
  importExercises,
  validateExerciseCards,
} from './features/workouts/exercise-import';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const EXERCISES = new URL(
  '../../../docs/research/harambe-catalogue/exercises.json',
  import.meta.url,
);
const CARDS = HarambeExerciseCardSchema.array().parse(JSON.parse(readFileSync(EXERCISES, 'utf8')));

function movement(name: string, movements: readonly ImportedMovement[]): ImportedMovement {
  const row = movements.find((candidate) => candidate.name === name);
  if (row === undefined) throw new Error(`no imported movement named ${name}`);
  return row;
}

describe('Harambe exercise import', () => {
  it('collapses 58 cards onto 51 movements', () => {
    expect(CARDS).toHaveLength(HARAMBE_CARD_COUNT);
    const movements = importExercises(CARDS);
    expect(movements).toHaveLength(HARAMBE_MOVEMENT_COUNT);
    expect(validateExerciseCards(CARDS)).toEqual([]);

    // the six multi-card movements collapse onto one row each
    expect(movements.filter((row) => row.name === 'Shrugs')).toHaveLength(1);
    expect(movements.filter((row) => row.name === 'Tricep Extensions')).toHaveLength(1);
    expect(movement('Shrugs', movements).equipment).toEqual(['bar', 'handles', 'platform']);
    expect(movement('Tricep Extensions', movements).equipment).toEqual([
      'arm-bar',
      'bar',
      'handles',
      'platform',
    ]);
  });

  it('throws on a fabricated vendor muscle tag', () => {
    const broken = CARDS.map((card) =>
      card.id === 'back-squat'
        ? { ...card, muscle_groups_vendor: [...card.muscle_groups_vendor, 'Neck'] }
        : card,
    );
    expect(() => importExercises(broken)).toThrow(
      'card "back-squat": vendor muscle tag "Neck" has no fine mapping',
    );
    // --check-style collection names it too
    expect(validateExerciseCards(broken).join('\n')).toContain('vendor muscle tag "Neck"');
  });

  it('throws when a band movement publishes no setup — never derived', () => {
    const broken = CARDS.map((card) =>
      card.id === 'bench-press' ? { ...card, setup: null } : card,
    );
    expect(() => importExercises(broken)).toThrow(
      'card "bench-press": no setup but equipment is not bodyweight-only',
    );
  });

  it('keeps the per-movement setup verbatim (the vendor teaching rule is not applied)', () => {
    const movements = importExercises(CARDS);
    expect(movement('Bench Press', movements).setup).toBe('doubled');
    expect(movement('Front Squat', movements).setup).toBe('singled');
    expect(movement('Good Morning', movements).setup).toBe('singled');
    expect(movement('Push-ups', movements).setup).toBeNull();
    // push-ups publish no setup and are bodyweight-only, so the gap is honest
    expect(movement('Push-ups', movements).equipment).toEqual(['bodyweight']);
  });

  it('records the derived adductors card without inventing a vendor tag', () => {
    const movements = importExercises(CARDS);
    const adduction = movement('Standing Band Adduction', movements);
    expect(adduction.muscleGroups).toEqual(['adductors']);
    expect(adduction.setup).toBe('singled');
  });
});

describe('migration 0012 drift guard', () => {
  let db: Db;
  let movements: ImportedMovement[];

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    movements = importExercises(CARDS);
  });

  it('seeds exactly the import output for the 51 movements', () => {
    const rows = db.$client
      .prepare(
        'SELECT id, name, setup, muscle_groups, muscle_group_shares, equipment FROM exercises',
      )
      .all() as Array<{
      id: number;
      name: string;
      setup: string | null;
      muscle_groups: string;
      muscle_group_shares: string | null;
      equipment: string;
    }>;
    expect(rows).toHaveLength(65); // 14 starter rows + 51 movements

    for (const imported of movements) {
      const row = rows.find((candidate) => candidate.name === imported.name);
      if (row === undefined) throw new Error(`no seeded exercise named ${imported.name}`);
      expect(row.setup).toBe(imported.setup);
      expect(JSON.parse(row.muscle_groups)).toEqual(imported.muscleGroups);
      expect(JSON.parse(row.equipment)).toEqual(imported.equipment);
      expect(row.muscle_group_shares).toBeNull();
    }

    const coarse = db.$client
      .prepare(
        `SELECT COUNT(*) AS c FROM exercises, json_each(exercises.muscle_groups) WHERE json_each.value = 'shoulders'`,
      )
      .get() as { c: number };
    expect(coarse.c).toBe(0);
  });

  it('seeds exactly the typed equipment inventory (5 bands, 3 platforms)', () => {
    const rows = db.$client.prepare('SELECT * FROM equipment ORDER BY id').all() as Array<{
      label: string;
      kind: string;
      min_force_n: number | null;
      max_force_n: number | null;
      rest_length_mm: number | null;
      max_elongation_mm: number | null;
      length_in: number | null;
      width_in: number | null;
      thickness_in: number | null;
      rated_lbf_min: number | null;
      rated_lbf_max: number | null;
      working_load_lbf: number | null;
      routing: string | null;
      handling: string | null;
      notes: string | null;
    }>;
    expect(rows).toHaveLength(EQUIPMENT_INVENTORY.length);
    expect(rows.filter((row) => row.kind === 'band')).toHaveLength(5);
    expect(rows.filter((row) => row.kind === 'platform')).toHaveLength(3);

    for (const expected of EQUIPMENT_INVENTORY) {
      const row = rows.find((candidate) => candidate.label === expected.label);
      if (row === undefined) throw new Error(`no seeded equipment named ${expected.label}`);
      expect({
        kind: row.kind,
        lengthIn: row.length_in,
        widthIn: row.width_in,
        thicknessIn: row.thickness_in,
        ratedLbfMin: row.rated_lbf_min,
        ratedLbfMax: row.rated_lbf_max,
        workingLoadLbf: row.working_load_lbf,
        routing: row.routing,
        handling: row.handling,
        notes: row.notes,
      }).toEqual({
        kind: expected.kind,
        lengthIn: expected.lengthIn,
        widthIn: expected.widthIn,
        thicknessIn: expected.thicknessIn,
        ratedLbfMin: expected.ratedLbfMin,
        ratedLbfMax: expected.ratedLbfMax,
        workingLoadLbf: expected.workingLoadLbf,
        routing: expected.routing,
        handling: expected.handling,
        notes: expected.notes,
      });
      // no seeded band carries a force spec or a rest/elongation point
      expect(row.min_force_n).toBeNull();
      expect(row.max_force_n).toBeNull();
      expect(row.rest_length_mm).toBeNull();
      expect(row.max_elongation_mm).toBeNull();
    }

    // the picker's order is the band ladder: a spec-less band sorts by its
    // published rating, so the owner sees Orange → Heavy Green, not A–Z
    const listed = listEquipment(db);
    expect(listed.filter((item) => item.kind === 'band').map((item) => item.label)).toEqual([
      'Orange 38 in band',
      'Yellow 38 in band',
      'White 38 in band',
      'Light Green 38 in band',
      'Heavy Green 38 in band',
    ]);
    expect(listed.filter((item) => item.kind === 'platform').map((item) => item.label)).toEqual([
      'CyberPlate',
      'Plate (original, pre-CyberPlate)',
      'T Plate',
    ]);
  });
});

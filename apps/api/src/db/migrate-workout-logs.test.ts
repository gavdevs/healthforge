// The additive backfill of §8.5, proved on a synthetic fixture that mirrors the
// real shapes: the old guided-log rows (no `exerciseIndex`/`setIndex`), the
// newer ones (both present), a weight set beside band sets, a doubled band, a
// two-band stack, a stack with no ROM, a stack pointing at a band the library
// lost, and a hand-typed band with no calibrated model.
//
// The owner's own rows are never used here — the live-database proof runs the
// same module against a copy of his database, and only its counts are reported.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BAND_FORCE_MODEL,
  type BandForceBand,
  bandForceAt,
  NEWTONS_PER_LBF,
  setWork,
  strokeLambdas,
} from '@healthforge/shared/utils';
import { describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from './client';
import {
  hoistSetup,
  legacySetDigest,
  migratedSetDigest,
  migrateWorkoutLogs,
} from './migrate-workout-logs';

const MIGRATIONS = new URL('./migrations', import.meta.url).pathname;

/** mm → in, and in·lbf → J: the two conversions the stored snapshot crosses. */
const MM_PER_IN = 25.4;
const JOULES_PER_IN_LBF = 0.0254 * NEWTONS_PER_LBF;

function freshDb(): Db {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  return db;
}

function equipmentId(db: Db, label: string): number {
  const row = db.$client.prepare('SELECT id FROM equipment WHERE label = ?').get(label) as
    | { id: number }
    | undefined;
  if (row === undefined) throw new Error(`no equipment row labelled ${label}`);
  return row.id;
}

/** The calibrated curve for a published band, as migration 0016 leaves it. */
function modelledBand(db: Db, label: string): BandForceBand {
  const row = db.$client
    .prepare('SELECT stiffness_lbf, lambda_hi, lambda_lo, length_in FROM equipment WHERE label = ?')
    .get(label) as {
    stiffness_lbf: number;
    lambda_hi: number;
    lambda_lo: number;
    length_in: number;
  };
  return {
    stiffnessLbf: row.stiffness_lbf,
    lambdaHi: row.lambda_hi,
    lambdaLo: row.lambda_lo,
    restLengthIn: row.length_in,
  };
}

function insertPlan(db: Db, name: string): number {
  const info = db.$client
    .prepare(
      `INSERT INTO workout_plans (profile_id, name, status, start_date, weeks, rationale, pushed_by, created_at, updated_at)
       VALUES (1, ?, 'active', '2026-12-01', '[]', 'fixture', 'coach', 1, 1)`,
    )
    .run(name);
  return Number(info.lastInsertRowid);
}

function insertLog(
  db: Db,
  row: {
    date: string;
    planId?: number | null;
    weekIndex?: number | null;
    sessionIndex?: number | null;
    title: string;
    exercises: unknown;
    durationMin?: number | null;
    notes?: string | null;
    createdAt?: number;
  },
): number {
  const info = db.$client
    .prepare(
      `INSERT INTO workout_logs
         (date, plan_id, week_index, session_index, session_title, exercises, duration_min, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.date,
      row.planId ?? null,
      row.weekIndex ?? null,
      row.sessionIndex ?? null,
      row.title,
      typeof row.exercises === 'string' ? row.exercises : JSON.stringify(row.exercises),
      row.durationMin ?? null,
      row.notes ?? null,
      row.createdAt ?? 1_700_000_000_000,
      row.createdAt ?? 1_700_000_000_000,
    );
  return Number(info.lastInsertRowid);
}

/** Every table, every row, as stored — the proof that the archive was not written. */
function rawDump(db: Db, table: string): unknown[] {
  return db.$client.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
}

interface Seeded {
  db: Db;
  white: number;
  yellow: number;
  homeMade: number;
  logA: number;
  logB: number;
}

/**
 * Two logs, one in each shipped JSON shape:
 *
 *  A — the old guided log: no `exerciseIndex`/`setIndex`, positional order only.
 *      'Z Press' × two White singles at 300 mm ROM, then a weight set at 60 kg.
 *  B — the newer guided log: `exerciseIndex`/`setIndex` present, a doubled band,
 *      a two-band stack with routing/spacers/cadence, a stack with no ROM, a
 *      stack pointing at an equipment id with no row, and a band with no model.
 */
function seed(): Seeded {
  const db = freshDb();
  const white = equipmentId(db, 'White 38 in band');
  const yellow = equipmentId(db, 'Yellow 38 in band');
  // The owner can type in a band by hand; 0016 leaves such a row without a
  // curve on purpose, so the model has nothing to run on — 'model_missing'.
  const homeMade = Number(
    db.$client
      .prepare(
        `INSERT INTO equipment (profile_id, label, kind, created_at, updated_at)
         VALUES (1, 'Home-made band', 'band', 1, 1)`,
      )
      .run().lastInsertRowid,
  );
  const planId = insertPlan(db, 'Block B');

  const logA = insertLog(db, {
    date: '2026-12-02',
    planId,
    weekIndex: 0,
    sessionIndex: 0,
    title: 'Upper A',
    durationMin: 15,
    notes: 'fixture note',
    createdAt: 1_766_000_000_000,
    exercises: [
      {
        name: 'Z Press',
        exerciseId: 1,
        sets: [
          {
            reps: 8,
            kg: 0,
            rpe: 6,
            equipment: {
              stack: [{ equipmentId: white, doubled: false, attachment: 'bar' }],
              romMm: 300,
            },
          },
          {
            reps: 7,
            kg: 0,
            rpe: 7,
            equipment: {
              stack: [{ equipmentId: white, doubled: false, attachment: 'bar' }],
              romMm: 300,
            },
          },
        ],
      },
      {
        name: 'Floor Press',
        exerciseId: null,
        sets: [{ reps: 5, kg: 60, rpe: 8 }],
      },
    ],
  });

  const logB = insertLog(db, {
    date: '2026-12-06',
    planId,
    weekIndex: 0,
    sessionIndex: 1,
    title: 'Upper A + finisher',
    exercises: [
      {
        exerciseIndex: 0,
        name: 'Band Row',
        exerciseId: 2,
        sets: [
          {
            setIndex: 0,
            reps: 12,
            kg: 0,
            rpe: 6,
            rir: 2,
            cadence: { downS: 2, pauseS: 0, upS: 1 },
            equipment: { stack: [{ equipmentId: white, doubled: true }], romMm: 300 },
          },
          {
            setIndex: 1,
            reps: 10,
            kg: 0,
            rpe: 7,
            equipment: {
              stack: [
                {
                  equipmentId: yellow,
                  doubled: false,
                  orientation: 'longways',
                  attachment: 'bar',
                  spacers: 2,
                },
                { equipmentId: white, doubled: true },
              ],
              romMm: 300,
            },
          },
        ],
      },
      {
        exerciseIndex: 1,
        name: 'Band Pull-apart',
        exerciseId: 3,
        sets: [
          {
            setIndex: 0,
            reps: 15,
            kg: 0,
            rpe: 5,
            // setup recorded, no sweep: the basis is missing, not zero
            equipment: { stack: [{ equipmentId: white, doubled: false }], romMm: null },
          },
        ],
      },
      {
        exerciseIndex: 2,
        name: 'Vanished Band Press',
        exerciseId: null,
        sets: [
          {
            setIndex: 0,
            reps: 9,
            kg: 0,
            rpe: 6,
            equipment: { stack: [{ equipmentId: 9_999, doubled: false }], romMm: 300 },
          },
        ],
      },
      {
        exerciseIndex: 3,
        name: 'Home Band Curl',
        exerciseId: null,
        sets: [
          {
            setIndex: 0,
            reps: 20,
            kg: 0,
            rpe: 9,
            equipment: { stack: [{ equipmentId: homeMade, doubled: false }], romMm: 300 },
          },
        ],
      },
    ],
  });

  return { db, white, yellow, homeMade, logA, logB };
}

describe('migrateWorkoutLogs (§8.5)', () => {
  it('copies every log, exercise, set and band entry once, in order', () => {
    const { db, logA, logB } = seed();
    const result = migrateWorkoutLogs(db, 1_780_000_000_000);

    expect(result.logs).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.inserted).toEqual({
      sessions: 2,
      exercises: 6, // 2 in log A + 4 in log B (one per JSON exercise)
      sets: 8, // 3 in log A + 5 in log B
      bands: 7, // 2 singles + doubled + two-band stack + 1 + 1; the ghost id is dropped
      attachments: 2, // the two Z Press singles, whose only band named a bar
    });
    expect(result.varianceSets).toBe(1); // log B's two-band stack disagrees with itself
    expect(result.droppedBandEntries).toBe(1);
    expect(result.forceBasis).toEqual({
      complete: 4,
      rom_missing: 1,
      spec_missing: 1,
      model_missing: 1,
    });

    const sessions = db.$client
      .prepare('SELECT id, ref, legacy_log_id, status, version FROM workout_sessions ORDER BY id')
      .all() as Array<{
      id: number;
      ref: string;
      legacy_log_id: number;
      status: string;
      version: number;
    }>;
    expect(sessions).toEqual([
      {
        id: sessions[0]?.id,
        ref: `legacy:${logA}`,
        legacy_log_id: logA,
        status: 'complete',
        version: 0,
      },
      {
        id: sessions[1]?.id,
        ref: `legacy:${logB}`,
        legacy_log_id: logB,
        status: 'complete',
        version: 0,
      },
    ]);

    // slots keep the JSON's own positions, gaps and all
    const slots = db.$client
      .prepare(
        `SELECT s.legacy_log_id AS log, e.position AS position, e.name AS name, e.exercise_id AS exercise_id
           FROM workout_session_exercises e JOIN workout_sessions s ON s.id = e.session_id
          ORDER BY s.legacy_log_id, e.position`,
      )
      .all();
    expect(slots).toEqual([
      { log: logA, position: 0, name: 'Z Press', exercise_id: 1 },
      { log: logA, position: 1, name: 'Floor Press', exercise_id: null },
      { log: logB, position: 0, name: 'Band Row', exercise_id: 2 },
      { log: logB, position: 1, name: 'Band Pull-apart', exercise_id: 3 },
      { log: logB, position: 2, name: 'Vanished Band Press', exercise_id: null },
      { log: logB, position: 3, name: 'Home Band Curl', exercise_id: null },
    ]);

    // every migrated set is a recorded one
    const states = db.$client.prepare('SELECT DISTINCT state FROM workout_sets').all() as Array<{
      state: string;
    }>;
    expect(states).toEqual([{ state: 'logged' }]);

    // session-level columns are copied verbatim, not derived
    const session = db.$client
      .prepare(
        `SELECT date, title, duration_min, notes, created_at, updated_at, plan_id, week_index, session_index
           FROM workout_sessions WHERE legacy_log_id = ?`,
      )
      .get(logA) as Record<string, unknown>;
    expect(session).toEqual({
      date: '2026-12-02',
      title: 'Upper A',
      duration_min: 15,
      notes: 'fixture note',
      created_at: 1_766_000_000_000,
      updated_at: 1_766_000_000_000,
      plan_id: session.plan_id,
      week_index: 0,
      session_index: 0,
    });
    expect(session.plan_id).toBeTypeOf('number');
  });

  it('keeps one kind of load per set: a band set has no mass, a mass set has no bands', () => {
    const { db, white } = seed();
    migrateWorkoutLogs(db);

    const massSet = db.$client
      .prepare(
        `SELECT t.id, t.kg, t.reps, t.rir, t.force_basis, t.force_method,
                (SELECT COUNT(*) FROM workout_set_bands b WHERE b.set_id = t.id) AS bands
           FROM workout_sets t
           JOIN workout_session_exercises e ON e.id = t.session_exercise_id
          WHERE e.name = 'Floor Press'`,
      )
      .get() as { id: number; kg: number; reps: number; bands: number; force_basis: null };
    expect(massSet).toMatchObject({ kg: 60, reps: 5, bands: 0, force_basis: null });

    const bandSets = db.$client
      .prepare(
        `SELECT t.id, e.name AS name, t.kg, t.rom_mm,
                (SELECT COUNT(*) FROM workout_set_bands b WHERE b.set_id = t.id) AS bands
           FROM workout_sets t
           JOIN workout_session_exercises e ON e.id = t.session_exercise_id
          WHERE e.name != 'Floor Press'`,
      )
      .all() as Array<{
      id: number;
      name: string;
      kg: number | null;
      rom_mm: number | null;
      bands: number;
    }>;
    expect(bandSets).toHaveLength(7);
    // `kg: 0` in the old JSON meant "no mass recorded" on a band set
    expect(bandSets.every((set) => set.kg === null)).toBe(true);
    // every stack entry with a live equipment row became a band row; the one
    // pointing at a row the library no longer holds is reported, not invented
    expect(bandSets.filter((set) => set.bands === 0).map((set) => set.name)).toEqual([
      'Vanished Band Press',
    ]);

    // the stack keeps its order and its band identity; the setup is the set's now
    const stackRows = db.$client
      .prepare(
        `SELECT b.position, b.equipment_id
           FROM workout_set_bands b
           JOIN workout_sets t ON t.id = b.set_id
           JOIN workout_session_exercises e ON e.id = t.session_exercise_id
          WHERE e.name = 'Band Row' AND t.position = 1
          ORDER BY b.position`,
      )
      .all();
    expect(stackRows).toEqual([
      { position: 0, equipment_id: expect.any(Number) },
      { position: 1, equipment_id: white },
    ]);

    // …and because those two bands disagree, the set says so and keeps their setup
    // verbatim instead of picking one band's answer (§13)
    const contested = db.$client
      .prepare(
        `SELECT t.doubled, t.orientation, t.spacers, t.setup_variance, t.legacy_band_setup,
                (SELECT COUNT(*) FROM workout_set_attachments a WHERE a.set_id = t.id) AS attachments
           FROM workout_sets t
           JOIN workout_session_exercises e ON e.id = t.session_exercise_id
          WHERE e.name = 'Band Row' AND t.position = 1`,
      )
      .get() as Record<string, unknown>;
    expect(contested).toMatchObject({
      doubled: 0, // the NOT NULL default: a disagreement hoists no bit
      orientation: null,
      spacers: null,
      setup_variance: 1,
      attachments: 0, // the list would have to invent a choice; the JSON has the truth
    });
    const yellow = (
      db.$client.prepare("SELECT id FROM equipment WHERE label = 'Yellow 38 in band'").get() as {
        id: number;
      }
    ).id;
    expect(contested.legacy_band_setup).toBe(
      JSON.stringify([
        { equipmentId: yellow, doubled: 0, orientation: 'longways', attachment: 'bar', spacers: 2 },
        { equipmentId: white, doubled: 1, orientation: null, attachment: null, spacers: null },
      ]),
    );
  });

  it('hoists the setup to the set when every band agrees (§13)', () => {
    const { db } = seed();
    migrateWorkoutLogs(db);

    const setupOf = (exerciseName: string, position: number) =>
      db.$client
        .prepare(
          `SELECT t.doubled, t.orientation, t.spacers, t.platform_id, t.rope_loops,
                  t.setup_variance, t.legacy_band_setup
             FROM workout_sets t
             JOIN workout_session_exercises e ON e.id = t.session_exercise_id
            WHERE e.name = ? AND t.position = ?`,
        )
        .get(exerciseName, position) as Record<string, unknown>;

    // a single band trivially agrees with itself: its attachment becomes the set's
    expect(setupOf('Z Press', 0)).toEqual({
      doubled: 0,
      orientation: null,
      spacers: null,
      platform_id: null, // the legacy JSON recorded neither
      rope_loops: null,
      setup_variance: 0,
      legacy_band_setup: null,
    });
    expect(
      db.$client
        .prepare(
          `SELECT a.position, a.attachment, a.equipment_id, a.label
             FROM workout_set_attachments a
             JOIN workout_sets t ON t.id = a.set_id
             JOIN workout_session_exercises e ON e.id = t.session_exercise_id
            WHERE e.name = 'Z Press' AND t.position = 0`,
        )
        .all(),
    ).toEqual([{ position: 0, attachment: 'bar', equipment_id: null, label: null }]);

    // a doubled band hoists its doubling bit — the copy count belongs to the stack
    expect(setupOf('Band Row', 0)).toMatchObject({ doubled: 1, setup_variance: 0 });
    // a mass set has no stack, so there is nothing to hoist and no flag to set
    expect(setupOf('Floor Press', 0)).toMatchObject({
      doubled: 0,
      orientation: null,
      spacers: null,
      setup_variance: 0,
      legacy_band_setup: null,
    });

    // a stack of two different bands whose entries agree reads as one setup
    expect(
      hoistSetup([
        {
          equipmentId: 1,
          doubled: true,
          orientation: 'shortways',
          attachment: 'handle',
          spacers: 1,
        },
        {
          equipmentId: 2,
          doubled: true,
          orientation: 'shortways',
          attachment: 'handle',
          spacers: 1,
        },
      ]),
    ).toEqual({
      doubled: 1,
      orientation: 'shortways',
      spacers: 1,
      attachment: 'handle',
      setupVariance: 0,
      legacyBandSetup: null,
    });

    // one recorded value beside one blank is a disagreement, not an inference:
    // nothing on the set may claim the blank band was routed the same way
    expect(
      hoistSetup([
        { equipmentId: 1, doubled: false, orientation: 'longways', attachment: 'bar', spacers: 2 },
        { equipmentId: 2, doubled: false, orientation: null, attachment: 'bar', spacers: 2 },
      ]),
    ).toMatchObject({ orientation: null, setupVariance: 1 });

    // an empty stack (every entry dropped) hoists nothing at all
    expect(hoistSetup([])).toEqual({
      doubled: 0,
      orientation: null,
      spacers: null,
      attachment: null,
      setupVariance: 0,
      legacyBandSetup: null,
    });
  });

  it('recomputes the force interval from the current model, and names a missing basis', () => {
    const { db } = seed();
    const now = 1_780_000_000_000;
    migrateWorkoutLogs(db, now);

    const romIn = 300 / MM_PER_IN;
    const white = modelledBand(db, 'White 38 in band');
    const { bottom, top } = strokeLambdas(white, romIn);
    const doubledWorkJ = setWork([{ band: white, doubled: true }], romIn, 1) * JOULES_PER_IN_LBF;

    const doubled = db.$client
      .prepare(
        `SELECT t.reps, t.rom_mm, t.force_lo_n, t.force_hi_n, t.work_j, t.lambda_lo, t.lambda_hi,
                t.force_method, t.force_basis, t.computed_at
           FROM workout_sets t
           JOIN workout_session_exercises e ON e.id = t.session_exercise_id
          WHERE e.name = 'Band Row' AND t.position = 0`,
      )
      .get() as Record<string, number | string | null>;

    expect(doubled.rom_mm).toBe(300);
    expect(doubled.force_basis).toBe('complete');
    expect(doubled.force_method).toBe(BAND_FORCE_MODEL);
    expect(doubled.computed_at).toBe(now);
    // a doubled band pulls as two copies of the same curve, in canonical units
    expect(doubled.lambda_hi).toBeCloseTo(top, 12);
    expect(doubled.lambda_lo).toBeCloseTo(bottom, 12);
    expect(doubled.force_lo_n as number).toBeCloseTo(
      bandForceAt(white, bottom) * 2 * NEWTONS_PER_LBF,
      9,
    );
    expect(doubled.force_hi_n as number).toBeCloseTo(
      bandForceAt(white, top) * 2 * NEWTONS_PER_LBF,
      9,
    );
    // work is reps × one rep's integral — 12 reps were recorded
    expect(doubled.work_j as number).toBeCloseTo(doubledWorkJ * 12, 9);
    // the interval is an interval, and it stiffens upward
    expect(doubled.force_hi_n as number).toBeGreaterThan(doubled.force_lo_n as number);

    const byName = (sql: string): Record<string, number | string | null> =>
      db.$client.prepare(sql).get() as Record<string, number | string | null>;

    // setup recorded, no ROM → null force and the reason, never a zero
    const noRom = byName(
      `SELECT t.force_lo_n, t.force_hi_n, t.work_j, t.force_method, t.force_basis, t.computed_at
         FROM workout_sets t JOIN workout_session_exercises e ON e.id = t.session_exercise_id
        WHERE e.name = 'Band Pull-apart'`,
    );
    expect(noRom).toEqual({
      force_lo_n: null,
      force_hi_n: null,
      work_j: null,
      force_method: null,
      force_basis: 'rom_missing',
      computed_at: null,
    });

    // a stack entry the equipment table no longer holds
    const vanished = byName(
      `SELECT force_basis FROM workout_sets t JOIN workout_session_exercises e ON e.id = t.session_exercise_id
        WHERE e.name = 'Vanished Band Press'`,
    );
    expect(vanished.force_basis).toBe('spec_missing');

    // a band with no calibrated curve (hand-typed, no published rating)
    const noModel = byName(
      `SELECT force_basis FROM workout_sets t JOIN workout_session_exercises e ON e.id = t.session_exercise_id
        WHERE e.name = 'Home Band Curl'`,
    );
    expect(noModel.force_basis).toBe('model_missing');
  });

  it('preserves the recorded tempo phases as stored, nulls included', () => {
    const { db } = seed();
    migrateWorkoutLogs(db);

    const cadence = db.$client
      .prepare(
        `SELECT t.cadence_down_s, t.cadence_pause_s, t.cadence_up_s, t.rir, t.rpe
           FROM workout_sets t JOIN workout_session_exercises e ON e.id = t.session_exercise_id
          WHERE e.name = 'Band Row' AND t.position = 0`,
      )
      .get();
    expect(cadence).toEqual({
      cadence_down_s: 2,
      cadence_pause_s: 0,
      cadence_up_s: 1,
      rir: 2,
      rpe: 6,
    });

    const absent = db.$client
      .prepare(
        `SELECT t.cadence_down_s, t.cadence_pause_s, t.cadence_up_s, t.rir
           FROM workout_sets t JOIN workout_session_exercises e ON e.id = t.session_exercise_id
          WHERE e.name = 'Z Press' AND t.position = 0`,
      )
      .get();
    expect(absent).toEqual({
      cadence_down_s: null,
      cadence_pause_s: null,
      cadence_up_s: null,
      rir: null,
    });
  });

  it('is idempotent: a second run inserts nothing and leaves every row as it was', () => {
    const { db } = seed();
    const first = migrateWorkoutLogs(db, 1_780_000_000_000);
    expect(first.inserted.sessions).toBe(2);

    const tables = [
      'workout_sessions',
      'workout_session_exercises',
      'workout_sets',
      'workout_set_bands',
      'workout_set_attachments',
    ] as const;
    const before = tables.map((table) => rawDump(db, table));

    const second = migrateWorkoutLogs(db, 1_780_000_000_600);
    expect(second.inserted).toEqual({
      sessions: 0,
      exercises: 0,
      sets: 0,
      bands: 0,
      attachments: 0,
    });
    expect(second.varianceSets).toBe(0);
    expect(second.skipped).toBe(2);
    expect(second.forceBasis).toEqual({
      complete: 0,
      rom_missing: 0,
      spec_missing: 0,
      model_missing: 0,
    });
    expect(tables.map((table) => rawDump(db, table))).toEqual(before);
  });

  it('never writes workout_logs — the archive is byte-identical after the run', () => {
    const { db } = seed();
    const logsBefore = rawDump(db, 'workout_logs');
    const columnsBefore = (
      db.$client.prepare("SELECT name FROM pragma_table_info('workout_logs')").all() as Array<{
        name: string;
      }>
    ).map((row) => row.name);

    migrateWorkoutLogs(db);
    migrateWorkoutLogs(db);

    expect(rawDump(db, 'workout_logs')).toEqual(logsBefore);
    expect(
      (
        db.$client.prepare("SELECT name FROM pragma_table_info('workout_logs')").all() as Array<{
          name: string;
        }>
      ).map((row) => row.name),
    ).toEqual(columnsBefore);
  });

  it('produces a per-set digest identical to the old JSON (proof 4)', () => {
    const { db } = seed();
    const before = legacySetDigest(db);
    expect(before).toHaveLength(8);

    const result = migrateWorkoutLogs(db);
    const migrated = migratedSetDigest(db);
    expect(migrated).toHaveLength(8);

    // The one shape the tables cannot represent: a stack entry pointing at an
    // equipment id that has no row. `workout_set_bands` references a real row,
    // so the entry is reported (`droppedBandEntries`) and the set's band tuple
    // reads empty — everything else about the set still matches exactly.
    const ghost = (lines: string[]): string[] =>
      lines.filter((line) => line.includes('Vanished Band Press'));
    expect(ghost(before)).toHaveLength(1);
    expect(ghost(before)[0]?.endsWith('|9999:0')).toBe(true);
    expect(ghost(migrated)[0]?.endsWith('|')).toBe(true);
    expect(result.droppedBandEntries).toBe(1);

    // every other set is identical, field for field
    const withoutGhost = (lines: string[]): string[] =>
      lines.filter((line) => !line.includes('Vanished Band Press'));
    expect(withoutGhost(migrated)).toEqual(withoutGhost(before));

    // the digest is exact, not approximate: one changed rir shows up
    db.$client.prepare('UPDATE workout_sets SET rir = 9 WHERE rir IS NULL AND position = 0').run();
    expect(migratedSetDigest(db)).not.toEqual(migrated);
  });

  it('refuses a malformed legacy row loudly instead of guessing, and writes nothing for it', () => {
    const db = freshDb();
    insertLog(db, { date: '2026-12-08', title: 'Broken', exercises: '{"not":"an array"}' });
    expect(() => migrateWorkoutLogs(db)).toThrow(/exercises is not an array/);
    expect(db.$client.prepare('SELECT COUNT(*) AS c FROM workout_sessions').get()).toEqual({
      c: 0,
    });
  });

  it('skips a log whose session already exists under its legacy ref', () => {
    const { db, logA } = seed();
    // a session written by hand with the legacy ref (a re-run after a partial
    // manual restore) must not produce a second copy
    db.$client
      .prepare(
        `INSERT INTO workout_sessions (ref, date, title, status, created_at, updated_at)
         VALUES (?, '2026-12-02', 'Upper A', 'complete', 1, 1)`,
      )
      .run(`legacy:${logA}`);
    const result = migrateWorkoutLogs(db);
    expect(result.skipped).toBe(1);
    expect(result.inserted.sessions).toBe(1);
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS c FROM workout_sessions').get() as { c: number }).c,
    ).toBe(2);
  });

  it('runs against a file database the same way it runs in memory', () => {
    // The live proof runs on a copy of the owner's file, not on `:memory:` —
    // this is the same shape of call, on the shipped migrations folder.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-backfill-'));
    try {
      const db = createDb(join(tmp, 'copy.db'));
      migrateDb(db, MIGRATIONS);
      const planId = insertPlan(db, 'Block C');
      insertLog(db, {
        date: '2026-12-09',
        planId,
        weekIndex: 0,
        sessionIndex: 0,
        title: 'One set',
        exercises: [
          {
            name: 'Z Press',
            sets: [{ reps: 3, kg: 0, equipment: { stack: [], romMm: null } }],
          },
        ],
      });
      const result = migrateWorkoutLogs(db);
      expect(result.inserted).toEqual({
        sessions: 1,
        exercises: 1,
        sets: 1,
        bands: 0,
        attachments: 0,
      });
      // an empty stack is not a band set: no force basis to name, no setup to hoist
      expect(db.$client.prepare('SELECT force_basis, kg FROM workout_sets').get()).toEqual({
        force_basis: null,
        kg: 0,
      });
      db.$client.close();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

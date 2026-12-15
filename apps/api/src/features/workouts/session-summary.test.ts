// The weekly summary's workouts block, on the session tables (W10 follow-up
// card t_3b88d2d8).
//
// The card exists because `workout_logs` stopped taking writes in W10 while the
// summary still counted it, so a session logged by the Coach or the web logger
// read "0 of N done" — the class of lie the rebuild forbids. The fences here are
// the ones that would have caught it:
//
//   • a session written to the session tree counts as done, with no archive row;
//   • a slot logged only in the migrated archive still counts (read-only, not dead);
//   • a paused session is not done, an abandoned one is neither done nor work;
//   • a paused session's logged sets are still work, because those reps happened;
//   • band work (J) and tonnage (kg) never mix, and each is null when nothing
//     carried it — a week with no load answers "no number", not 0;
//   • a bodyweight week has sets and no tonnage;
//   • a one-set session that owns no plan slot still lands in the week's work.

import type { WorkoutsSummaryBlock } from '@healthforge/shared/schemas';
import { addDays } from '@healthforge/shared/utils';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from '../../db/client';
import {
  workoutSessionExercises,
  workoutSessions,
  workoutSetBands,
  workoutSets,
} from '../../db/schema';
import { createEquipment } from '../equipment/service';
import { pushWorkoutPlan, workoutsSummaryBlock } from './service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

// 2026-12-14 is a Monday; the anchor is the Wednesday two days in, so the plan
// week holds dayOffsets 0 and 2 at-or-before it and nothing else is due.
const MONDAY = '2026-12-14';
const ANCHOR = '2026-12-16';

// the seeded library rows this fixture uses (migration 0004)
const SQUAT = 2;
const BENCH = 1;

function freshDb(): Db {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  return db;
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`fixture: ${what} insert returned no row`);
  return value;
}

let refSequence = 0;

interface SessionFixture {
  date?: string;
  title?: string;
  status?: string;
  planId?: number | null;
  weekIndex?: number | null;
  sessionIndex?: number | null;
}

function session(db: Db, overrides: SessionFixture = {}): number {
  refSequence += 1;
  return must(
    db
      .insert(workoutSessions)
      .values({
        ref: `fixture-${refSequence}`,
        date: ANCHOR,
        title: 'Push day',
        status: 'complete',
        ...overrides,
      })
      .returning({ id: workoutSessions.id })
      .all()[0],
    'session',
  ).id;
}

function exercise(db: Db, sessionId: number, position: number, exerciseId: number): number {
  return must(
    db
      .insert(workoutSessionExercises)
      .values({ sessionId, position, exerciseId, name: 'Barbell Back Squat' })
      .returning({ id: workoutSessionExercises.id })
      .all()[0],
    'exercise',
  ).id;
}

interface SetFixture {
  state?: string;
  reps?: number | null;
  kg?: number | null;
  romMm?: number | null;
  workJ?: number | null;
  forceLoN?: number | null;
  forceHiN?: number | null;
  forceBasis?: string | null;
  forceMethod?: string | null;
}

function set(
  db: Db,
  sessionExerciseId: number,
  position: number,
  overrides: SetFixture = {},
): number {
  return must(
    db
      .insert(workoutSets)
      .values({ sessionExerciseId, position, ...overrides })
      .returning({ id: workoutSets.id })
      .all()[0],
    'set',
  ).id;
}

function band(db: Db, setId: number, equipmentId: number): void {
  db.insert(workoutSetBands).values({ setId, position: 0, equipmentId }).run();
}

/** Three mass sets of a planned session: 5×100, 5×100, 4×100 = 1 400 kg. */
function massSession(db: Db, overrides: SessionFixture, kg = 100): number {
  const id = session(db, overrides);
  const slot = exercise(db, id, 0, SQUAT);
  for (const [position, reps] of [5, 5, 4].entries()) {
    set(db, slot, position, { state: 'logged', reps, kg });
  }
  return id;
}

/** One band set with a complete force snapshot, one with none (no ROM). */
function bandSession(db: Db, overrides: SessionFixture, bandId: number): number {
  const id = session(db, overrides);
  const slot = exercise(db, id, 0, BENCH);
  const snapshotted = set(db, slot, 0, {
    state: 'logged',
    reps: 12,
    kg: null,
    romMm: 300,
    forceLoN: 93,
    forceHiN: 156,
    workJ: 208,
    forceBasis: 'complete',
    forceMethod: 'neo_hookean_v1',
  });
  band(db, snapshotted, bandId);
  const noRom = set(db, slot, 1, {
    state: 'logged',
    reps: 12,
    kg: null,
    forceBasis: 'rom_missing',
  });
  band(db, noRom, bandId);
  return id;
}

function plan(db: Db): number {
  const pushed = pushWorkoutPlan(
    db,
    {
      name: 'Summary block',
      startDate: MONDAY,
      rationale: 'summary fence',
      weeks: [
        {
          label: 'W1',
          sessions: [
            {
              title: 'Push day',
              dayOffset: 0,
              exercises: [
                { name: 'Barbell Back Squat', exerciseId: SQUAT, sets: 3, repTarget: '5' },
              ],
            },
            {
              title: 'Bench day',
              dayOffset: 2,
              exercises: [{ name: 'Bench Press', exerciseId: BENCH, sets: 3, repTarget: '5' }],
            },
            // not due yet: it must not move sessionsPlanned
            {
              title: 'Saturday work',
              dayOffset: 6,
              exercises: [{ name: 'Bench Press', exerciseId: BENCH, sets: 3, repTarget: '5' }],
            },
          ],
        },
      ],
    },
    'coach',
  );
  return pushed.plan.id;
}

function summary(db: Db): WorkoutsSummaryBlock {
  return workoutsSummaryBlock(db, ANCHOR);
}

describe('workoutsSummaryBlock on the session tree', () => {
  let db: Db;
  let planId: number;
  let bandId: number;

  beforeEach(() => {
    db = freshDb();
    planId = plan(db);
    bandId = createEquipment(db, {
      label: 'heavy band',
      kind: 'band',
      bandSpec: {
        minForceN: 15 * 9.80665,
        maxForceN: 35 * 9.80665,
        restLengthMm: 1_000,
        maxElongationMm: 2_500,
      },
    }).id;
  });

  it('counts a session logged on the session tree as done, with no archive row', () => {
    massSession(db, { planId, weekIndex: 0, sessionIndex: 0 });
    const view = summary(db);

    expect(view.planId).toBe(planId);
    expect(view.weekIndex).toBe(0);
    expect(view.sessionsPlanned).toBe(2);
    expect(view.sessionsDone).toBe(1);
    expect(view.completionPct).toBe(50);
    expect(view.note).toContain('1 of 2');
    // the archive is empty — that is exactly the case that used to read "0 of 2"
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS n FROM workout_logs').get() as { n: number }).n,
    ).toBe(0);
  });

  it("reports the week's work in its own units: mass tonnage, no band work", () => {
    massSession(db, { planId, weekIndex: 0, sessionIndex: 0 });
    const view = summary(db);

    expect(view.setsDone).toBe(3);
    expect(view.tonnageKg).toBe(1_400);
    // no band set this week: no joules, and not a confident 0
    expect(view.bandWorkJ).toBeNull();
    expect(view.note).toContain('3 sets logged');
  });

  it('keeps band work and tonnage apart, and drops a band set with no basis from the total', () => {
    massSession(db, { planId, weekIndex: 0, sessionIndex: 0 });
    bandSession(db, { planId, weekIndex: 0, sessionIndex: 1, date: addDays(ANCHOR, 0) }, bandId);
    const view = summary(db);

    expect(view.sessionsDone).toBe(2);
    expect(view.completionPct).toBe(100);
    // 3 mass sets + 2 band sets, and the two totals are never added together
    expect(view.setsDone).toBe(5);
    expect(view.tonnageKg).toBe(1_400);
    // only the set that carried a complete snapshot contributes joules
    expect(view.bandWorkJ).toBe(208);
  });

  it('does not count a paused session as done, but does count the sets it logged', () => {
    massSession(db, { planId, weekIndex: 0, sessionIndex: 0, status: 'paused' });
    const view = summary(db);

    expect(view.sessionsDone).toBe(0);
    expect(view.completionPct).toBe(0);
    // the reps happened even though the session is unfinished
    expect(view.setsDone).toBe(3);
    expect(view.tonnageKg).toBe(1_400);
  });

  it('treats an abandoned session as neither done nor work', () => {
    massSession(db, { planId, weekIndex: 0, sessionIndex: 0, status: 'abandoned' });
    const view = summary(db);

    expect(view.sessionsDone).toBe(0);
    expect(view.setsDone).toBe(0);
    expect(view.tonnageKg).toBeNull();
    expect(view.bandWorkJ).toBeNull();
    expect(view.note).toContain('no sets logged');
  });

  it('answers a week with no data with null totals, not 0 kg', () => {
    const view = summary(db);

    expect(view.sessionsPlanned).toBe(2);
    expect(view.sessionsDone).toBe(0);
    expect(view.setsDone).toBe(0);
    expect(view.tonnageKg).toBeNull();
    expect(view.bandWorkJ).toBeNull();
    expect(view.note).toBe('0 of 2 sessions done in week 1 of 1 — 0% · no sets logged');
  });

  it('keeps a bodyweight week at no tonnage — sets, not kilograms', () => {
    const id = session(db, { planId, weekIndex: 0, sessionIndex: 0 });
    const slot = exercise(db, id, 0, BENCH);
    set(db, slot, 0, { state: 'logged', reps: 10, kg: 0 });
    const view = summary(db);

    expect(view.sessionsDone).toBe(1);
    expect(view.setsDone).toBe(1);
    expect(view.tonnageKg).toBeNull();
    expect(view.bandWorkJ).toBeNull();
  });

  it("lands a one-set session that owns no plan slot in the week's work", () => {
    const id = session(db, { planId: null, weekIndex: null, sessionIndex: null, title: 'One set' });
    const slot = exercise(db, id, 0, SQUAT);
    set(db, slot, 0, { state: 'logged', reps: 5, kg: 60 });
    const view = summary(db);

    // no planned slot is done, but the work is dated in this week and counts
    expect(view.sessionsDone).toBe(0);
    expect(view.setsDone).toBe(1);
    expect(view.tonnageKg).toBe(300);
    expect(view.note).toContain('1 set logged');
  });

  it('ignores a pending or skipped row — only a logged set is work', () => {
    const id = session(db, { planId, weekIndex: 0, sessionIndex: 0 });
    const slot = exercise(db, id, 0, SQUAT);
    set(db, slot, 0, { state: 'pending' });
    set(db, slot, 1, { state: 'skipped' });
    set(db, slot, 2, { state: 'logged', reps: 5, kg: 80 });
    const view = summary(db);

    expect(view.setsDone).toBe(1);
    expect(view.tonnageKg).toBe(400);
  });

  it('still reads a slot that only the migrated archive holds', () => {
    // pre-rebuild history: a workout_logs row and no session tree (the archive
    // stays readable — W12 retires the router, not the table)
    db.$client
      .prepare(
        `INSERT INTO workout_logs (date, plan_id, week_index, session_index, session_title, exercises, created_at, updated_at)
         VALUES (?, ?, 0, 0, 'Push day', '[]', ?, ?)`,
      )
      .run(MONDAY, planId, 1_797_000_000_000, 1_797_000_000_000);
    const view = summary(db);

    expect(view.sessionsDone).toBe(1);
    expect(view.completionPct).toBe(50);
    // the archive carries no set rows this module can total, so no work is invented
    expect(view.setsDone).toBe(0);
    expect(view.tonnageKg).toBeNull();
  });

  it('reports itself honestly with no plan and before the plan starts', () => {
    const bare = freshDb();
    expect(workoutsSummaryBlock(bare, ANCHOR)).toMatchObject({
      planId: null,
      completionPct: null,
      setsDone: 0,
      tonnageKg: null,
      bandWorkJ: null,
      note: 'no active workout plan',
    });

    const it = freshDb();
    pushWorkoutPlan(
      it,
      {
        name: 'Later block',
        startDate: addDays(ANCHOR, 7),
        rationale: 'not started',
        weeks: [{ label: 'W1', sessions: [] }],
      },
      'coach',
    );
    expect(workoutsSummaryBlock(it, ANCHOR)).toMatchObject({
      weekIndex: null,
      sessionsDone: 0,
      setsDone: 0,
      tonnageKg: null,
      note: `plan starts ${addDays(ANCHOR, 7)} — nothing due yet`,
    });
  });
});

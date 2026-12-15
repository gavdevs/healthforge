// The guide read (card t_9692af91, plan §7.2): one library row plus the
// authored how-to and the last logged performance. The honesty rules pinned
// here: a row without a guide names its gaps instead of inventing text, and a
// movement that was never logged reports null rather than an empty
// performance.
//
// The last performance comes from the session tree since card t_3b88d2d8:
// `workout_logs` stopped taking writes in W10, so counting it alone would report
// a movement logged today as "never logged".

import { beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from '../../db/client';
import {
  workoutSessionExercises,
  workoutSessions,
  workoutSetBands,
  workoutSets,
} from '../../db/schema';
import { applyExerciseGuides } from '../../db/seeds/exercise-guides';
import { createEquipment } from '../equipment/service';
import { getExerciseDetail, listExercises } from './service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

function seeded(): Db {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  applyExerciseGuides(db);
  return db;
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`fixture: ${what} insert returned no row`);
  return value;
}

function libraryId(db: Db, name: string): number | null {
  const row = db.$client.prepare('SELECT id FROM exercises WHERE name = ?').get(name) as
    | { id: number }
    | undefined;
  return row?.id ?? null;
}

function insertSession(db: Db, ref: string, date: string, status = 'complete'): number {
  return must(
    db
      .insert(workoutSessions)
      .values({ ref, date, title: 'Push A', status })
      .returning({ id: workoutSessions.id })
      .all()[0],
    'session',
  ).id;
}

function insertExercise(
  db: Db,
  sessionId: number,
  position: number,
  name: string,
  exerciseId: number | null,
): number {
  return must(
    db
      .insert(workoutSessionExercises)
      .values({ sessionId, position, name, exerciseId })
      .returning({ id: workoutSessionExercises.id })
      .all()[0],
    'exercise',
  ).id;
}

function insertSet(
  db: Db,
  sessionExerciseId: number,
  position: number,
  values: { reps: number; kg: number; rpe?: number | null },
): number {
  return must(
    db
      .insert(workoutSets)
      .values({
        sessionExerciseId,
        position,
        state: 'logged',
        reps: values.reps,
        kg: values.kg,
        rpe: values.rpe ?? null,
      })
      .returning({ id: workoutSets.id })
      .all()[0],
    'set',
  ).id;
}

/** One logged session: two banded Z Press sets, then a bodyweight Face Pulls set. */
function logZPress(db: Db, ref: string, date: string, reps: number, status = 'complete'): string {
  const sessionId = insertSession(db, ref, date, status);
  const zpress = insertExercise(db, sessionId, 0, 'Z Press', libraryId(db, 'Z Press'));
  const bandId = createEquipment(db, { label: `band ${ref}`, kind: 'band' }).id;
  for (const [position, setReps] of [reps, reps - 1].entries()) {
    const setId = insertSet(db, zpress, position, {
      reps: setReps,
      kg: 0,
      rpe: position === 0 ? 7 : null,
    });
    db.insert(workoutSetBands).values({ setId, position: 0, equipmentId: bandId }).run();
  }
  const facePulls = insertExercise(db, sessionId, 1, 'Face Pulls', libraryId(db, 'Face Pulls'));
  insertSet(db, facePulls, 0, { reps: 12, kg: 0 });
  return ref;
}

describe('getExerciseDetail', () => {
  let db: Db;

  beforeEach(() => {
    db = seeded();
  });

  it('answers the plan question — how do I do a Z Press — from the library row', () => {
    const zpress = listExercises(db).find((exercise) => exercise.name === 'Z Press');
    expect(zpress).toBeDefined();
    const detail = getExerciseDetail(db, { name: 'z press' });

    expect(detail.id).toBe(zpress?.id);
    expect(detail.name).toBe('Z Press');
    expect(detail.setup).toBe('singled');
    expect(detail.muscleGroups).toContain('front-delts');
    expect(detail.families).toContain('shoulders');
    // the authored guide is complete: no gaps, steps and cues in markdown
    expect(detail.guide.gaps).toEqual([]);
    expect(detail.guide.instructionsMd).toMatch(/^1\. /);
    expect(detail.guide.cuesMd).toMatch(/^- /);
    expect(detail.guide.demoUrl).toMatch(/^https:\/\//);
    expect(detail.guide.demoSource).toBe('harambe_site');
    expect(detail.guide.source).toBe('harambe_catalogue');
    // never logged: null, not a fabricated zero
    expect(detail.lastPerformance).toBeNull();
  });

  it('names the gaps on a starter row that carries no guide', () => {
    // the 14 rows migration 0004 seeded are not Harambe movements
    const unguided = listExercises(db).filter((exercise) => exercise.setup === null);
    expect(unguided.length).toBeGreaterThan(0);
    const detail = getExerciseDetail(db, { exerciseId: unguided[0]?.id ?? 0 });
    expect(detail.guide.instructionsMd).toBeNull();
    expect(detail.guide.cuesMd).toBeNull();
    expect(detail.guide.demoUrl).toBeNull();
    expect(detail.guide.gaps).toEqual(['instructions', 'cues', 'demo']);
  });

  it('reports the most recent logged performance from the session tree with its sets verbatim', () => {
    logZPress(db, 'fixture-zpress-older', '2026-12-01', 6);
    const newest = logZPress(db, 'fixture-zpress-newer', '2026-12-08', 8);

    const detail = getExerciseDetail(db, { name: 'Z Press' });
    expect(detail.lastPerformance).toMatchObject({
      // a live session has no archive row: the ref is the address, and logId is null
      logId: null,
      sessionRef: newest,
      date: '2026-12-08',
      sessionTitle: 'Push A',
      exerciseName: 'Z Press',
      exerciseIndex: 0,
    });
    expect(detail.lastPerformance?.sets).toEqual([
      { setIndex: 0, reps: 8, kg: 0, rpe: 7, banded: true },
      { setIndex: 1, reps: 7, kg: 0, rpe: null, banded: true },
    ]);

    // the neighbouring movement in the same session resolves on its own
    const facePulls = getExerciseDetail(db, { name: 'Face Pulls' });
    expect(facePulls.lastPerformance?.sessionRef).toBe(newest);
    expect(facePulls.lastPerformance?.sets).toEqual([
      { setIndex: 0, reps: 12, kg: 0, rpe: null, banded: false },
    ]);
  });

  it('skips an abandoned session and keeps the last one that actually happened', () => {
    const done = logZPress(db, 'fixture-zpress-done', '2026-12-05', 6);
    logZPress(db, 'fixture-zpress-abandoned', '2026-12-09', 9, 'abandoned');

    const detail = getExerciseDetail(db, { name: 'Z Press' });
    expect(detail.lastPerformance?.sessionRef).toBe(done);
    expect(detail.lastPerformance?.date).toBe('2026-12-05');
    expect(detail.lastPerformance?.sets[0]?.reps).toBe(6);
  });

  it('names both addresses for a migrated session: the archive row and the ref', () => {
    const logId = Number(
      db.$client
        .prepare(
          `INSERT INTO workout_logs (date, session_title, exercises, created_at, updated_at)
           VALUES ('2026-11-30', 'Push A', '[]', 1_797_000_000_000, 1_797_000_000_000)`,
        )
        .run().lastInsertRowid,
    );
    const sessionId = insertSession(db, 'legacy-ref-1', '2026-11-30');
    db.$client
      .prepare('UPDATE workout_sessions SET legacy_log_id = ? WHERE id = ?')
      .run(logId, sessionId);
    const zpress = insertExercise(db, sessionId, 0, 'Z Press', libraryId(db, 'Z Press'));
    insertSet(db, zpress, 0, { reps: 5, kg: 0 });

    const detail = getExerciseDetail(db, { name: 'Z Press' });
    expect(detail.lastPerformance?.logId).toBe(logId);
    expect(detail.lastPerformance?.sessionRef).toBe('legacy-ref-1');
  });

  it('refuses an unknown movement by id and by name', () => {
    expect(() => getExerciseDetail(db, { exerciseId: 99_999 })).toThrow(/no exercise 99999/);
    expect(() => getExerciseDetail(db, { name: 'Snatch Grip Miracle' })).toThrow(
      /no exercise named "Snatch Grip Miracle"/,
    );
  });
});

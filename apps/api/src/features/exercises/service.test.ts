// The guide read (card t_9692af91, plan §7.2): one library row plus the
// authored how-to and the last logged performance. The honesty rules pinned
// here: a row without a guide names its gaps instead of inventing text, and a
// movement that was never logged reports null rather than an empty
// performance.

import { beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from '../../db/client';
import { applyExerciseGuides } from '../../db/seeds/exercise-guides';
import { getExerciseDetail, listExercises } from './service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

function seeded(): Db {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  applyExerciseGuides(db);
  return db;
}

function logZPress(db: Db, date: string, reps: number): number {
  const row = db.$client
    .prepare(
      `INSERT INTO workout_logs (date, session_title, exercises, created_at, updated_at)
       VALUES (?, 'Push A', ?, ?, ?)`,
    )
    .run(
      date,
      JSON.stringify([
        {
          exerciseIndex: 0,
          name: 'Z Press',
          sets: [
            {
              setIndex: 0,
              reps,
              kg: 0,
              rpe: 7,
              equipment: { stack: [{ equipmentId: 1, doubled: false }], romMm: 400 },
            },
            {
              setIndex: 1,
              reps: reps - 1,
              kg: 0,
              equipment: { stack: [{ equipmentId: 1, doubled: false }], romMm: 400 },
            },
          ],
        },
        { exerciseIndex: 1, name: 'Face Pulls', sets: [{ setIndex: 0, reps: 12, kg: 0 }] },
      ]),
      1_797_000_000_000,
      1_797_000_000_000,
    );
  return Number(row.lastInsertRowid);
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

  it('reports the most recent logged performance with its sets verbatim', () => {
    logZPress(db, '2026-12-01', 6);
    const newest = logZPress(db, '2026-12-08', 8);

    const detail = getExerciseDetail(db, { name: 'Z Press' });
    expect(detail.lastPerformance).toMatchObject({
      logId: newest,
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
    expect(facePulls.lastPerformance?.logId).toBe(newest);
    expect(facePulls.lastPerformance?.sets).toEqual([
      { setIndex: 0, reps: 12, kg: 0, rpe: null, banded: false },
    ]);
  });

  it('refuses an unknown movement by id and by name', () => {
    expect(() => getExerciseDetail(db, { exerciseId: 99_999 })).toThrow(/no exercise 99999/);
    expect(() => getExerciseDetail(db, { name: 'Snatch Grip Miracle' })).toThrow(
      /no exercise named "Snatch Grip Miracle"/,
    );
  });
});

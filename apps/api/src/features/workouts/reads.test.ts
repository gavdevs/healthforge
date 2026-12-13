// Helios §5.1 + §5.3 reads (TDD): "last time I did this" recall and the
// per-exercise trend series. The two fences these tests own:
//   • an exercise that was never logged returns null — never a fabricated zero;
//   • a trend point's unit is a function of its kind, so kg and J can never
//     share an axis (the web chart plots `series.mass` or `series.band`, never
//     a merged list).
// The fixture is deliberately three logs of one movement (oldest/middle/newest)
// plus a band performance, so "newest wins" is a real assertion and not a
// coincidence of insertion order.

import type { ExerciseHistoryView, LastPerformanceView } from '@healthforge/shared/schemas';
import { addDays, NEWTONS_PER_KG, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createDb, type Db, migrateDb } from '../../db/client';
import { createEquipment } from '../equipment/service';
import { exerciseHistory, lastExercisePerformance, logWorkoutSession } from './service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

interface TrpcEnvelope<T> {
  result: { data: T };
}

async function trpcQuery<T>(app: Hono, path: string, input?: unknown): Promise<T> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.request(`/trpc/${path}${qs}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

const TODAY = todayKey();
const day = (offset: number) => addDays(TODAY, offset);

// seeded library ids (migration 0004): 1 bench, 2 back squat, 3 deadlift,
// 4 overhead press, 5 barbell row, 7 pull-up
const BENCH = 1;
const BACK_SQUAT = 2;
const DEADLIFT = 3;
const OVERHEAD_PRESS = 4;
const BARBELL_ROW = 5;
const PULL_UP = 7;

// the research band from the P18 tests: printed "15–35 kg", 1000 mm at rest
const HEAVY_BAND = {
  label: 'heavy band',
  kind: 'band' as const,
  bandSpec: {
    minForceN: 15 * NEWTONS_PER_KG,
    maxForceN: 35 * NEWTONS_PER_KG,
    restLengthMm: 1_000,
    maxElongationMm: 2_500,
  },
};

interface Fixture {
  db: Db;
  app: Hono;
  /** the three bench logs, oldest first by date */
  bench: { oldest: number; middle: number; newest: number };
  bandPushdown: number;
}

/** Three bench logs + one band performance — the base every test starts from. */
function seed(): Fixture {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  const app = buildApp(db);

  const oldest = logWorkoutSession(db, {
    date: day(-9),
    sessionTitle: 'Bench day A',
    exercises: [
      {
        name: 'Barbell Bench Press',
        exerciseId: BENCH,
        exerciseIndex: 0,
        sets: [
          { setIndex: 0, reps: 8, kg: 70 },
          { setIndex: 1, reps: 8, kg: 72.5 },
        ],
      },
    ],
  });
  const middle = logWorkoutSession(db, {
    date: day(-5),
    sessionTitle: 'Bench day B',
    exercises: [
      {
        name: 'Barbell Bench Press',
        exerciseId: BENCH,
        exerciseIndex: 0,
        sets: [
          { setIndex: 0, reps: 10, kg: 70 },
          { setIndex: 1, reps: 6, kg: 75 },
          { setIndex: 2, reps: 4, kg: 77.5, rpe: 9 },
        ],
      },
    ],
  });
  // an id-less row written through the legacy path — recall must still find it
  const newest = logWorkoutSession(db, {
    date: day(-1),
    sessionTitle: 'Bench day C',
    exercises: [
      {
        name: 'barbell bench press',
        exerciseIndex: 0,
        sets: [
          { setIndex: 0, reps: 12, kg: 60 },
          { setIndex: 1, reps: 9, kg: 65 },
        ],
      },
    ],
  });

  const heavy = createEquipment(db, HEAVY_BAND);
  const bandPushdown = logWorkoutSession(db, {
    date: day(-3),
    sessionTitle: 'Band day',
    exercises: [
      {
        name: 'Band Pushdown',
        exerciseIndex: 0,
        sets: [
          {
            setIndex: 0,
            reps: 10,
            kg: 0,
            equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
          },
        ],
      },
    ],
  });

  return {
    db,
    app,
    bench: { oldest: oldest.id, middle: middle.id, newest: newest.id },
    bandPushdown: bandPushdown.id,
  };
}

describe('workouts.lastExercise', () => {
  let fx: Fixture;

  beforeEach(() => {
    fx = seed();
  });

  it('returns the newest performance of the movement, top set first', () => {
    const last = lastExercisePerformance(fx.db, { exerciseId: BENCH });
    expect(last).not.toBeNull();
    expect(last).toEqual({
      date: day(-1),
      logId: fx.bench.newest,
      setIndex: 1,
      reps: 9,
      kg: 65,
      rpe: null,
      rir: null,
      equipmentSummary: null,
    } satisfies LastPerformanceView);
  });

  it('matches an id-less legacy row by name, case-folded', () => {
    const last = lastExercisePerformance(fx.db, { name: 'Barbell Bench Press' });
    expect(last?.logId).toBe(fx.bench.newest);
    expect(last?.reps).toBe(9);
  });

  it('never fabricates a zero: an exercise with no log returns null', () => {
    // the deadlift is in the seeded library but was never performed
    expect(lastExercisePerformance(fx.db, { exerciseId: DEADLIFT })).toBeNull();
    expect(lastExercisePerformance(fx.db, { name: 'Conventional Deadlift' })).toBeNull();
  });

  it('reports a band performance as its setup in words, with no weight', () => {
    const last = lastExercisePerformance(fx.db, { name: 'Band Pushdown' });
    expect(last).toMatchObject({
      date: day(-3),
      logId: fx.bandPushdown,
      setIndex: 0,
      reps: 10,
      kg: null,
      equipmentSummary: 'heavy band doubled',
    });
  });

  it('skips a failed 0-rep top set and reports the last set with reps on it', () => {
    const log = logWorkoutSession(fx.db, {
      date: day(-2),
      sessionTitle: 'Row day',
      exercises: [
        {
          name: 'Barbell Row',
          exerciseId: BARBELL_ROW,
          sets: [
            { setIndex: 0, reps: 8, kg: 60 },
            { setIndex: 1, reps: 0, kg: 65 },
          ],
        },
      ],
    });
    const last = lastExercisePerformance(fx.db, { exerciseId: BARBELL_ROW });
    expect(last?.setIndex).toBe(0);
    expect(last?.reps).toBe(8);
    expect(last?.logId).toBe(log.id);
  });

  it('handles a legacy log whose sets carry no indices', () => {
    logWorkoutSession(fx.db, {
      date: day(-2),
      sessionTitle: 'Press day (legacy)',
      exercises: [
        {
          name: 'Overhead Press',
          exerciseId: OVERHEAD_PRESS,
          sets: [
            { reps: 5, kg: 50 },
            { reps: 3, kg: 55 },
          ],
        },
      ],
    });
    const last = lastExercisePerformance(fx.db, { exerciseId: OVERHEAD_PRESS });
    expect(last?.setIndex).toBeNull();
    expect(last?.reps).toBe(3);
    expect(last?.kg).toBe(55);
  });

  it('refuses an unknown exercise id instead of reporting it as never logged', () => {
    expect(() => lastExercisePerformance(fx.db, { exerciseId: 9_999 })).toThrow(
      /9999 not found in the exercise library/,
    );
  });

  it('requires an exercise identity', () => {
    expect(() => lastExercisePerformance(fx.db, {})).toThrow(/exerciseId or name/);
  });
});

describe('workouts.exerciseHistory', () => {
  let fx: Fixture;

  beforeEach(() => {
    fx = seed();
    // the two-kind movement: barbell squats on two days, a band set in between
    const heavy = createEquipment(fx.db, HEAVY_BAND);
    logWorkoutSession(fx.db, {
      date: day(-8),
      sessionTitle: 'Squat day A',
      exercises: [
        {
          name: 'Barbell Back Squat',
          exerciseId: BACK_SQUAT,
          sets: [{ setIndex: 0, reps: 5, kg: 80 }],
        },
      ],
    });
    logWorkoutSession(fx.db, {
      date: day(-5),
      sessionTitle: 'Squat day B (bands)',
      exercises: [
        {
          name: 'Barbell Back Squat',
          exerciseId: BACK_SQUAT,
          sets: [
            {
              setIndex: 0,
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
          ],
        },
      ],
    });
    logWorkoutSession(fx.db, {
      date: day(-2),
      sessionTitle: 'Squat day C',
      exercises: [
        {
          name: 'Barbell Back Squat',
          exerciseId: BACK_SQUAT,
          sets: [{ setIndex: 0, reps: 5, kg: 82.5 }],
        },
      ],
    });
  });

  it('splits an exercise that carries both kinds into mass (kg) and band (J) points', () => {
    const history = exerciseHistory(fx.db, { exerciseId: BACK_SQUAT });
    expect(history.points.map((p) => [p.date, p.kind, p.unit])).toEqual([
      [day(-8), 'mass', 'kg'],
      [day(-5), 'band', 'J'],
      [day(-2), 'mass', 'kg'],
    ]);
    // mass = the day's best Epley e1RM in kg: 80×(1+5/30), 82.5×(1+5/30)
    expect(history.series.mass).toHaveLength(2);
    expect(history.series.mass[0]?.value).toBeCloseTo(93.333_333, 4);
    expect(history.series.mass[1]?.value).toBeCloseTo(96.25, 6);
    // band = Σ stored volumeJ that day: mean 333.4261 N × 0.3 m × 12 reps
    expect(history.series.band).toHaveLength(1);
    expect(history.series.band[0]?.value).toBeCloseTo(1_200.333_96, 3);
  });

  it('keeps the two kinds in separate series so units can never mix', () => {
    const history: ExerciseHistoryView = exerciseHistory(fx.db, { exerciseId: BACK_SQUAT });
    expect(history.series.mass.every((p) => p.kind === 'mass' && p.unit === 'kg')).toBe(true);
    expect(history.series.band.every((p) => p.kind === 'band' && p.unit === 'J')).toBe(true);
    // no weight ever enters the band series and no joule the mass series
    expect(history.series.mass.map((p) => p.date)).toEqual([day(-8), day(-2)]);
    expect(history.series.band.map((p) => p.date)).toEqual([day(-5)]);
  });

  it('names the library spelling of the selected exercise', () => {
    const history = exerciseHistory(fx.db, { name: 'barbell back squat' });
    expect(history.exercise).toEqual({ exerciseId: BACK_SQUAT, name: 'Barbell Back Squat' });
  });

  it('makes no mass point out of a bodyweight set (no zero e1RM)', () => {
    logWorkoutSession(fx.db, {
      date: day(-1),
      sessionTitle: 'Pull day',
      exercises: [
        {
          name: 'Pull-Up',
          exerciseId: PULL_UP,
          sets: [
            { setIndex: 0, reps: 8, kg: 0 },
            { setIndex: 1, reps: 6, kg: 0 },
          ],
        },
      ],
    });
    const history = exerciseHistory(fx.db, { exerciseId: PULL_UP });
    expect(history.points).toEqual([]);
    expect(history.series).toEqual({ mass: [], band: [] });
  });

  it('returns empty series — not null — for an exercise never logged', () => {
    const history = exerciseHistory(fx.db, { exerciseId: DEADLIFT });
    expect(history).toEqual({
      exercise: { exerciseId: DEADLIFT, name: 'Conventional Deadlift' },
      points: [],
      series: { mass: [], band: [] },
    });
  });

  it('orders the merged points by date across many logs', () => {
    const history = exerciseHistory(fx.db, { exerciseId: BENCH });
    expect(history.points.map((p) => p.date)).toEqual([day(-9), day(-5), day(-1)]);
    expect(history.points.every((p) => p.kind === 'mass')).toBe(true);
  });
});

describe('the tRPC reads', () => {
  let fx: Fixture;

  beforeEach(() => {
    fx = seed();
  });

  it('serves workouts.lastExercise', async () => {
    const last = await trpcQuery<LastPerformanceView | null>(fx.app, 'workouts.lastExercise', {
      exerciseId: BENCH,
    });
    expect(last?.logId).toBe(fx.bench.newest);
    expect(last?.reps).toBe(9);
    const missing = await trpcQuery<LastPerformanceView | null>(fx.app, 'workouts.lastExercise', {
      name: 'Conventional Deadlift',
    });
    expect(missing).toBeNull();
  });

  it('serves workouts.exerciseHistory', async () => {
    const history = await trpcQuery<ExerciseHistoryView>(fx.app, 'workouts.exerciseHistory', {
      exerciseId: BENCH,
    });
    expect(history.points.map((p) => p.unit)).toEqual(['kg', 'kg', 'kg']);
    expect(history.series.band).toEqual([]);
  });

  it('rejects a read with no exercise identity', async () => {
    const res = await fx.app.request(
      `/trpc/workouts.lastExercise?input=${encodeURIComponent(JSON.stringify({}))}`,
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { message?: string } };
    expect(body.error?.message ?? '').toMatch(/exerciseId or name/);

    const history = await fx.app.request(
      `/trpc/workouts.exerciseHistory?input=${encodeURIComponent(JSON.stringify({}))}`,
    );
    expect(history.status).toBe(400);
  });
});

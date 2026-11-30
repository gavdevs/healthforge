// P3 workout-surface integration tests (tRPC tier): the plan lifecycle, the
// guided log's upsert, the stats hand-check (volume + Epley), and the weekly
// summary's workouts block — the same service functions the MCP tools call.

import { addDays, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { logWorkoutSession } from './features/workouts/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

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

async function trpcMutate<T>(app: Hono, path: string, input: unknown): Promise<T> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const errBody = (await res.json()) as { error?: { message?: string } };
    throw new Error(`tRPC ${path} failed (${res.status}): ${errBody.error?.message ?? 'unknown'}`);
  }
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

async function expectTrpcError(app: Hono, path: string, input: unknown): Promise<string> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(res.ok).toBe(false);
  const errBody = (await res.json()) as { error?: { message?: string } };
  return errBody.error?.message ?? '';
}

const TODAY = todayKey();
// the Monday six days back — a current plan week fully inside the past
const MONDAY = addDays(TODAY, -6);

const BLOCK = {
  name: 'tRPC verify block',
  startDate: MONDAY,
  weeks: [
    {
      label: 'Week 1',
      sessions: [
        {
          title: 'Push day',
          dayOffset: 0,
          exercises: [
            {
              name: 'Barbell Bench Press',
              exerciseId: 1,
              sets: 4,
              repTarget: '8-10',
              rpeTarget: 8,
              notes: 'add 2.5 kg when all sets hit 10',
            },
            {
              name: 'Overhead Press',
              exerciseId: 4,
              sets: 3,
              repTarget: '8-10',
              loadScheme: 'RIR 2',
            },
            { name: 'Dumbbell Lateral Raise', exerciseId: 11, sets: 3, repTarget: '12-15' },
          ],
        },
        {
          title: 'Leg day',
          dayOffset: 4,
          exercises: [
            { name: 'Barbell Back Squat', exerciseId: 2, sets: 4, repTarget: '8-10', rpeTarget: 8 },
            { name: 'Romanian Deadlift', exerciseId: 6, sets: 3, repTarget: '10-12' },
            { name: 'Leg Press', exerciseId: 10, sets: 3, repTarget: '10-12' },
          ],
        },
      ],
    },
  ],
  rationale: 'tRPC verify — the guided log logs against this block.',
};

/** every set of the Push day, filled — the AC2 shape. */
function fullPushLog(planId: number) {
  return {
    date: MONDAY,
    planId,
    weekIndex: 0,
    sessionIndex: 0,
    sessionTitle: 'Push day',
    exercises: [
      {
        name: 'Barbell Bench Press',
        exerciseId: 1,
        sets: [
          { reps: 10, kg: 60, rpe: 8 },
          { reps: 10, kg: 60, rpe: 8 },
          { reps: 10, kg: 60, rpe: 8.5 },
          { reps: 10, kg: 60, rpe: 8.5 },
        ],
      },
      {
        name: 'Overhead Press',
        exerciseId: 4,
        sets: [
          { reps: 8, kg: 40, rpe: 8 },
          { reps: 8, kg: 40, rpe: 8 },
          { reps: 8, kg: 40, rpe: 8 },
        ],
      },
      {
        name: 'Dumbbell Lateral Raise',
        exerciseId: 11,
        sets: [
          { reps: 15, kg: 8 },
          { reps: 15, kg: 8 },
          { reps: 15, kg: 8 },
        ],
      },
    ],
    durationMin: 55,
    notes: 'felt strong',
  };
}

describe('P3 workout surface (tRPC)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db);
  });

  it('active view: push → current week dated, completion tracks the logs', async () => {
    const { plan } = await trpcMutate<{ plan: { id: number; status: string } }>(
      app,
      'workouts.push',
      BLOCK,
    );
    expect(plan.status).toBe('active');

    const active = await trpcQuery<{
      plan: { id: number; name: string | null; rationale: string } | null;
      today: string;
      completion: { weekIndex: number | null; planned: number; done: number; pct: number | null };
      sessions: Array<{
        date: string;
        title: string;
        isToday: boolean;
        due: boolean;
        done: boolean;
        exercises: Array<{
          name: string;
          sets: number;
          repTarget: string;
          rpeTarget: number | null;
          loadScheme: string | null;
        }>;
        log: { exercises: Array<{ sets: Array<{ reps: number; kg: number }> }> } | null;
      }>;
    }>(app, 'workouts.active');
    expect(active.plan?.id).toBe(plan.id);
    expect(active.plan?.rationale).toContain('guided log');
    expect(active.completion).toEqual({ weekIndex: 0, planned: 2, done: 0, pct: 0 });
    expect(active.sessions).toHaveLength(2);
    // both sessions are in the past → both due, none logged
    expect(active.sessions.every((s) => s.due && !s.done && s.log === null)).toBe(true);
    expect(active.sessions[0]?.exercises[0]).toMatchObject({
      name: 'Barbell Bench Press',
      sets: 4,
      repTarget: '8-10',
      rpeTarget: 8,
    });

    // log both planned sessions through the tRPC write path
    await trpcMutate(app, 'workouts.log', {
      ...fullPushLog(plan.id),
    });
    await trpcMutate(app, 'workouts.log', {
      date: addDays(MONDAY, 4),
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 1,
      sessionTitle: 'Leg day',
      exercises: [
        { name: 'Barbell Back Squat', exerciseId: 2, sets: [{ reps: 10, kg: 90, rpe: 8 }] },
      ],
    });

    const after = await trpcQuery<{
      completion: { planned: number; done: number; pct: number | null };
      sessions: Array<{
        done: boolean;
        log: { exercises: Array<{ sets: Array<{ reps: number; kg: number }> }> } | null;
      }>;
    }>(app, 'workouts.active');
    expect(after.completion).toEqual({ weekIndex: 0, planned: 2, done: 2, pct: 100 });
    expect(after.sessions.every((s) => s.done && s.log !== null)).toBe(true);
    // the fulfilling log is attached — every captured set round-trips
    expect(after.sessions[0]?.log?.exercises[0]?.sets).toHaveLength(4);
    expect(after.sessions[0]?.log?.exercises[0]?.sets[2]).toEqual({ reps: 10, kg: 60, rpe: 8.5 });
  });

  it('re-logging a planned session replaces its row — retry-safe, never a duplicate', async () => {
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', BLOCK);
    await trpcMutate(app, 'workouts.log', fullPushLog(plan.id));

    const corrected = fullPushLog(plan.id);
    // the typo fix: first set was actually 9 reps
    corrected.exercises[0]!.sets[0] = { reps: 9, kg: 60, rpe: 8 };
    await trpcMutate(app, 'workouts.log', corrected);

    const rows = db.$client.prepare('SELECT COUNT(*) AS c FROM workout_logs').get() as {
      c: number;
    };
    expect(rows.c).toBe(1); // replaced, not appended

    const logs = await trpcQuery<
      { length: number }[] & Array<{ exercises: Array<{ sets: Array<{ reps: number }> }> }>
    >(app, 'workouts.logs', { limit: 10 });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.exercises[0]?.sets[0]?.reps).toBe(9);
  });

  it('refuses a log against a session that does not exist in the plan', async () => {
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', BLOCK);
    const err = await expectTrpcError(app, 'workouts.log', {
      date: MONDAY,
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 9, // the block has two sessions
      sessionTitle: 'Ghost session',
      exercises: [{ name: 'Barbell Bench Press', exerciseId: 1, sets: [{ reps: 10, kg: 60 }] }],
    });
    expect(err).toContain('no session at week 0 index 9');
  });

  it('stats hand-check: volume per muscle group and the Epley rep-max series', async () => {
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', BLOCK);

    // week-1 Push (Mon) + Leg (Fri): the exact seeded-session arithmetic
    logWorkoutSession(db, fullPushLog(plan.id));
    logWorkoutSession(db, {
      date: addDays(MONDAY, 4),
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 1,
      sessionTitle: 'Leg day',
      exercises: [
        {
          name: 'Barbell Back Squat',
          exerciseId: 2,
          sets: [
            { reps: 10, kg: 90, rpe: 8 },
            { reps: 10, kg: 90, rpe: 8 },
            { reps: 10, kg: 90, rpe: 8.5 },
            { reps: 10, kg: 90, rpe: 8.5 },
          ],
        },
        {
          name: 'Romanian Deadlift',
          exerciseId: 6,
          sets: [
            { reps: 12, kg: 80, rpe: 8 },
            { reps: 12, kg: 80, rpe: 8 },
            { reps: 12, kg: 80, rpe: 8.5 },
          ],
        },
        {
          name: 'Leg Press',
          exerciseId: 10,
          sets: [
            { reps: 12, kg: 120 },
            { reps: 12, kg: 120 },
            { reps: 12, kg: 120 },
          ],
        },
      ],
    });
    // a free log (no plan ref) — append-only, still in the stats
    logWorkoutSession(db, {
      date: addDays(MONDAY, 2),
      sessionTitle: 'Hotel workout',
      exercises: [{ name: 'Pull-Up', exerciseId: 7, sets: [{ reps: 8, kg: 0, rpe: 9 }] }],
      durationMin: null,
      notes: null,
    });

    const stats = await trpcQuery<{
      window: { start: string; end: string; days: number };
      logCount: number;
      volumeByMuscleGroup: Array<{ group: string; volumeKg: number; setCount: number }>;
      repMaxes: Array<{
        exercise: string;
        bestE1rm: number | null;
        bestKg: number | null;
        points: Array<{ date: string; e1rm: number | null; kg: number; reps: number }>;
      }>;
    }>(app, 'workouts.stats', { days: 90 });

    expect(stats.logCount).toBe(3);

    // hand-check (session tonnage: bench 4×10×60=2400, ohp 3×8×40=960,
    // lateral 3×15×8=360, squat 4×10×90=3600, rdl 3×12×80=2880,
    // leg press 3×12×120=4320, pull-up 8×0=0):
    //   chest       = 2400
    //   triceps     = 2400 + 960 (ohp)          = 3360
    //   shoulders   = 2400 + 960 + 360          = 3720
    //   quads       = 3600 + 4320              = 7920
    //   glutes      = 3600 + 2880 + 4320       = 10800
    //   core        = 3600 (squat lists core)
    //   hamstrings  = 2880 (rdl)
    //   back        = 2880 (rdl) + 0 (pull-up)
    //   biceps      = 0 (pull-up)
    const vol = new Map(stats.volumeByMuscleGroup.map((v) => [v.group, v.volumeKg]));
    expect(vol.get('chest')).toBe(2_400);
    expect(vol.get('triceps')).toBe(3_360);
    expect(vol.get('shoulders')).toBe(3_720);
    expect(vol.get('quads')).toBe(7_920);
    expect(vol.get('glutes')).toBe(10_800);
    expect(vol.get('core')).toBe(3_600);
    expect(vol.get('hamstrings')).toBe(2_880);
    expect(vol.get('back')).toBe(2_880);
    expect(vol.get('biceps')).toBe(0);
    // sorted descending: glutes first
    expect(stats.volumeByMuscleGroup[0]?.group).toBe('glutes');

    // rep-max: bench 10×60 → e1RM 80; pull-up kg 0 → null, bestKg null
    const bench = stats.repMaxes.find((s) => s.exercise === 'Barbell Bench Press');
    expect(bench?.bestE1rm).toBe(80);
    expect(bench?.bestKg).toBe(60);
    expect(bench?.points[0]).toMatchObject({ date: MONDAY, e1rm: 80, kg: 60, reps: 10 });
    const pull = stats.repMaxes.find((s) => s.exercise === 'Pull-Up');
    expect(pull?.bestE1rm).toBeNull();
    expect(pull?.bestKg).toBeNull();
    expect(pull?.points[0]).toMatchObject({ e1rm: null, kg: 0, reps: 8 });
    // squat 4×10@90 → 90 × 1.3333 = 120
    const squat = stats.repMaxes.find((s) => s.exercise === 'Barbell Back Squat');
    expect(squat?.bestE1rm).toBeCloseTo(120, 6);
  });

  it('the weekly summary reports the same completion the web view shows', async () => {
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', {
      ...BLOCK,
      weeks: [
        {
          sessions: [
            { title: 'Push day', dayOffset: 0, exercises: BLOCK.weeks[0]!.sessions[0]!.exercises },
            {
              title: 'Pull day',
              dayOffset: 2,
              exercises: [
                {
                  name: 'Conventional Deadlift',
                  exerciseId: 3,
                  sets: 3,
                  repTarget: '5',
                  rpeTarget: 7,
                },
              ],
            },
            {
              title: 'Leg day',
              dayOffset: 4,
              exercises: [
                {
                  name: 'Barbell Back Squat',
                  exerciseId: 2,
                  sets: 4,
                  repTarget: '8-10',
                  rpeTarget: 8,
                },
              ],
            },
            {
              title: 'Arms + core day',
              dayOffset: 5,
              exercises: [{ name: 'Barbell Curl', exerciseId: 12, sets: 3, repTarget: '10-12' }],
            },
          ],
        },
      ],
    });
    // 2 of the 4 due sessions logged → 50%
    logWorkoutSession(db, fullPushLog(plan.id));
    logWorkoutSession(db, {
      date: addDays(MONDAY, 2),
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 1,
      sessionTitle: 'Pull day',
      exercises: [
        { name: 'Conventional Deadlift', exerciseId: 3, sets: [{ reps: 5, kg: 140, rpe: 7 }] },
      ],
      durationMin: null,
      notes: null,
    });

    const summary = await trpcQuery<{
      workouts: {
        planId: number | null;
        sessionsPlanned: number;
        sessionsDone: number;
        completionPct: number | null;
        note: string;
      };
    }>(app, 'weekly.summary');
    expect(summary.workouts.planId).toBe(plan.id);
    expect(summary.workouts.sessionsPlanned).toBe(4);
    expect(summary.workouts.sessionsDone).toBe(2);
    expect(summary.workouts.completionPct).toBe(50);
  });

  it('no active plan: the summary block reports itself honestly', async () => {
    const summary = await trpcQuery<{
      workouts: { planId: number | null; completionPct: number | null; note: string };
    }>(app, 'weekly.summary');
    expect(summary.workouts.planId).toBeNull();
    expect(summary.workouts.completionPct).toBeNull();
    expect(summary.workouts.note).toBe('no active workout plan');
  });
});

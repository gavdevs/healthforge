// P3 workout-surface integration tests (tRPC tier): the plan lifecycle, the
// guided log's upsert, the stats hand-check (volume + Epley), and the weekly
// summary's workouts block — the same service functions the MCP tools call.

import type { ActiveWorkoutView, WorkoutLogView } from '@healthforge/shared/schemas';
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

async function expectTrpcError(
  app: Hono,
  path: string,
  input: unknown,
  status?: number,
): Promise<string> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(res.ok).toBe(false);
  if (status !== undefined) expect(res.status).toBe(status);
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
    expect(after.sessions[0]?.log?.exercises[0]?.sets[2]).toEqual({
      reps: 10,
      kg: 60,
      rpe: 8.5,
      cadence: null,
    });
  });

  it('a plan exercise role survives the push and the active view', async () => {
    await trpcMutate(app, 'workouts.push', {
      name: 'Finisher block',
      startDate: MONDAY,
      weeks: [
        {
          sessions: [
            {
              title: 'Upper A',
              dayOffset: 0,
              exercises: [
                { name: 'Z Press', sets: 3, repTarget: '12' },
                { name: 'Face Pull', sets: 2, repTarget: '20', role: 'finisher' },
              ],
            },
          ],
        },
      ],
      rationale: 'the plan names its own finisher',
    });
    const active = await trpcQuery<{
      sessions: Array<{
        exercises: Array<{ name: string; role: 'main' | 'finisher' | null | undefined }>;
      }>;
    }>(app, 'workouts.active');
    expect(active.sessions[0]?.exercises[1]).toMatchObject({
      name: 'Face Pull',
      role: 'finisher',
    });
    expect(active.sessions[0]?.exercises[0]?.role).toBeUndefined();
  });

  it('keeps a plan with no role role-less, and an explicit main as main', async () => {
    // The read side decides the finisher (web's isFinisherExercise), not the
    // write side: a push invents no role, so an older plan that never stated one
    // reads back exactly as it was sent — and a stated main is not dropped.
    await trpcMutate(app, 'workouts.push', {
      name: 'Roleless block',
      startDate: MONDAY,
      weeks: [
        {
          sessions: [
            {
              title: 'Upper A',
              dayOffset: 0,
              exercises: [
                { name: 'Z Press', sets: 3, repTarget: '12' },
                { name: 'Face Pull finisher', sets: 2, repTarget: '20' },
                { name: 'Band Row', sets: 2, repTarget: '12', role: 'main' },
              ],
            },
          ],
        },
      ],
      rationale: 'an older plan shape that never named a role',
    });
    const active = await trpcQuery<{
      sessions: Array<{ exercises: Array<{ name: string; role?: 'main' | 'finisher' | null }> }>;
    }>(app, 'workouts.active');
    const exercises = active.sessions[0]?.exercises ?? [];
    expect(exercises.map((exercise) => exercise.name)).toEqual([
      'Z Press',
      'Face Pull finisher',
      'Band Row',
    ]);
    // no role is invented for a row that named none — not even from its name
    expect(exercises[0]?.role ?? null).toBeNull();
    expect(exercises[1]?.role ?? null).toBeNull();
    // and an authored main survives the round trip as main
    expect(exercises[2]?.role).toBe('main');
  });

  it('returns other plan weeks on request without changing current-week completion', async () => {
    const push = BLOCK.weeks[0]!.sessions[0]!;
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', {
      ...BLOCK,
      startDate: addDays(TODAY, -7),
      weeks: [
        { sessions: [{ ...push, dayOffset: 2 }] },
        { sessions: [push, { ...push, dayOffset: 4 }] },
        { sessions: [{ ...push, dayOffset: 3 }] },
      ],
    });
    const oldLog = await trpcMutate<WorkoutLogView>(app, 'workouts.log', fullPushLog(plan.id));
    const current = await trpcQuery<ActiveWorkoutView>(app, 'workouts.active');
    const all = await trpcQuery<ActiveWorkoutView>(app, 'workouts.active', { allSessions: true });

    expect(current.completion).toEqual({ weekIndex: 1, planned: 1, done: 0, pct: 0 });
    expect(all.completion).toEqual(current.completion);
    expect(all.sessions.filter((session) => session.weekIndex === 1)).toEqual(current.sessions);
    expect(
      all.sessions.map(({ weekIndex, sessionIndex, date, due, isToday, done, log }) => [
        weekIndex,
        sessionIndex,
        date,
        due,
        isToday,
        done,
        log?.id ?? null,
      ]),
    ).toEqual([
      [0, 0, addDays(TODAY, -5), true, false, true, oldLog.id],
      [1, 0, TODAY, true, true, false, null],
      [1, 1, addDays(TODAY, 4), false, false, false, null],
      [2, 0, addDays(TODAY, 10), false, false, false, null],
    ]);
  });

  it.each([-8, 2])('can return all sessions when there is no current week (%i)', async (offset) => {
    const startDate = addDays(TODAY, offset);
    await trpcMutate(app, 'workouts.push', { ...BLOCK, startDate });

    const current = await trpcQuery<ActiveWorkoutView>(app, 'workouts.active');
    const all = await trpcQuery<ActiveWorkoutView>(app, 'workouts.active', { allSessions: true });
    expect(current.sessions).toEqual([]);
    expect(all.completion).toEqual({ weekIndex: null, planned: 0, done: 0, pct: null });
    expect(all.sessions.map((session) => [session.date, session.due, session.isToday])).toEqual([
      [startDate, offset < 0, false],
      [addDays(startDate, 4), offset < 0, false],
    ]);
  });

  it('round-trips 19 and 16 in sparse slots and retains the one-set exercise position', async () => {
    const push = BLOCK.weeks[0]!.sessions[0]!;
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', {
      ...BLOCK,
      weeks: [
        {
          sessions: [
            {
              ...push,
              exercises: push.exercises.map((exercise, index) => ({
                ...exercise,
                sets: index === 2 ? 1 : 4,
              })),
            },
          ],
        },
      ],
    });
    const patch = {
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 0,
      date: TODAY,
      repsEdits: [
        { exerciseIndex: 2, setIndex: 0, reps: 7, expectedReps: null },
        { exerciseIndex: 1, setIndex: 2, reps: 16, expectedReps: null },
        { exerciseIndex: 1, setIndex: 0, reps: 19, expectedReps: null },
      ],
    };
    const saved = await trpcMutate<WorkoutLogView>(app, 'workouts.log', patch);
    expect(saved).toMatchObject({ date: TODAY, sessionTitle: push.title });
    expect(saved.exercises).toEqual([
      {
        exerciseIndex: 1,
        name: 'Overhead Press',
        exerciseId: 4,
        sets: [
          { setIndex: 0, reps: 19, kg: 0, cadence: null },
          { setIndex: 2, reps: 16, kg: 0, cadence: null },
        ],
      },
      {
        exerciseIndex: 2,
        name: 'Dumbbell Lateral Raise',
        exerciseId: 11,
        sets: [{ setIndex: 0, reps: 7, kg: 0, cadence: null }],
      },
    ]);

    await expectTrpcError(
      app,
      'workouts.log',
      { ...patch, repsEdits: [{ exerciseIndex: 2, setIndex: 1, reps: 8, expectedReps: null }] },
      400,
    );
    const web = await trpcQuery<ActiveWorkoutView>(app, 'workouts.active');
    expect(web.sessions[0]).toMatchObject({ date: MONDAY, done: true, log: saved });
  });

  it('replays an ambiguous save without overwriting foreign edits and rejects stale patches atomically', async () => {
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', BLOCK);
    const key = { planId: plan.id, weekIndex: 0, sessionIndex: 0, date: MONDAY };
    const patch = {
      ...key,
      repsEdits: [{ exerciseIndex: 0, setIndex: 0, reps: 19, expectedReps: null }],
    };
    const first = await trpcMutate<WorkoutLogView>(app, 'workouts.log', patch);
    const foreign = await trpcMutate<WorkoutLogView>(app, 'workouts.log', {
      ...key,
      repsEdits: [{ exerciseIndex: 0, setIndex: 2, reps: 16, expectedReps: null }],
    });
    const retry = await trpcMutate<WorkoutLogView>(app, 'workouts.log', { ...patch, date: TODAY });
    expect(retry).toEqual(foreign);
    expect(retry).toMatchObject({ id: first.id, date: MONDAY, createdAt: first.createdAt });
    expect(retry.exercises[0]?.sets).toEqual([
      { setIndex: 0, reps: 19, kg: 0, cadence: null },
      { setIndex: 2, reps: 16, kg: 0, cadence: null },
    ]);

    await expectTrpcError(
      app,
      'workouts.log',
      {
        ...key,
        repsEdits: [
          { exerciseIndex: 0, setIndex: 1, reps: 14, expectedReps: null },
          { exerciseIndex: 0, setIndex: 2, reps: 15, expectedReps: null },
        ],
      },
      409,
    );
    expect(await trpcQuery<WorkoutLogView[]>(app, 'workouts.logs')).toEqual([foreign]);
  });

  it('reserves explicit slots before legacy fallback and preserves unrelated actuals and metadata', async () => {
    const bench = BLOCK.weeks[0]!.sessions[0]!.exercises[0]!;
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', {
      ...BLOCK,
      weeks: [
        {
          sessions: [
            {
              title: 'Bench variations',
              dayOffset: 0,
              exercises: [{ ...bench, sets: 3 }, { ...bench, sets: 1 }, bench],
            },
          ],
        },
      ],
    });
    const key = { planId: plan.id, weekIndex: 0, sessionIndex: 0 };
    const saved = await trpcMutate<WorkoutLogView>(app, 'workouts.log', {
      ...key,
      date: addDays(MONDAY, 1),
      sessionTitle: 'Lifter’s title',
      durationMin: 34,
      notes: 'Session took place a day late',
      exercises: [
        { name: bench.name, exerciseId: bench.exerciseId, sets: [{ reps: 6, kg: 40, rpe: 6 }] },
        {
          exerciseIndex: 0,
          name: bench.name,
          exerciseId: bench.exerciseId,
          sets: [
            { reps: 8, kg: 62, rpe: 8 },
            { setIndex: 0, reps: 7, kg: 60, rpe: 7 },
            { setIndex: 2, reps: 9, kg: 64 },
            { reps: 5, kg: 50 },
          ],
        },
        { name: bench.name, exerciseId: 4, sets: [{ reps: 3, kg: 30 }] },
        { exerciseIndex: 5, name: bench.name, sets: [{ setIndex: 0, reps: 4, kg: 20 }] },
      ],
    });
    const patched = await trpcMutate<WorkoutLogView>(app, 'workouts.log', {
      ...key,
      date: TODAY,
      repsEdits: [
        { exerciseIndex: 0, setIndex: 1, reps: 19, expectedReps: 8 },
        { exerciseIndex: 1, setIndex: 0, reps: 16, expectedReps: 6 },
        { exerciseIndex: 2, setIndex: 3, reps: 11, expectedReps: null },
      ],
    });
    expect(patched).toEqual({
      ...saved,
      exercises: [
        {
          ...saved.exercises[1],
          sets: [
            { setIndex: 0, reps: 7, kg: 60, rpe: 7, cadence: null },
            { setIndex: 1, reps: 19, kg: 62, rpe: 8, cadence: null },
            { setIndex: 2, reps: 9, kg: 64, cadence: null },
            { reps: 5, kg: 50, cadence: null },
          ],
        },
        {
          ...saved.exercises[0],
          exerciseIndex: 1,
          sets: [{ setIndex: 0, reps: 16, kg: 40, rpe: 6, cadence: null }],
        },
        {
          exerciseIndex: 2,
          name: bench.name,
          exerciseId: bench.exerciseId,
          sets: [{ setIndex: 3, reps: 11, kg: 0, cadence: null }],
        },
        saved.exercises[2],
        saved.exercises[3],
      ],
    });
  });

  it('updates band work on its historical basis and keeps sparse snapshots when an earlier gap is filled', async () => {
    const bandSpec = { minForceN: 100, maxForceN: 300, restLengthMm: 800, maxElongationMm: 1800 };
    const { id: equipmentId } = await trpcMutate<{ id: number }>(app, 'equipment.create', {
      kind: 'band',
      label: 'Training band',
      bandSpec,
    });
    const { plan } = await trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', BLOCK);
    const key = { planId: plan.id, weekIndex: 0, sessionIndex: 0, date: MONDAY };
    const exercise = { exerciseIndex: 0, name: 'Barbell Bench Press', exerciseId: 1 };
    const bandSet = {
      reps: 10,
      kg: 0,
      rpe: 7,
      equipment: { romMm: 300, stack: [{ equipmentId, doubled: false }] },
    };
    const saved = await trpcMutate<WorkoutLogView>(app, 'workouts.log', {
      ...key,
      sessionTitle: 'Push day',
      exercises: [
        {
          ...exercise,
          sets: [
            { ...bandSet, setIndex: 1 },
            { ...bandSet, setIndex: 3 },
          ],
        },
      ],
    });
    await trpcMutate(app, 'equipment.update', {
      id: equipmentId,
      bandSpec: { ...bandSpec, maxForceN: 500 },
    });
    const patched = await trpcMutate<WorkoutLogView>(app, 'workouts.log', {
      ...key,
      repsEdits: [{ exerciseIndex: 0, setIndex: 1, reps: 12, expectedReps: 10 }],
    });
    const [corrected, untouched] = patched.exercises[0]!.sets;
    expect(corrected).toMatchObject({ ...bandSet, setIndex: 1, reps: 12 });
    expect(corrected?.meanForceN).toBeCloseTo(130);
    expect(corrected?.volumeJ).toBeCloseTo(468);
    expect(untouched).toEqual(saved.exercises[0]?.sets[1]);

    const resaved = await trpcMutate<WorkoutLogView>(app, 'workouts.log', {
      ...key,
      sessionTitle: 'Push day',
      exercises: [
        {
          ...exercise,
          sets: [
            { ...bandSet, setIndex: 0 },
            { ...bandSet, setIndex: 1, reps: 12 },
            { ...bandSet, setIndex: 3 },
          ],
        },
      ],
    });
    expect(resaved.exercises[0]?.sets[0]?.meanForceN).toBeCloseTo(160);
    expect(resaved.exercises[0]?.sets.slice(1)).toEqual([corrected, untouched]);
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
      volumeByMuscleGroup: Array<{
        group: string;
        family: string;
        volumeKg: number;
        setCount: number;
      }>;
      volumeByFamily: Array<{ family: string; volumeKg: number; setCount: number }>;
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
    //
    // The three coarse-tagged rows carry even shares from migration 0012:
    // bench lists delts at 1/3 each, ohp at 1/3 each, lateral at 1/3 each.
    //   chest        = 2400                                  = 2400
    //   triceps      = 2400 + 960                            = 3360
    //   front-delts  = 2400/3 + 960/3 + 360/3                = 1240
    //   side-delts   = same                                  = 1240
    //   rear-delts   = same                                  = 1240
    //   shoulders family = 1240 + 1240 + 1240               = 3720  (old coarse total)
    //   quads        = 3600 + 4320                           = 7920
    //   glutes       = 3600 + 2880 + 4320                    = 10800
    //   core         = 3600 (squat lists core)               = 3600
    //   hamstrings   = 2880 (rdl)                            = 2880
    //   back         = 2880 (rdl) + 0 (pull-up)              = 2880
    //   biceps       = 0 (pull-up has no tonnage)             = 0
    //   legs family  = 7920 + 10800 + 2880                   = 21600
    //   arms family  = 3360 + 0                              = 3360
    const vol = new Map(stats.volumeByMuscleGroup.map((v) => [v.group, v.volumeKg]));
    expect(vol.get('chest')).toBe(2_400);
    expect(vol.get('triceps')).toBe(3_360);
    expect(vol.get('front-delts')).toBe(1_240);
    expect(vol.get('side-delts')).toBe(1_240);
    expect(vol.get('rear-delts')).toBe(1_240);
    expect(vol.get('quads')).toBe(7_920);
    expect(vol.get('glutes')).toBe(10_800);
    expect(vol.get('core')).toBe(3_600);
    expect(vol.get('hamstrings')).toBe(2_880);
    expect(vol.get('back')).toBe(2_880);
    expect(vol.get('biceps')).toBe(0);
    // the coarse tag no longer exists anywhere in the report
    expect(vol.has('shoulders')).toBe(false);
    // …but the family total is exactly the old coarse number
    const families = new Map(stats.volumeByFamily.map((row) => [row.family, row.volumeKg]));
    expect(families.get('shoulders')).toBe(3_720);
    expect(families.get('chest')).toBe(2_400);
    expect(families.get('arms')).toBe(3_360);
    expect(families.get('core')).toBe(3_600);
    expect(families.get('back')).toBe(2_880);
    expect(families.get('legs')).toBe(21_600);

    // set counts follow the same shares: 4 bench + 3 ohp + 3 lateral sets
    // spread 1/3 each across the delts = 10/3, triceps stays 4 + 3
    const sets = new Map(stats.volumeByMuscleGroup.map((v) => [v.group, v.setCount]));
    expect(sets.get('triceps')).toBe(7);
    expect(sets.get('front-delts')).toBeCloseTo(10 / 3, 10);
    expect(sets.get('side-delts')).toBeCloseTo(10 / 3, 10);
    expect(sets.get('rear-delts')).toBeCloseTo(10 / 3, 10);

    // sorted descending: glutes first among fine tags, legs first among families
    expect(stats.volumeByMuscleGroup[0]?.group).toBe('glutes');
    expect(stats.volumeByFamily[0]?.family).toBe('legs');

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

  it('a fine-only Harambe log rolls its legs buckets up exactly', async () => {
    // Back Squat is a seeded 51-movement row: quads, glutes, hamstrings, no
    // legacy shares. One 5×100 set = 500 kg tonnage into each fine bucket.
    logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Harambe day',
      exercises: [{ name: 'Back Squat', sets: [{ reps: 5, kg: 100 }] }],
      durationMin: null,
      notes: null,
    });

    const stats = await trpcQuery<{
      volumeByMuscleGroup: Array<{
        group: string;
        family: string;
        volumeKg: number;
        setCount: number;
      }>;
      volumeByFamily: Array<{ family: string; volumeKg: number; setCount: number }>;
    }>(app, 'workouts.stats', { days: 90 });

    const fine = new Map(stats.volumeByMuscleGroup.map((row) => [row.group, row]));
    expect(fine.get('quads')?.volumeKg).toBe(500);
    expect(fine.get('glutes')?.volumeKg).toBe(500);
    expect(fine.get('hamstrings')?.volumeKg).toBe(500);
    expect(fine.get('quads')?.family).toBe('legs');

    const legs = stats.volumeByFamily.find((row) => row.family === 'legs');
    expect(legs?.volumeKg).toBe(1_500);
    expect(legs?.setCount).toBe(3);

    // the invariant: every family total is exactly its fine rows' sum
    for (const family of stats.volumeByFamily) {
      const fineRows = stats.volumeByMuscleGroup.filter((row) => row.family === family.family);
      expect(family.volumeKg).toBeCloseTo(
        fineRows.reduce((sum, row) => sum + row.volumeKg, 0),
        12,
      );
      expect(family.setCount).toBeCloseTo(
        fineRows.reduce((sum, row) => sum + row.setCount, 0),
        12,
      );
    }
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

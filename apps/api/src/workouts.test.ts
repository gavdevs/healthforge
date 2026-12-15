// P3 workout-surface integration tests (tRPC tier): the plan lifecycle, the plan
// view's done-keys, and the weekly summary's workouts block — the same service
// functions the MCP tools call.
//
// W12 retired the JSON archive's surface (`workouts.log`, `logs`, `stats`,
// `comparable`, `lastExercise`, `exerciseHistory`) together with the old
// `/workouts/log` page, so nothing here logs through the archive any more: a
// finished session is a `complete` row in the session tree, opened and closed
// through the write path every surface uses (`workouts.sessions.*`). The last test
// in this file is the fence that keeps the retired procedures retired.

import type { ActiveWorkoutView } from '@healthforge/shared/schemas';
import { addDays, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';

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
  rationale: 'tRPC verify — a session closes against this block.',
};

interface OpenedSession {
  ref: string;
  version: number;
}

/**
 * Finish one planned slot the way a surface does: open the session by a
 * client-minted ref (the server copies the plan's own prescription), then close
 * it. `workouts.active` has to read the slot done from that row alone — the
 * archive is no longer consulted for a receipt.
 */
async function finishSlot(
  app: Hono,
  planId: number,
  slot: { weekIndex: number; sessionIndex: number; date: string; title: string },
): Promise<OpenedSession> {
  const ref = `${planId}-${slot.weekIndex}${slot.sessionIndex}`.padEnd(32, 'a');
  const opened = await trpcMutate<OpenedSession>(app, 'workouts.sessions.open', {
    ref,
    date: slot.date,
    title: slot.title,
    plan: { planId, weekIndex: slot.weekIndex, sessionIndex: slot.sessionIndex },
  });
  await trpcMutate(app, 'workouts.sessions.close', {
    ref: opened.ref,
    version: opened.version,
    feltRpe: 7,
  });
  return opened;
}

describe('P3 workout surface (tRPC)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db);
  });

  it('active view: push → current week dated, and the session tree decides done', async () => {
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
      }>;
    }>(app, 'workouts.active');
    expect(active.plan?.id).toBe(plan.id);
    expect(active.plan?.rationale).toContain('a session closes');
    expect(active.completion).toEqual({ weekIndex: 0, planned: 2, done: 0, pct: 0 });
    expect(active.sessions).toHaveLength(2);
    // both sessions are in the past → both due, none finished
    expect(active.sessions.every((s) => s.due && !s.done)).toBe(true);
    expect(active.sessions[0]?.exercises[0]).toMatchObject({
      name: 'Barbell Bench Press',
      sets: 4,
      repTarget: '8-10',
      rpeTarget: 8,
    });

    await finishSlot(app, plan.id, {
      weekIndex: 0,
      sessionIndex: 0,
      date: MONDAY,
      title: 'Push day',
    });

    const after = await trpcQuery<{
      completion: { weekIndex: number | null; planned: number; done: number; pct: number | null };
      sessions: Array<{ sessionIndex: number; done: boolean }>;
    }>(app, 'workouts.active');
    expect(after.completion).toEqual({ weekIndex: 0, planned: 2, done: 1, pct: 50 });
    expect(after.sessions.map((s) => s.done)).toEqual([true, false]);
    // the plan view carries no receipt since W12 — History owns the session tree
    expect(Object.keys(after.sessions[0] ?? {})).not.toContain('log');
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
    // A push invents no role, so an older plan that never stated one reads back
    // exactly as it was sent — and a stated main is not dropped.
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
    await finishSlot(app, plan.id, {
      weekIndex: 0,
      sessionIndex: 0,
      date: addDays(TODAY, -5),
      title: 'Push day',
    });
    const current = await trpcQuery<ActiveWorkoutView>(app, 'workouts.active');
    const all = await trpcQuery<ActiveWorkoutView>(app, 'workouts.active', { allSessions: true });

    expect(current.completion).toEqual({ weekIndex: 1, planned: 1, done: 0, pct: 0 });
    expect(all.completion).toEqual(current.completion);
    expect(all.sessions.filter((session) => session.weekIndex === 1)).toEqual(current.sessions);
    expect(
      all.sessions.map(({ weekIndex, sessionIndex, date, due, isToday, done }) => [
        weekIndex,
        sessionIndex,
        date,
        due,
        isToday,
        done,
      ]),
    ).toEqual([
      [0, 0, addDays(TODAY, -5), true, false, true],
      [1, 0, TODAY, true, true, false],
      [1, 1, addDays(TODAY, 4), false, false, false],
      [2, 0, addDays(TODAY, 10), false, false, false],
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
    // 2 of the 4 due sessions finished → 50%
    await finishSlot(app, plan.id, {
      weekIndex: 0,
      sessionIndex: 0,
      date: MONDAY,
      title: 'Push day',
    });
    await finishSlot(app, plan.id, {
      weekIndex: 0,
      sessionIndex: 1,
      date: addDays(MONDAY, 2),
      title: 'Pull day',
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

  it('serves the plan lifecycle and the session tree, and nothing of the archive', async () => {
    // The retirement fence (W12): a path back to a JSON log would be a second
    // read/write path over `workout_logs`, and the page that used one is gone.
    const retired = ['log', 'logs', 'stats', 'comparable', 'lastExercise', 'exerciseHistory'];
    for (const path of retired) {
      const res = await app.request(`/trpc/workouts.${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(res.status, `workouts.${path} is retired`).toBe(404);
    }
    const active = await app.request('/trpc/workouts.active');
    expect(active.status, 'workouts.active is mounted').toBe(200);
    const tree = await app.request('/trpc/workoutSessions.today');
    expect(tree.status, 'the session-tree reads are mounted').toBe(200);
  });
});

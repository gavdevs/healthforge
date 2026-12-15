// The effort calibration read (rebuild §5 History, W8) — TDD for the card's
// acceptance line: **missing = —; Δ labelled calibration; no grade**.
//
// At this level "missing" means null, and each test below is a different way an
// input can be absent: no felt rating, no performed rep, no linked health
// session, no usable HR basis, no device export. The rule is the same in every
// case — null, never a 0 — because a zero is a measurement and these are not.
//
// The second rule these tests fence: **felt is only ever the owner's rating.**
// A session with sets but no rating has a strength estimate and a null felt
// column; it does not inherit a felt number from its per-set RIR, which would
// make Δ zero by construction.
//
// The fixture writes the normalized tables directly (as the W3 read tests do):
// these are reads, and a read test must be able to construct states the writer
// refuses to produce.

import type { WorkoutEffortView } from '@healthforge/shared/schemas';
import { addDays, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createDb, type Db, migrateDb } from '../../db/client';
import {
  healthSessions,
  workoutSessionExercises,
  workoutSessions,
  workoutSets,
} from '../../db/schema';
import { effortCalibration } from './effort-reads';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

const TODAY = todayKey();
const day = (offset: number) => addDays(TODAY, offset);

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

interface SessionOverrides {
  date?: string;
  title?: string;
  status?: string;
  feltRpe?: number | null;
  healthSessionId?: number | null;
  legacyLogId?: number | null;
}

function session(db: Db, overrides: SessionOverrides = {}): number {
  refSequence += 1;
  return must(
    db
      .insert(workoutSessions)
      .values({
        ref: `effort-ref-${refSequence}`,
        date: TODAY,
        title: 'Upper A',
        status: 'complete',
        ...overrides,
      })
      .returning({ id: workoutSessions.id })
      .all()[0],
    'session',
  ).id;
}

/** One exercise slot plus its sets, in position order. */
function slot(
  db: Db,
  sessionId: number,
  sets: ReadonlyArray<{
    reps?: number | null;
    rir?: number | null;
    rpe?: number | null;
    state?: string;
  }>,
): void {
  const exerciseId = must(
    db
      .insert(workoutSessionExercises)
      .values({ sessionId, position: 0, name: 'Z Press' })
      .returning({ id: workoutSessionExercises.id })
      .all()[0],
    'exercise',
  ).id;
  sets.forEach((set, position) => {
    db.insert(workoutSets)
      .values({
        sessionExerciseId: exerciseId,
        position,
        state: set.state ?? 'logged',
        reps: set.reps ?? null,
        rir: set.rir ?? null,
        rpe: set.rpe ?? null,
      })
      .run();
  });
}

interface HealthOverrides {
  startAt?: Date;
  endAt?: Date;
  avgHr?: number | null;
  maxHr?: number | null;
  restingHr?: number | null;
  strain?: number | null;
  zoneMinutes?: number[] | null;
}

/** One archived health session — the source of the HR half and the strain. */
function health(db: Db, overrides: HealthOverrides = {}): number {
  return must(
    db
      .insert(healthSessions)
      .values({
        source: 'edge',
        startAt: overrides.startAt ?? new Date('2026-12-02T17:00:00Z'),
        endAt: overrides.endAt ?? new Date('2026-12-02T17:42:00Z'),
        avgHr: overrides.avgHr ?? null,
        maxHr: overrides.maxHr ?? null,
        restingHr: overrides.restingHr ?? null,
        strain: overrides.strain ?? null,
        zoneMinutes: overrides.zoneMinutes ?? null,
      })
      .returning({ id: healthSessions.id })
      .all()[0],
    'health session',
  ).id;
}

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

/** Eight reps at 2 in reserve = 6.4 effective reps = 16.0 on the 0–100 scale. */
const EIGHT_AT_TWO_RIR = [{ reps: 8, rir: 2 }];

describe('workoutSessions.effort', () => {
  let db: Db;

  beforeEach(() => {
    db = freshDb();
  });

  it('answers an empty window on a fresh profile — no rows, no invented zero', () => {
    const view = effortCalibration(db);
    expect(view.days).toBe(28);
    expect(view.rows).toEqual([]);
  });

  it('puts felt and the strength estimate on separate columns and signs the delta', () => {
    const id = session(db, { feltRpe: 7 });
    slot(db, id, EIGHT_AT_TWO_RIR);

    const [row] = effortCalibration(db).rows;
    expect(row).toMatchObject({
      title: 'Upper A',
      date: TODAY,
      felt: 7,
      strength: 16,
      hr: null,
      strain: null,
      // felt 7.0 against a strength estimate of 16 → 1.6 on the same scale
      delta: 5.4,
    });
  });

  it('dashes felt and the delta when the close question was skipped', () => {
    const id = session(db, { feltRpe: null });
    slot(db, id, EIGHT_AT_TWO_RIR);

    const [row] = effortCalibration(db).rows;
    expect(row?.felt).toBeNull();
    expect(row?.delta).toBeNull();
    // the measured half is still there: skipping the question costs nothing
    expect(row?.strength).toBe(16);
  });

  it('has no strength number — and therefore no delta — when no rep was performed', () => {
    const id = session(db, { feltRpe: 6 });
    slot(db, id, [
      { state: 'pending', reps: null },
      { state: 'skipped', reps: null },
    ]);

    const [row] = effortCalibration(db).rows;
    expect(row?.felt).toBe(6);
    expect(row?.strength).toBeNull();
    expect(row?.delta).toBeNull();
  });

  it('reads the HR half from the linked health session and copies strain verbatim', () => {
    const healthId = health(db, {
      avgHr: 140,
      maxHr: 180,
      restingHr: 50,
      strain: 12.4,
      startAt: new Date(`${TODAY}T17:00:00Z`),
      endAt: new Date(`${TODAY}T17:42:00Z`),
    });
    const id = session(db, { feltRpe: 7, healthSessionId: healthId });
    slot(db, id, EIGHT_AT_TWO_RIR);

    const [row] = effortCalibration(db).rows;
    // 42 min × (140 − 50) / (180 − 50) = 29.08 TRIMP against a 60 target
    expect(row?.hr).toBe(48.5);
    // the device's own 0–21 scale, never rescaled onto the 0–100 index
    expect(row?.strain).toBe(12.4);
    expect(row?.delta).toBe(5.4);
  });

  it('dashes the HR half when the health session has no usable basis', () => {
    const healthId = health(db, { avgHr: 140, maxHr: 120, restingHr: 120 });
    const id = session(db, { feltRpe: 7, healthSessionId: healthId });
    slot(db, id, EIGHT_AT_TWO_RIR);

    expect(effortCalibration(db).rows[0]?.hr).toBeNull();
  });

  it('dashes the HR half when no health session is linked at all', () => {
    const id = session(db, { feltRpe: 7, healthSessionId: null });
    slot(db, id, EIGHT_AT_TWO_RIR);

    const [row] = effortCalibration(db).rows;
    expect(row?.hr).toBeNull();
    expect(row?.strain).toBeNull();
  });

  it('leaves a migrated session’s felt column a dash — the archive never carried one', () => {
    const id = session(db, { feltRpe: null, legacyLogId: 4 });
    slot(db, id, EIGHT_AT_TWO_RIR);

    const [row] = effortCalibration(db).rows;
    expect(row?.felt).toBeNull();
    expect(row?.delta).toBeNull();
    expect(row?.strength).toBe(16);
  });

  it('excludes an open session, an abandoned one, and anything outside the window', () => {
    const open = session(db, { status: 'active', feltRpe: 8 });
    slot(db, open, EIGHT_AT_TWO_RIR);
    const paused = session(db, { status: 'paused', feltRpe: 8 });
    slot(db, paused, EIGHT_AT_TWO_RIR);
    const abandoned = session(db, { status: 'abandoned', feltRpe: 8 });
    slot(db, abandoned, EIGHT_AT_TWO_RIR);
    const old = session(db, { date: day(-40), feltRpe: 8 });
    slot(db, old, EIGHT_AT_TWO_RIR);
    const inWindow = session(db, { date: day(-1), feltRpe: 5 });
    slot(db, inWindow, EIGHT_AT_TWO_RIR);

    const view = effortCalibration(db);
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]?.date).toBe(day(-1));
  });

  it('honours a narrower window when the caller asks for one', () => {
    const older = session(db, { date: day(-10), feltRpe: 5 });
    slot(db, older, EIGHT_AT_TWO_RIR);
    const newest = session(db, { date: day(-1), feltRpe: 6 });
    slot(db, newest, EIGHT_AT_TWO_RIR);

    expect(effortCalibration(db, { days: 7 }).rows.map((row) => row.date)).toEqual([day(-1)]);
    // newest first, always — the delta line reads the same rows backwards
    expect(effortCalibration(db).rows.map((row) => row.date)).toEqual([day(-1), day(-10)]);
  });

  it('reads a per-set RPE as reserve, so a migrated set keeps its hardness', () => {
    // no RIR recorded, RPE 8 → RIR 2 by the standard equivalence
    const id = session(db, { feltRpe: 7 });
    slot(db, id, [{ reps: 8, rpe: 8 }]);

    expect(effortCalibration(db).rows[0]?.strength).toBe(16);
  });

  it('serves the same view over tRPC, and rejects a window beyond the cap', async () => {
    const id = session(db, { feltRpe: 7 });
    slot(db, id, EIGHT_AT_TWO_RIR);
    const app = buildApp(db);

    const view = await trpcQuery<WorkoutEffortView>(app, 'workoutSessions.effort');
    expect(view.days).toBe(28);
    expect(view.rows[0]?.delta).toBe(5.4);

    const res = await app.request(
      `/trpc/workoutSessions.effort?input=${encodeURIComponent(JSON.stringify({ days: 365 }))}`,
    );
    expect(res.status).toBe(400);
  });
});

// Health Connect archive integration tests (plan §6C/§6D.1): idempotent
// ingest, one-query matching (including ambiguous refusals), the explicit
// link, the effort read paths, and the tRPC mount as `hc`.

import type { HealthIngestInput, HealthSessionView } from '@healthforge/shared/schemas';
import { addDays, type ComparisonRow, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { workoutLogs } from './db/schema';
import {
  compare,
  ingestSessions,
  linkSession,
  listSessions,
  sessionEffort,
} from './features/health/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const SOURCE = 'light_phone_hc';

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
  expect(res.ok).toBe(true);
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

function insertLog(
  db: Db,
  row: {
    date: string;
    exercises?: Array<{
      name: string;
      sets: Array<{ reps: number; kg: number; rpe?: number }>;
    }>;
    durationMin?: number | null;
  },
): number {
  return db
    .insert(workoutLogs)
    .values({
      date: row.date,
      sessionTitle: 'Session',
      exercises: row.exercises ?? [],
      durationMin: row.durationMin ?? null,
    })
    .returning({ id: workoutLogs.id })
    .get().id;
}

function ingest(
  db: Db,
  session: Omit<HealthIngestInput['sessions'][number], 'source'> & { source?: string },
) {
  return ingestSessions(db, {
    source: SOURCE,
    sessions: [{ source: SOURCE, ...session }],
  });
}

/** A local-time instant on a YYYY-MM-DD day. */
function localAt(date: string, minutes: number): number {
  return new Date(`${date}T00:00:00`).getTime() + minutes * 60_000;
}

const TODAY = todayKey();

describe('health session archive', () => {
  let db: Db;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });

  it('ingests one payload idempotently: replay updates, never duplicates', () => {
    const start = localAt('2026-12-10', 9 * 60);
    const payload: HealthIngestInput = {
      source: SOURCE,
      sessions: [{ source: SOURCE, startAt: start, endAt: start + 30 * 60_000, avgHr: 130 }],
    };

    expect(ingestSessions(db, payload)).toMatchObject({
      received: 1,
      inserted: 1,
      updated: 0,
    });
    expect(ingestSessions(db, payload)).toMatchObject({
      received: 1,
      inserted: 0,
      updated: 1,
    });
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS c FROM health_sessions').get() as { c: number }).c,
    ).toBe(1);

    // a changed measurement refreshes the same row; still exactly one row
    const changed: HealthIngestInput = {
      source: SOURCE,
      sessions: [{ source: SOURCE, startAt: start, endAt: start + 30 * 60_000, avgHr: 140 }],
    };
    expect(ingestSessions(db, changed)).toMatchObject({ inserted: 0, updated: 1 });
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS c FROM health_sessions').get() as { c: number }).c,
    ).toBe(1);
    expect(
      (
        db.$client.prepare('SELECT avg_hr FROM health_sessions').get() as {
          avg_hr: number;
        }
      ).avg_hr,
    ).toBe(140);
  });

  it('matches a 10-minute session inside a 60-minute log on the same local date', () => {
    const logId = insertLog(db, { date: '2026-12-10', durationMin: 60 });
    const start = localAt('2026-12-10', 9 * 60);
    const result = ingest(db, {
      startAt: start,
      endAt: start + 10 * 60_000,
      avgHr: 120,
    });
    expect(result.matched).toBe(1);
    expect(result.ambiguous).toBe(0);

    // fraction = overlap 10 min / min(session 10 min, log 60 min) = 1
    const linked = db.$client
      .prepare('SELECT health_session_id FROM workout_logs WHERE id = ?')
      .get(logId) as { health_session_id: number | null };
    expect(linked.health_session_id).not.toBeNull();
  });

  it('does not match a session on a different date', () => {
    const logId = insertLog(db, { date: '2026-12-12', durationMin: 60 });
    const start = localAt('2026-12-10', 9 * 60);
    const result = ingest(db, {
      startAt: start,
      endAt: start + 10 * 60_000,
      avgHr: 120,
    });
    expect(result.matched).toBe(0);
    expect(result.ambiguous).toBe(0);
    // a session with no candidate log at all is an honest miss, not a silence
    expect(result.unmatched).toBe(1);

    const linked = db.$client
      .prepare('SELECT health_session_id FROM workout_logs WHERE id = ?')
      .get(logId) as { health_session_id: number | null };
    expect(linked.health_session_id).toBeNull();
  });

  it('never auto-assigns an ambiguous session: two passing logs stay unlinked', () => {
    const first = insertLog(db, { date: '2026-12-10', durationMin: 60 });
    const second = insertLog(db, { date: '2026-12-10', durationMin: 60 });
    const start = localAt('2026-12-10', 9 * 60);
    const result = ingest(db, {
      startAt: start,
      endAt: start + 10 * 60_000,
      avgHr: 120,
    });
    expect(result.matched).toBe(0);
    expect(result.ambiguous).toBe(1);

    const links = db.$client
      .prepare('SELECT id, health_session_id FROM workout_logs ORDER BY id')
      .all() as Array<{ id: number; health_session_id: number | null }>;
    expect(links.map((row) => row.id)).toEqual([first, second]);
    expect(links.every((row) => row.health_session_id === null)).toBe(true);
  });

  it('never re-links a log that already belongs to another session', () => {
    const logId = insertLog(db, { date: '2026-12-10', durationMin: 60 });
    const start = localAt('2026-12-10', 9 * 60);
    const first = ingest(db, {
      startAt: start,
      endAt: start + 10 * 60_000,
      avgHr: 120,
    });
    expect(first.matched).toBe(1);
    const firstSession = (
      db.$client.prepare('SELECT id FROM health_sessions').get() as { id: number }
    ).id;

    const second = ingest(db, {
      startAt: start + 20 * 60_000,
      endAt: start + 30 * 60_000,
      avgHr: 125,
    });
    expect(second.matched).toBe(0);

    // an explicit move is refused without replace, and the original stays
    expect(() =>
      linkSession(db, {
        sessionId: (
          db.$client.prepare('SELECT id FROM health_sessions ORDER BY id DESC LIMIT 1').get() as {
            id: number;
          }
        ).id,
        logId,
      }),
    ).toThrow(/already linked/);
    const linked = db.$client
      .prepare('SELECT health_session_id FROM workout_logs WHERE id = ?')
      .get(logId) as { health_session_id: number | null };
    expect(linked.health_session_id).toBe(firstSession);
  });

  it('reads the linked HR view, the strength-only view, and null for a missing log', () => {
    const linkedLog = insertLog(db, {
      date: '2026-12-10',
      durationMin: 20,
      exercises: [
        {
          name: 'Squat',
          sets: [
            { reps: 10, kg: 0, rpe: 8 },
            { reps: 8, kg: 0, rpe: 9 },
          ],
        },
      ],
    });
    const start = localAt('2026-12-10', 9 * 60);
    const result = ingest(db, {
      startAt: start,
      endAt: start + 20 * 60_000,
      avgHr: 140,
      restingHr: 60,
      maxHr: 180,
    });
    expect(result.matched).toBe(1);
    const sessionId = (db.$client.prepare('SELECT id FROM health_sessions').get() as { id: number })
      .id;

    // strengthLoad = 10 × (1 − 2/10) + 8 × (1 − 1/10) = 8 + 7.2 = 15.2
    // hrLoad = 20 × (140 − 60)/(180 − 60) = 20 × 80/120 = 40/3
    // index = round1(100 × (0.6×15.2/40 + 0.4×(40/3)/60)) = 31.7
    const linked = sessionEffort(db, linkedLog);
    expect(linked?.healthSessionId).toBe(sessionId);
    expect(linked?.effort.strengthLoad).toBe(15.2);
    expect(linked?.effort.hrLoad).toBe(40 / 3);
    expect(linked?.effort.index).toBe(31.7);
    expect(linked?.effort.basis).toBe('full');

    // unlinked: 10 reps × (1 − 2/10) = 8 → 100 × 8/40 = 20
    const strengthLog = insertLog(db, {
      date: '2026-12-11',
      exercises: [{ name: 'Bench', sets: [{ reps: 10, kg: 0, rpe: 8 }] }],
    });
    const strength = sessionEffort(db, strengthLog);
    expect(strength).toEqual({
      logId: strengthLog,
      healthSessionId: null,
      effort: { strengthLoad: 8, hrLoad: null, index: 20, basis: 'strength_only' },
    });
    expect(sessionEffort(db, 999_999)).toBeNull();
  });

  it('compares felt, measured strength/HR, and device strain without rescaling', () => {
    const day0 = TODAY;
    const day1 = addDays(TODAY, -1);
    const day2 = addDays(TODAY, -2);

    const hrLog = insertLog(db, {
      date: day0,
      durationMin: 20,
      exercises: [{ name: 'Squat', sets: [{ reps: 10, kg: 0, rpe: 8 }] }],
    });
    insertLog(db, {
      date: day1,
      exercises: [{ name: 'Bench', sets: [{ reps: 20, kg: 0, rpe: 10 }] }],
    });
    // no sets and no RPE anywhere: felt is honestly null, not 0
    insertLog(db, { date: day2, exercises: [] });

    const start = localAt(day0, 9 * 60);
    const result = ingest(db, {
      startAt: start,
      endAt: start + 20 * 60_000,
      avgHr: 140,
      restingHr: 60,
      maxHr: 180,
      strain: 17.4,
    });
    expect(result.matched).toBe(1);

    const rows = compare(db, { days: 28 });
    expect(rows.map((row) => row.date)).toEqual([day0, day1, day2]);

    // measuredHr = round1(100 × (40/3)/60) = 22.2; felt = 1 − 2/10 → 80
    // index = round1(100 × (0.6×8/40 + 0.4×(40/3)/60)) = 20.9
    expect(rows[0]).toMatchObject({
      sessionId: hrLog,
      deviceStrain: 17.4,
      measuredHr: 22.2,
      felt: 80,
      index: 20.9,
      delta: 59.1,
    });

    // strength-only row: 20 reps × 1 → measuredStrength 50, index 50, felt 100
    expect(rows[1]).toMatchObject({
      deviceStrain: null,
      measuredStrength: 50,
      measuredHr: null,
      felt: 100,
      index: 50,
      delta: 50,
    });

    // the empty row: no fabricated 0 in felt or delta
    expect(rows[2]).toMatchObject({
      deviceStrain: null,
      measuredStrength: 0,
      measuredHr: null,
      felt: null,
      index: 0,
      delta: null,
    });
  });

  it('lists the archive with the linked log id in one query', () => {
    const logId = insertLog(db, { date: '2026-12-10', durationMin: 60 });
    const start = localAt('2026-12-10', 9 * 60);
    ingest(db, { startAt: start, endAt: start + 10 * 60_000, avgHr: 120 });

    const sessions = listSessions(db, { days: 365, limit: 10 });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      source: SOURCE,
      startAt: start,
      logId,
    });
  });

  it('mounts as hc: ingest → list → effort → compare through the app router', async () => {
    const app = buildApp(db);
    const day = TODAY;
    const logId = insertLog(db, { date: day, durationMin: 20 });
    const start = localAt(day, 9 * 60);

    const ingested = await trpcMutate<{ received: number; matched: number }>(app, 'hc.ingest', {
      source: SOURCE,
      sessions: [
        {
          startAt: new Date(start).toISOString(),
          endAt: new Date(start + 20 * 60_000).toISOString(),
          avgHr: 130,
          restingHr: 60,
          maxHr: 180,
        },
      ],
    });
    expect(ingested).toMatchObject({ received: 1, matched: 1 });

    const sessions = await trpcQuery<HealthSessionView[]>(app, 'hc.list', { days: 365 });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.logId).toBe(logId);

    const effort = await trpcQuery<{ healthSessionId: number | null; basis: string }>(
      app,
      'hc.effort',
      { logId },
    );
    expect(effort.healthSessionId).not.toBeNull();

    const rows = await trpcQuery<ComparisonRow[]>(app, 'hc.compare', { days: 28 });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sessionId).toBe(logId);

    const missing = await app.request(
      `/trpc/hc.effort?input=${encodeURIComponent(JSON.stringify({ logId: 999_999 }))}`,
    );
    expect(missing.status).toBe(404);
  });
});

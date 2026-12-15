// Health Connect archive integration tests (plan §6C/§6D.1): idempotent
// ingest, one-query matching (including ambiguous refusals), the explicit
// link, the effort read paths, and the tRPC mount as `hc`.
//
// The link's home is the session tree (0019), so the second block drives the
// real workout services (`openSession` → `closeSession`) rather than raw rows:
// the fence has to prove the sessions the app actually writes are the ones a
// device recording now attaches to.

import type { HealthIngestInput, HealthSessionView } from '@healthforge/shared/schemas';
import { addDays, type ComparisonRow, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { LEGACY_REF_PREFIX, migrateWorkoutLogs } from './db/migrate-workout-logs';
import { workoutLogs } from './db/schema';
import {
  compare,
  ingestSessions,
  linkSession,
  listSessions,
  matchSessions,
  sessionEffort,
} from './features/health/service';
import { abandonSession, closeSession, openSession } from './features/workouts/sessions';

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
  const id = db
    .insert(workoutLogs)
    .values({
      date: row.date,
      sessionTitle: 'Session',
      exercises: row.exercises ?? [],
      durationMin: row.durationMin ?? null,
    })
    .returning({ id: workoutLogs.id })
    .get().id;
  // the boot backfill (§8.5) turns every archive row into a session, and since W10
  // the session tree is the only thing that writes — a fixture that stops at
  // `workout_logs` describes a database the app never produces, and matching would
  // honestly find nothing to link to.
  migrateWorkoutLogs(db);
  return id;
}

/** The recording the session made from `logId` holds, if any. */
function linkedRecording(db: Db, logId: number): number | null {
  const row = db.$client
    .prepare('SELECT health_session_id FROM workout_sessions WHERE legacy_log_id = ?')
    .get(logId) as { health_session_id: number | null } | undefined;
  return row?.health_session_id ?? null;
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

  it('matches a 10-minute recording inside a 60-minute session on the same local date', () => {
    const logId = insertLog(db, { date: '2026-12-10', durationMin: 60 });
    const start = localAt('2026-12-10', 9 * 60);
    const result = ingest(db, {
      startAt: start,
      endAt: start + 10 * 60_000,
      avgHr: 120,
    });
    expect(result.matched).toBe(1);
    expect(result.ambiguous).toBe(0);

    // fraction = overlap 10 min / min(recording 10 min, session 60 min) = 1
    expect(linkedRecording(db, logId)).not.toBeNull();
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
    // a recording with no candidate session at all is an honest miss, not a silence
    expect(result.unmatched).toBe(1);
    expect(linkedRecording(db, logId)).toBeNull();
  });

  it('never auto-assigns an ambiguous recording: two passing sessions stay unlinked', () => {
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
      .prepare(
        'SELECT legacy_log_id, health_session_id FROM workout_sessions ORDER BY legacy_log_id',
      )
      .all() as Array<{ legacy_log_id: number | null; health_session_id: number | null }>;
    expect(links.map((row) => row.legacy_log_id)).toEqual([first, second]);
    expect(links.every((row) => row.health_session_id === null)).toBe(true);
  });

  it('never re-links a session that already holds another recording', () => {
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
    expect(linkedRecording(db, logId)).toBe(firstSession);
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
      // the unlinked log still has its session row; it simply holds no recording
      workoutSessionRef: `${LEGACY_REF_PREFIX}${strengthLog}`,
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
      workoutSessionRef: `${LEGACY_REF_PREFIX}${logId}`,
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

/**
 * The link's home is `workout_sessions.health_session_id` (0019). Everything here
 * drives the real workout services, so what is being linked is the session the app
 * writes — not a fixture shaped like one.
 */
describe('health session link on the session tree', () => {
  let db: Db;
  const DAY = '2026-12-10';

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
  });

  interface StoredSession {
    id: number;
    ref: string;
    status: string;
    health_session_id: number | null;
    legacy_log_id: number | null;
  }

  function sessionRow(ref: string): StoredSession | undefined {
    return db.$client
      .prepare(
        'SELECT id, ref, status, health_session_id, legacy_log_id FROM workout_sessions WHERE ref = ?',
      )
      .get(ref) as StoredSession | undefined;
  }

  /** A finished session on the tree: open → close, the W10 write path. */
  function logSession(opts: {
    ref: string;
    date?: string;
    atMinute?: number;
    durationMin?: number;
  }): StoredSession {
    const date = opts.date ?? DAY;
    const opened = openSession(db, {
      ref: opts.ref,
      date,
      title: 'Upper A',
      startedAt: localAt(date, opts.atMinute ?? 9 * 60),
    });
    closeSession(db, {
      ref: opts.ref,
      version: opened.version,
      durationMin: opts.durationMin ?? 45,
    });
    return sessionRow(opts.ref) as StoredSession;
  }

  /** An archived recording with no matching run — the phone's upload shape. */
  function insertRecording(date: string, atMinute: number, minutes = 20): number {
    const start = localAt(date, atMinute);
    const now = Date.now();
    // a complete HR triple: resting/max are what turn the measured half into a
    // real `hrLoad`, so `basis: 'full'` is proof the link resolved rather than luck
    return Number(
      db.$client
        .prepare(
          `INSERT INTO health_sessions (profile_id, source, start_at, end_at, avg_hr, resting_hr, max_hr, created_at, updated_at)
           VALUES (1, ?, ?, ?, 140, 60, 180, ?, ?)`,
        )
        .run(SOURCE, start, start + minutes * 60_000, now, now).lastInsertRowid,
    );
  }

  it('links a recording ingested after W10 to the session that did the work', () => {
    const session = logSession({ ref: 'a1b2c3', durationMin: 45 });
    const start = localAt(DAY, 9 * 60 + 10);

    const result = ingest(db, { startAt: start, endAt: start + 30 * 60_000, avgHr: 132 });
    expect(result).toMatchObject({ matched: 1, ambiguous: 0, unmatched: 0 });

    // the link is on the session, and the archive is untouched: nothing has
    // written workout_logs since W10, so a link that lands there is a dead link
    expect(sessionRow('a1b2c3')?.health_session_id).not.toBeNull();
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS c FROM workout_logs').get() as { c: number }).c,
    ).toBe(0);

    const [listed] = listSessions(db, { days: 365, limit: 10 });
    expect(listed).toMatchObject({ workoutSessionRef: 'a1b2c3', logId: null });
    expect(listed?.id).toBe(sessionRow('a1b2c3')?.health_session_id as number);

    const recorded = db.$client
      .prepare('SELECT health_session_id FROM workout_sessions WHERE id = ?')
      .get(session.id) as { health_session_id: number };
    expect(recorded.health_session_id).toBe(listed?.id);
  });

  it('refuses a second session claiming one recording: the index is the rule', () => {
    logSession({ ref: 'dup-a' });
    logSession({ ref: 'dup-b' });
    const recording = insertRecording(DAY, 9 * 60);
    db.$client
      .prepare('UPDATE workout_sessions SET health_session_id = ? WHERE ref = ?')
      .run(recording, 'dup-a');

    // no service path can reach this: SQLite has to refuse it on its own
    expect(() =>
      db.$client
        .prepare('UPDATE workout_sessions SET health_session_id = ? WHERE ref = ?')
        .run(recording, 'dup-b'),
    ).toThrow(/UNIQUE constraint failed/);
  });

  it('leaves two same-day candidates ambiguous and reports the count', () => {
    logSession({ ref: 'two-a', atMinute: 8 * 60 });
    logSession({ ref: 'two-b', atMinute: 18 * 60 });
    const start = localAt(DAY, 9 * 60);

    const result = ingest(db, { startAt: start, endAt: start + 30 * 60_000, avgHr: 128 });
    expect(result).toMatchObject({ matched: 0, ambiguous: 1, unmatched: 0 });

    // the calendar window is the approved rule: it cannot tell the two apart, so
    // neither is guessed at (the tighter started_at/ended_at window is the owner's
    // call, not this card's)
    expect(sessionRow('two-a')?.health_session_id).toBeNull();
    expect(sessionRow('two-b')?.health_session_id).toBeNull();
  });

  it('a re-run links nothing twice and a linked session is never stolen', () => {
    logSession({ ref: 'rerun-1', durationMin: 45 });
    const start = localAt(DAY, 9 * 60);
    expect(ingest(db, { startAt: start, endAt: start + 30 * 60_000 })).toMatchObject({
      matched: 1,
    });
    const first = sessionRow('rerun-1')?.health_session_id;
    expect(first).not.toBeNull();

    // a replay of the same batch refreshes the row and matches nothing new
    expect(ingest(db, { startAt: start, endAt: start + 30 * 60_000, avgHr: 138 })).toMatchObject({
      matched: 0,
      updated: 1,
    });
    expect(sessionRow('rerun-1')?.health_session_id).toBe(first);

    // a second recording on the same day finds the session already taken
    const later = localAt(DAY, 12 * 60);
    expect(ingest(db, { startAt: later, endAt: later + 20 * 60_000 })).toMatchObject({
      matched: 0,
      unmatched: 1,
    });
    expect(sessionRow('rerun-1')?.health_session_id).toBe(first);
    expect(
      (
        db.$client
          .prepare('SELECT COUNT(*) AS c FROM workout_sessions WHERE health_session_id IS NOT NULL')
          .get() as { c: number }
      ).c,
    ).toBe(1);
  });

  it('does not link a recording to an abandoned session', () => {
    const opened = openSession(db, {
      ref: 'gone-1',
      date: DAY,
      title: 'Upper A',
      startedAt: localAt(DAY, 9 * 60),
    });
    abandonSession(db, { ref: 'gone-1', version: opened.version, confirm: true });

    const start = localAt(DAY, 9 * 60);
    expect(ingest(db, { startAt: start, endAt: start + 30 * 60_000 })).toMatchObject({
      matched: 0,
      unmatched: 1,
    });
    expect(sessionRow('gone-1')?.health_session_id).toBeNull();
  });

  it('a migrated session answers through legacy_log_id when the link is on the archive row', () => {
    // a pre-0019 link: the recording is attached to the workout_logs row, the
    // session the backfill made from it holds nothing
    const recording = insertRecording(DAY, 9 * 60);
    const start = localAt(DAY, 9 * 60);
    const logId = Number(
      db.$client
        .prepare(
          `INSERT INTO workout_logs (date, session_title, exercises, duration_min, health_session_id, created_at, updated_at)
           VALUES (?, 'Upper A', ?, 45, ?, ?, ?)`,
        )
        .run(
          DAY,
          JSON.stringify([{ name: 'Squat', sets: [{ reps: 10, kg: 0, rpe: 8 }] }]),
          recording,
          start,
          start,
        ).lastInsertRowid,
    );
    expect(migrateWorkoutLogs(db).inserted.sessions).toBe(1);
    const legacyRef = `${LEGACY_REF_PREFIX}${logId}`;
    expect(sessionRow(legacyRef)?.health_session_id).toBe(recording);
    db.$client
      .prepare('UPDATE workout_sessions SET health_session_id = NULL WHERE ref = ?')
      .run(legacyRef);

    // the read still answers — through the direction that holds it
    const [listed] = listSessions(db, { days: 365, limit: 10 });
    expect(listed).toMatchObject({ workoutSessionRef: legacyRef, logId });
    const effort = sessionEffort(db, logId);
    expect(effort).toMatchObject({ healthSessionId: recording, workoutSessionRef: legacyRef });
    expect(effort?.effort.basis).toBe('full');
    // 10 reps × (1 − 2/10) = 8 strength load; HR is measured, so the index is full
    expect(effort?.effort.strengthLoad).toBe(8);

    // and it is not linked a second time through the tree
    expect(matchSessions(db)).toMatchObject({ matched: 0 });
    expect(sessionRow(legacyRef)?.health_session_id).toBeNull();
  });

  it('links explicitly by sessionRef, moves with replace, and a logId lands on its session', () => {
    const recording = insertRecording(DAY, 9 * 60);
    const other = insertRecording(DAY, 15 * 60);
    logSession({ ref: 'link-1' });
    logSession({ ref: 'link-2' });

    expect(linkSession(db, { sessionId: recording, sessionRef: 'link-1' })).toEqual({
      sessionId: recording,
      workoutSessionRef: 'link-1',
      logId: null,
    });
    expect(sessionRow('link-1')?.health_session_id).toBe(recording);

    // a session that already holds a recording is not overwritten by silence
    expect(() => linkSession(db, { sessionId: other, sessionRef: 'link-1' })).toThrow(
      /already linked/,
    );
    // a recording that already belongs somewhere is not duplicated by silence
    expect(() => linkSession(db, { sessionId: recording, sessionRef: 'link-2' })).toThrow(
      /already linked/,
    );

    // replace MOVES the single link: it is not copied
    linkSession(db, { sessionId: other, sessionRef: 'link-1', replace: true });
    expect(sessionRow('link-1')?.health_session_id).toBe(other);
    expect(
      (
        db.$client
          .prepare('SELECT COUNT(*) AS c FROM workout_sessions WHERE health_session_id = ?')
          .get(recording) as { c: number }
      ).c,
    ).toBe(0);

    // a logId addresses the archive row, and the write lands on the session the
    // backfill made from it — the archive is history, not a second home
    const logId = insertLog(db, { date: DAY, durationMin: 45 });
    migrateWorkoutLogs(db);
    const legacyRef = `${LEGACY_REF_PREFIX}${logId}`;
    expect(linkSession(db, { sessionId: recording, logId })).toEqual({
      sessionId: recording,
      workoutSessionRef: legacyRef,
      logId,
    });
    expect(sessionRow(legacyRef)?.health_session_id).toBe(recording);
    const archive = db.$client
      .prepare('SELECT health_session_id FROM workout_logs WHERE id = ?')
      .get(logId) as { health_session_id: number | null };
    expect(archive.health_session_id).toBeNull();

    expect(() => linkSession(db, { sessionId: recording, sessionRef: 'nope' })).toThrow(
      /no session nope/,
    );
  });

  it('consolidates a pre-0019 archive-only link onto its session without needing replace', () => {
    // the shape 0019 repairs: the archive row holds the recording, the session the
    // backfill made from it holds nothing. Linking it by ref is the consolidation,
    // not a move, so it must not be refused as "already linked elsewhere".
    const logId = insertLog(db, { date: DAY, durationMin: 45 });
    const legacyRef = `${LEGACY_REF_PREFIX}${logId}`;
    const recording = insertRecording(DAY, 9 * 60);
    db.$client
      .prepare('UPDATE workout_logs SET health_session_id = ? WHERE id = ?')
      .run(recording, logId);
    expect(sessionRow(legacyRef)?.health_session_id).toBeNull();

    expect(linkSession(db, { sessionId: recording, sessionRef: legacyRef })).toEqual({
      sessionId: recording,
      workoutSessionRef: legacyRef,
      logId,
    });
    expect(sessionRow(legacyRef)?.health_session_id).toBe(recording);
  });
});

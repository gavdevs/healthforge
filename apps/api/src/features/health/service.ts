// Health Connect session archive (plan §6C): idempotent ingest, one-query
// matching against workout logs, the explicit link, and the effort read paths.
// Measured data is stored exactly as reported — a missing value stays NULL.

import type {
  HealthIngestInput,
  HealthLinkInput,
  HealthListInput,
  HealthSessionView,
} from '@healthforge/shared/schemas';
import {
  addDays,
  type ComparisonRow,
  comparisonRows,
  type EffortHr,
  type EffortSet,
  type EffortView,
  effortIndex,
  todayKey,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';

import type { Db } from '../../db/client';

const DAY_MS = 86_400_000;

interface SessionRow {
  id: number;
  source: string;
  start_at: number;
  end_at: number;
  avg_hr: number | null;
  max_hr: number | null;
  resting_hr: number | null;
  kcal: number | null;
  strain: number | null;
  zone_minutes: string | null;
  hr_samples_ref: string | null;
  raw_ref: string | null;
  log_id: number | null;
}

interface LinkedSessionRow {
  start_at: number;
  end_at: number;
  avg_hr: number | null;
  max_hr: number | null;
  resting_hr: number | null;
  zone_minutes: string | null;
  strain: number | null;
}

interface WorkoutLogRow {
  id: number;
  date: string;
  exercises: string;
  duration_min: number | null;
  health_session_id: number | null;
}

interface CandidateRow {
  session_id: number;
  start_at: number;
  end_at: number;
  /** null when the session has no unlinked log within a day: an honest miss */
  log_id: number | null;
  log_date: string | null;
  duration_min: number | null;
}

interface StoredSet {
  reps: number;
  rpe?: number | null;
  rir?: number | null;
}

interface StoredExercise {
  sets: StoredSet[];
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/**
 * The archive's zone-minute array as numbers, or null when the row has none.
 * Exported with `sessionHr` below because the rebuilt session tree's effort read
 * (W8) links a session to the same archive: one definition of "how a health
 * session becomes an HR basis", so the two surfaces cannot disagree.
 */
export function parseZoneMinutes(value: unknown): number[] | null {
  const parsed = parseJson<unknown>(value, null);
  if (!Array.isArray(parsed)) return null;
  return parsed.filter((entry): entry is number => typeof entry === 'number');
}

function effortSets(exercisesJson: unknown): EffortSet[] {
  const exercises = parseJson<StoredExercise[]>(exercisesJson, []);
  const sets: EffortSet[] = [];
  for (const exercise of exercises) {
    for (const set of exercise.sets ?? []) {
      // per-set capture (unmerged branch factory/per-set-capture) adds `rir` to
      // LoggedSet; until it lands, RIR is derived from the set's RPE with the
      // standard equivalence RIR = 10 - RPE.
      const rir = set.rir ?? (set.rpe != null ? 10 - set.rpe : null);
      sets.push({ reps: set.reps, rir });
    }
  }
  return sets;
}

/** One health session as the HR basis the effort model reads (exported for W8's read). */
export function sessionHr(
  startAt: number,
  endAt: number,
  row: { avg_hr: number | null; resting_hr: number | null; max_hr: number | null },
  zoneMinutes: number[] | null,
): EffortHr {
  return {
    durationMin: (endAt - startAt) / 60_000,
    avgHr: row.avg_hr,
    restingHr: row.resting_hr,
    maxHr: row.max_hr,
    zoneMinutes,
  };
}

function rowToSession(row: SessionRow): HealthSessionView {
  return {
    id: row.id,
    source: row.source,
    startAt: row.start_at,
    endAt: row.end_at,
    avgHr: row.avg_hr,
    maxHr: row.max_hr,
    restingHr: row.resting_hr,
    kcal: row.kcal,
    strain: row.strain,
    zoneMinutes: parseZoneMinutes(row.zone_minutes),
    hrSamplesRef: row.hr_samples_ref,
    rawRef: row.raw_ref,
    logId: row.log_id,
  };
}

/**
 * Archive one phone batch. `(source, start_at)` is the idempotency key: a
 * replay refreshes the measured columns of the same row and never touches a
 * workout log's link. Matching then runs once for the whole batch.
 */
export function ingestSessions(
  db: Db,
  payload: HealthIngestInput,
): {
  received: number;
  inserted: number;
  updated: number;
  matched: number;
  ambiguous: number;
  unmatched: number;
} {
  const now = Date.now();
  const exists = db.$client.prepare(
    'SELECT 1 AS one FROM health_sessions WHERE source = ? AND start_at = ?',
  );
  const upsert = db.$client.prepare(`
    INSERT INTO health_sessions (
      profile_id, source, start_at, end_at, avg_hr, max_hr, resting_hr, kcal, strain,
      zone_minutes, hr_samples_ref, raw_ref, created_at, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, start_at) DO UPDATE SET
      end_at = excluded.end_at,
      avg_hr = excluded.avg_hr,
      max_hr = excluded.max_hr,
      resting_hr = excluded.resting_hr,
      kcal = excluded.kcal,
      strain = excluded.strain,
      zone_minutes = excluded.zone_minutes,
      hr_samples_ref = excluded.hr_samples_ref,
      raw_ref = excluded.raw_ref,
      updated_at = excluded.updated_at
  `);

  let inserted = 0;
  let updated = 0;
  const apply = db.$client.transaction(() => {
    for (const session of payload.sessions) {
      const source = session.source ?? payload.source;
      const existing = exists.get(source, session.startAt);
      upsert.run(
        source,
        session.startAt,
        session.endAt,
        session.avgHr ?? null,
        session.maxHr ?? null,
        session.restingHr ?? null,
        session.kcal ?? null,
        session.strain ?? null,
        session.zoneMinutes == null ? null : JSON.stringify(session.zoneMinutes),
        session.hrSamplesRef ?? null,
        session.rawRef ?? null,
        now,
        now,
      );
      if (existing === undefined) inserted += 1;
      else updated += 1;
    }
  });
  apply();

  const match = matchToLogs(db);
  return {
    received: payload.sessions.length,
    inserted,
    updated,
    matched: match.matched,
    ambiguous: match.ambiguous,
    unmatched: match.unmatched,
  };
}

/**
 * Match unlinked archive sessions to unlinked workout logs. One query returns
 * every candidate pair (session local date within a day of the log's date);
 * the JS pass computes the real overlap. A session matches only when exactly
 * one log covers ≥ 50 % of the shorter window — two or more candidates stay
 * unassigned and are counted `ambiguous`.
 */
export function matchToLogs(db: Db): {
  matched: number;
  ambiguous: number;
  unmatched: number;
} {
  const candidates = db.$client
    .prepare(
      `SELECT s.id AS session_id, s.start_at, s.end_at,
              l.id AS log_id, l.date AS log_date, l.duration_min
       FROM health_sessions s
       LEFT JOIN workout_logs l
         ON l.health_session_id IS NULL
        AND abs(julianday(l.date) - julianday(date(s.start_at / 1000, 'unixepoch', 'localtime'))) <= 1
       WHERE NOT EXISTS (
         SELECT 1 FROM workout_logs linked WHERE linked.health_session_id = s.id
       )
       ORDER BY s.id, l.id`,
    )
    .all() as CandidateRow[];

  const bySession = new Map<number, CandidateRow[]>();
  for (const row of candidates) {
    const rows = bySession.get(row.session_id);
    if (rows === undefined) bySession.set(row.session_id, [row]);
    else rows.push(row);
  }

  const link = db.$client.prepare(
    'UPDATE workout_logs SET health_session_id = ?, updated_at = ? WHERE id = ? AND health_session_id IS NULL',
  );
  const now = Date.now();
  let matched = 0;
  let ambiguous = 0;
  let unmatched = 0;

  for (const [sessionId, rows] of bySession) {
    const first = rows[0];
    if (first === undefined) continue;
    const sessionMs = first.end_at - first.start_at;
    const passing: CandidateRow[] = [];
    for (const row of rows) {
      // a LEFT JOIN row with no log is the "no candidate on that date" miss
      if (row.log_id === null || row.log_date === null) continue;
      const logStart = new Date(`${row.log_date}T00:00:00`).getTime();
      const logWindowMs = row.duration_min ? row.duration_min * 60_000 : DAY_MS;
      const overlapMs = Math.max(
        0,
        Math.min(first.end_at, logStart + DAY_MS) - Math.max(first.start_at, logStart),
      );
      const denominator = Math.min(sessionMs, logWindowMs);
      if (denominator <= 0) continue;
      if (overlapMs / denominator >= 0.5) passing.push(row);
    }
    if (passing.length > 1) {
      ambiguous += 1;
      continue;
    }
    const winner = passing[0];
    if (winner === undefined || winner.log_id === null) {
      unmatched += 1;
      continue;
    }
    const result = link.run(sessionId, now, winner.log_id);
    if (result.changes > 0) matched += 1;
  }

  return { matched, ambiguous, unmatched };
}

/**
 * Explicit owner/UI link. Refuses a log that already belongs to another
 * session unless `replace` is set, and refuses a session that already has a
 * log unless `replace` moves it. Missing rows are a bad link, not an insert.
 */
export function linkSession(db: Db, input: HealthLinkInput): { sessionId: number; logId: number } {
  const session = db.$client
    .prepare('SELECT id FROM health_sessions WHERE id = ?')
    .get(input.sessionId);
  const log = db.$client
    .prepare('SELECT id, health_session_id FROM workout_logs WHERE id = ?')
    .get(input.logId) as { id: number; health_session_id: number | null } | undefined;
  if (session === undefined || log === undefined) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'link needs an existing health session and workout log',
    });
  }
  if (log.health_session_id === input.sessionId) {
    return { sessionId: input.sessionId, logId: input.logId };
  }
  if (log.health_session_id != null && !input.replace) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'workout log is already linked to another session; pass replace to move it',
    });
  }
  const existingLink = db.$client
    .prepare('SELECT id FROM workout_logs WHERE health_session_id = ? AND id <> ? LIMIT 1')
    .get(input.sessionId, input.logId) as { id: number } | undefined;
  if (existingLink !== undefined && !input.replace) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'session is already linked to another workout log; pass replace to move it',
    });
  }

  const now = Date.now();
  const apply = db.$client.transaction(() => {
    if (existingLink !== undefined) {
      db.$client
        .prepare('UPDATE workout_logs SET health_session_id = NULL, updated_at = ? WHERE id = ?')
        .run(now, existingLink.id);
    }
    db.$client
      .prepare('UPDATE workout_logs SET health_session_id = ?, updated_at = ? WHERE id = ?')
      .run(input.sessionId, now, input.logId);
  });
  apply();
  return { sessionId: input.sessionId, logId: input.logId };
}

/**
 * The effort view for one workout log. Strength sets come from the log's
 * exercises in order; HR comes from the linked session, if any. An unlinked
 * log still gets the strength-only index (healthSessionId null).
 */
export function sessionEffort(
  db: Db,
  logId: number,
): { logId: number; healthSessionId: number | null; effort: EffortView } | null {
  const log = db.$client
    .prepare('SELECT id, exercises, health_session_id FROM workout_logs WHERE id = ?')
    .get(logId) as Pick<WorkoutLogRow, 'id' | 'exercises' | 'health_session_id'> | undefined;
  if (log === undefined) return null;
  const sets = effortSets(log.exercises);
  let hr: EffortHr | null = null;
  if (log.health_session_id != null) {
    const session = db.$client
      .prepare(
        `SELECT start_at, end_at, avg_hr, max_hr, resting_hr, zone_minutes, strain
         FROM health_sessions WHERE id = ?`,
      )
      .get(log.health_session_id) as LinkedSessionRow | undefined;
    if (session !== undefined) {
      hr = sessionHr(
        session.start_at,
        session.end_at,
        session,
        parseZoneMinutes(session.zone_minutes),
      );
    }
  }
  return {
    logId,
    healthSessionId: log.health_session_id,
    effort: effortIndex(sets, hr),
  };
}

/**
 * The trailing comparison window, newest first: felt effort beside the
 * measured index. Session strain is copied verbatim onto the row; an unlinked
 * log has no HR and no strain.
 */
export function compare(db: Db, input: { days?: number | undefined } = {}): ComparisonRow[] {
  const days = input.days ?? 28;
  const today = todayKey();
  const start = addDays(today, -(days - 1));
  const rows = db.$client
    .prepare(
      `SELECT l.id, l.date, l.exercises, l.duration_min, l.health_session_id,
              s.start_at, s.end_at, s.avg_hr, s.max_hr, s.resting_hr, s.zone_minutes, s.strain
       FROM workout_logs l
       LEFT JOIN health_sessions s ON s.id = l.health_session_id
       WHERE l.date >= ? AND l.date <= ?
       ORDER BY l.date DESC, l.created_at DESC`,
    )
    .all(start, today) as Array<
    WorkoutLogRow & {
      start_at: number | null;
      end_at: number | null;
      avg_hr: number | null;
      max_hr: number | null;
      resting_hr: number | null;
      zone_minutes: string | null;
      strain: number | null;
    }
  >;

  return comparisonRows(
    rows.map((row) => {
      const hr =
        row.health_session_id != null && row.start_at != null && row.end_at != null
          ? sessionHr(
              row.start_at,
              row.end_at,
              { avg_hr: row.avg_hr, resting_hr: row.resting_hr, max_hr: row.max_hr },
              parseZoneMinutes(row.zone_minutes),
            )
          : null;
      return {
        sessionId: row.id,
        date: row.date,
        sets: effortSets(row.exercises),
        hr,
        sessionRpe: null,
        deviceStrain: row.strain,
      };
    }),
  );
}

/** The archive, newest first, with the linked log id resolved in one query. */
export function listSessions(db: Db, input: HealthListInput = {}): HealthSessionView[] {
  const days = input.days ?? 28;
  const limit = input.limit ?? 100;
  const since = Date.now() - days * DAY_MS;
  const rows = db.$client
    .prepare(
      `SELECT s.id, s.source, s.start_at, s.end_at, s.avg_hr, s.max_hr, s.resting_hr,
              s.kcal, s.strain, s.zone_minutes, s.hr_samples_ref, s.raw_ref,
              (SELECT l.id FROM workout_logs l
               WHERE l.health_session_id = s.id
               ORDER BY l.date DESC, l.id DESC LIMIT 1) AS log_id
       FROM health_sessions s
       WHERE s.start_at >= ?
       ORDER BY s.start_at DESC
       LIMIT ?`,
    )
    .all(since, limit) as SessionRow[];
  return rows.map(rowToSession);
}

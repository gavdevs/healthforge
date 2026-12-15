// Health Connect session archive (plan §6C): idempotent ingest, one-query
// matching against workout sessions, the explicit link, and the effort read paths.
// Measured data is stored exactly as reported — a missing value stays NULL.
//
// The link's home is `workout_sessions.health_session_id` (0019, created by 0017):
// a measured recording belongs to the session that did the work, and the session
// tree is the only table anything writes since W10. A link written before that
// still lives on `workout_logs.health_session_id`, so every read resolves the link
// through BOTH directions — the tree first, then the archive row the session was
// migrated from (`legacy_log_id`) — and the tree wins where they disagree. See
// `LINKED_HEALTH_SESSION_SQL` / `linkedHealthSessionOfLog()`.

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

/**
 * The recording a workout session holds, from whichever direction holds it: the
 * session's own column first (the home, 0019), then the archive row it was
 * migrated from. `ws` is that archive row's session, joined on `legacy_log_id`.
 */
const LINKED_HEALTH_SESSION_SQL = 'COALESCE(ws.health_session_id, wl.health_session_id)';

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
  workout_session_id: number | null;
  workout_session_ref: string | null;
  workout_session_legacy_log_id: number | null;
  archive_log_id: number | null;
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

/** A candidate pair: one recording beside one unlinked session on that date. */
interface CandidateRow {
  session_id: number;
  start_at: number;
  end_at: number;
  /** null when no unlinked session sits within a day: an honest miss */
  workout_session_id: number | null;
  workout_session_ref: string | null;
  workout_session_date: string | null;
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
    workoutSessionRef: row.workout_session_ref,
    // the session the link reaches is the truth; a pre-0019 link that never
    // reached the tree still answers with the archive row it was written on
    logId: row.workout_session_legacy_log_id ?? row.archive_log_id,
  };
}

/**
 * Archive one phone batch. `(source, start_at)` is the idempotency key: a
 * replay refreshes the measured columns of the same row and never touches a
 * session's link. Matching then runs once for the whole batch.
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

  const match = matchSessions(db);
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
 * Match unlinked archive recordings to unlinked workout sessions. One query
 * returns every candidate pair (session local date within a day of the
 * recording's local date, `abandoned` excluded — a discarded session did not do
 * the work); the JS pass computes the real overlap. A recording matches only when
 * exactly one session covers ≥ 50 % of the shorter window — two or more candidates
 * stay unassigned and are counted `ambiguous`.
 *
 * The window is the session's calendar `date`, sized by `duration_min` when it has
 * one: the same arithmetic the archive rule used, so this function changes WHERE
 * the link is stored, not which pairs match. A session row also carries
 * `started_at`/`ended_at`; using those as a tighter window would refuse a morning
 * recording and an evening session on one day, and that is an owner decision, not
 * a worker's (see the card's follow-up).
 */
export function matchSessions(db: Db): {
  matched: number;
  ambiguous: number;
  unmatched: number;
} {
  const candidates = db.$client
    .prepare(
      `SELECT h.id AS session_id, h.start_at, h.end_at,
              ws.id AS workout_session_id, ws.ref AS workout_session_ref,
              ws.date AS workout_session_date, ws.duration_min
       FROM health_sessions h
       LEFT JOIN workout_sessions ws
         ON ws.health_session_id IS NULL
        AND ws.status <> 'abandoned'
        AND abs(julianday(ws.date) - julianday(date(h.start_at / 1000, 'unixepoch', 'localtime'))) <= 1
       WHERE NOT EXISTS (
         SELECT 1 FROM workout_sessions linked WHERE linked.health_session_id = h.id
       )
         AND NOT EXISTS (
         SELECT 1 FROM workout_logs linked WHERE linked.health_session_id = h.id
       )
       ORDER BY h.id, ws.id`,
    )
    .all() as CandidateRow[];

  const bySession = new Map<number, CandidateRow[]>();
  for (const row of candidates) {
    const rows = bySession.get(row.session_id);
    if (rows === undefined) bySession.set(row.session_id, [row]);
    else rows.push(row);
  }

  // the home is the session tree (0019); the `IS NULL` guard is what makes a
  // second pass a no-op instead of a second link
  const link = db.$client.prepare(
    'UPDATE workout_sessions SET health_session_id = ?, updated_at = ? WHERE id = ? AND health_session_id IS NULL',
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
      // a LEFT JOIN row with no session is the "no candidate on that date" miss
      if (row.workout_session_id === null || row.workout_session_date === null) continue;
      const dayStart = new Date(`${row.workout_session_date}T00:00:00`).getTime();
      const windowMs = row.duration_min ? row.duration_min * 60_000 : DAY_MS;
      const overlapMs = Math.max(
        0,
        Math.min(first.end_at, dayStart + DAY_MS) - Math.max(first.start_at, dayStart),
      );
      const denominator = Math.min(sessionMs, windowMs);
      if (denominator <= 0) continue;
      if (overlapMs / denominator >= 0.5) passing.push(row);
    }
    if (passing.length > 1) {
      ambiguous += 1;
      continue;
    }
    const winner = passing[0];
    if (winner === undefined || winner.workout_session_id === null) {
      unmatched += 1;
      continue;
    }
    const result = link.run(sessionId, now, winner.workout_session_id);
    if (result.changes > 0) matched += 1;
  }

  return { matched, ambiguous, unmatched };
}

/** Where a link write lands, and what that place already holds. */
interface LinkTarget {
  /** the session row the link is written to, when the target has one */
  workoutSessionId: number | null;
  workoutSessionRef: string | null;
  /** the archive row, for the legacy-only case and for the response */
  logId: number | null;
  /** the recording the target currently holds, from whichever side holds it */
  holds: number | null;
}

function resolveTarget(db: Db, input: HealthLinkInput): LinkTarget {
  if (input.sessionRef !== undefined) {
    const row = db.$client
      .prepare(
        'SELECT id, ref, health_session_id, legacy_log_id FROM workout_sessions WHERE ref = ?',
      )
      .get(input.sessionRef) as
      | { id: number; ref: string; health_session_id: number | null; legacy_log_id: number | null }
      | undefined;
    if (row === undefined) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `link needs an existing workout session; no session ${input.sessionRef}`,
      });
    }
    return {
      workoutSessionId: row.id,
      workoutSessionRef: row.ref,
      logId: row.legacy_log_id,
      holds: row.health_session_id,
    };
  }

  const log = db.$client
    .prepare('SELECT id, health_session_id FROM workout_logs WHERE id = ?')
    .get(input.logId) as { id: number; health_session_id: number | null } | undefined;
  if (log === undefined) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `link needs an existing workout log; no log ${input.logId}`,
    });
  }
  const session = db.$client
    .prepare(
      'SELECT id, ref, health_session_id FROM workout_sessions WHERE legacy_log_id = ? LIMIT 1',
    )
    .get(log.id) as { id: number; ref: string; health_session_id: number | null } | undefined;
  // a log whose session the backfill created is written through the session row:
  // the home is the tree, and the archive row is history from here on
  if (session !== undefined) {
    return {
      workoutSessionId: session.id,
      workoutSessionRef: session.ref,
      logId: log.id,
      holds: session.health_session_id,
    };
  }
  return {
    workoutSessionId: null,
    workoutSessionRef: null,
    logId: log.id,
    holds: log.health_session_id,
  };
}

/**
 * Explicit owner/UI link. Refuses a target that already holds another recording
 * unless `replace` is set, and refuses a recording that already belongs somewhere
 * unless `replace` moves it. Missing rows are a bad link, not an insert.
 *
 * A `sessionRef` addresses the session itself; a `logId` addresses the archive row
 * and is written through its session when the backfill created one, so both doors
 * land in the same place (0019).
 */
export function linkSession(
  db: Db,
  input: HealthLinkInput,
): { sessionId: number; workoutSessionRef: string | null; logId: number | null } {
  const recording = db.$client
    .prepare('SELECT id FROM health_sessions WHERE id = ?')
    .get(input.sessionId);
  if (recording === undefined) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `link needs an existing health session; no session ${input.sessionId}`,
    });
  }
  const target = resolveTarget(db, input);
  const result = {
    sessionId: input.sessionId,
    workoutSessionRef: target.workoutSessionRef,
    logId: target.logId,
  };
  if (target.holds === input.sessionId) return result;
  if (target.holds != null && !input.replace) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        'workout session is already linked to another health session; pass replace to move it',
    });
  }

  // where this recording already is — either direction, both legs of the tree.
  // The target's own archive row is not "elsewhere": in the pre-0019 shape the log
  // holds the link and the session row it belongs to does not, so this call is the
  // consolidation, not a move, and it must not need `replace` to say so.
  const holders = db.$client
    .prepare(
      `SELECT 'session' AS kind, id FROM workout_sessions WHERE health_session_id = ?
       UNION ALL
       SELECT 'log' AS kind, id FROM workout_logs WHERE health_session_id = ?`,
    )
    .all(input.sessionId, input.sessionId) as Array<{ kind: string; id: number }>;
  const elsewhere = holders.filter(
    (holder) => !(holder.kind === 'log' && target.logId !== null && holder.id === target.logId),
  );
  if (elsewhere.length > 0 && !input.replace) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        'health session is already linked to another workout session; pass replace to move it',
    });
  }

  const now = Date.now();
  const apply = db.$client.transaction(() => {
    if (elsewhere.length > 0) {
      // replace MOVES the single link: the old holder no longer claims it
      db.$client
        .prepare(
          'UPDATE workout_sessions SET health_session_id = NULL, updated_at = ? WHERE health_session_id = ?',
        )
        .run(now, input.sessionId);
      db.$client
        .prepare(
          'UPDATE workout_logs SET health_session_id = NULL, updated_at = ? WHERE health_session_id = ?',
        )
        .run(now, input.sessionId);
    }
    if (target.holds != null) {
      // ... and the target stops holding the recording it had. Both columns, so an
      // archive copy of a moved link cannot outlive the move.
      db.$client
        .prepare('UPDATE workout_logs SET health_session_id = NULL, updated_at = ? WHERE id = ?')
        .run(now, target.logId);
      if (target.workoutSessionId !== null) {
        db.$client
          .prepare(
            'UPDATE workout_sessions SET health_session_id = NULL, updated_at = ? WHERE id = ?',
          )
          .run(now, target.workoutSessionId);
      }
    }
    if (target.workoutSessionId !== null) {
      db.$client
        .prepare('UPDATE workout_sessions SET health_session_id = ?, updated_at = ? WHERE id = ?')
        .run(input.sessionId, now, target.workoutSessionId);
    } else {
      // a log with no session row: the archive is the only place it can live
      db.$client
        .prepare('UPDATE workout_logs SET health_session_id = ?, updated_at = ? WHERE id = ?')
        .run(input.sessionId, now, target.logId);
    }
  });
  apply();
  return result;
}

/**
 * The effort view for one workout log. Strength sets come from the log's
 * exercises in order; HR comes from the linked recording, if any — reached
 * through the session the log was migrated to when the link lives there (0019),
 * else through the log's own archive column. An unlinked log still gets the
 * strength-only index (healthSessionId null).
 */
export function sessionEffort(
  db: Db,
  logId: number,
): {
  logId: number;
  healthSessionId: number | null;
  workoutSessionRef: string | null;
  effort: EffortView;
} | null {
  const log = db.$client
    .prepare(
      `SELECT wl.id, wl.exercises, ${LINKED_HEALTH_SESSION_SQL} AS health_session_id,
              ws.ref AS workout_session_ref
       FROM workout_logs wl
       LEFT JOIN workout_sessions ws ON ws.legacy_log_id = wl.id
       WHERE wl.id = ?`,
    )
    .get(logId) as
    | (Pick<WorkoutLogRow, 'id' | 'exercises' | 'health_session_id'> & {
        workout_session_ref: string | null;
      })
    | undefined;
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
    workoutSessionRef: log.workout_session_ref,
    effort: effortIndex(sets, hr),
  };
}

/**
 * The trailing comparison window, newest first: felt effort beside the
 * measured index. Session strain is copied verbatim onto the row; an unlinked
 * log has no HR and no strain. The HR comes from whichever direction holds the
 * link — the session the log became (0019), else the archive column.
 */
export function compare(db: Db, input: { days?: number | undefined } = {}): ComparisonRow[] {
  const days = input.days ?? 28;
  const today = todayKey();
  const start = addDays(today, -(days - 1));
  const rows = db.$client
    .prepare(
      `SELECT wl.id, wl.date, wl.exercises, wl.duration_min,
              ${LINKED_HEALTH_SESSION_SQL} AS health_session_id,
              s.start_at, s.end_at, s.avg_hr, s.max_hr, s.resting_hr, s.zone_minutes, s.strain
       FROM workout_logs wl
       LEFT JOIN workout_sessions ws ON ws.legacy_log_id = wl.id
       LEFT JOIN health_sessions s ON s.id = ${LINKED_HEALTH_SESSION_SQL}
       WHERE wl.date >= ? AND wl.date <= ?
       ORDER BY wl.date DESC, wl.created_at DESC`,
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

/**
 * The archive, newest first, with the linked session resolved in one query. The
 * link's home is the session tree (0019); a link still sitting on the archive row
 * is reached through the session it was migrated to (`legacy_log_id`), so both
 * directions answer.
 */
export function listSessions(db: Db, input: HealthListInput = {}): HealthSessionView[] {
  const days = input.days ?? 28;
  const limit = input.limit ?? 100;
  const since = Date.now() - days * DAY_MS;
  const rows = db.$client
    .prepare(
      `SELECT s.id, s.source, s.start_at, s.end_at, s.avg_hr, s.max_hr, s.resting_hr,
              s.kcal, s.strain, s.zone_minutes, s.hr_samples_ref, s.raw_ref,
              linked.id AS workout_session_id,
              linked.ref AS workout_session_ref,
              linked.legacy_log_id AS workout_session_legacy_log_id,
              (SELECT wl.id FROM workout_logs wl
                WHERE wl.health_session_id = s.id
                ORDER BY wl.date DESC, wl.id DESC LIMIT 1) AS archive_log_id
       FROM health_sessions s
       LEFT JOIN workout_sessions linked
         ON linked.id = COALESCE(
              (SELECT ws.id FROM workout_sessions ws
                WHERE ws.health_session_id = s.id LIMIT 1),
              (SELECT ws2.id FROM workout_logs wl2
                 JOIN workout_sessions ws2 ON ws2.legacy_log_id = wl2.id
                WHERE wl2.health_session_id = s.id
                ORDER BY ws2.id LIMIT 1))
       WHERE s.start_at >= ?
       ORDER BY s.start_at DESC
       LIMIT ?`,
    )
    .all(since, limit) as SessionRow[];
  return rows.map(rowToSession);
}

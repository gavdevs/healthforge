// The effort calibration read (rebuild §5 History, W8): the owner's felt effort
// and the measured halves as separate columns with a signed Δ, over a window.
//
// One row per **finished** session, straight from the session tree, linked to
// the health archive for the heart-rate half and the device's own strain. Three
// rules, each of which the old effort surface paid for:
//
// 1. **A missing input is null, never a 0.** No felt rating is a dash, no linked
//    health session is a dash, and a session of no performed rep has no strength
//    number at all — printing `0` there would read as a measured zero.
// 2. **Felt is only ever the owner's own rating** (`felt_rpe`, tapped once at
//    close, skippable per design D9). It is never derived from the sets: a felt
//    number inferred from per-set RIR would fabricate the human half of the
//    calibration and make Δ zero by construction.
// 3. **Nothing is rescaled onto another column's scale.** The index's two halves
//    are computed by the shared effort model (`@healthforge/shared/utils`), and
//    device strain is copied verbatim on its own 0–21.
//
// The read includes only `status = 'complete'`: an open session has no felt
// rating yet, and an abandoned one is not what the owner did.
//
// Sessions that came from the JSON archive are included — they are finished
// sessions with rows in the tables — and their felt column is honestly a dash,
// because `workout_logs` never carried a session-level rating.

import {
  EFFORT_WINDOW_DAYS,
  type WorkoutEffortRowView,
  type WorkoutEffortView,
} from '@healthforge/shared/schemas';
import {
  addDays,
  calibrationDelta,
  type EffortHr,
  type EffortSet,
  effortIndex,
  normalizedHr,
  normalizedStrength,
  todayKey,
} from '@healthforge/shared/utils';

import type { Db } from '../../db/client';
import { parseZoneMinutes, sessionHr } from '../health/service';

interface SessionRow {
  id: number;
  ref: string;
  date: string;
  title: string;
  felt_rpe: number | null;
  health_session_id: number | null;
  start_at: number | null;
  end_at: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  resting_hr: number | null;
  zone_minutes: string | null;
  strain: number | null;
}

interface SetRow {
  session_id: number;
  reps: number | null;
  rir: number | null;
  rpe: number | null;
}

/**
 * The HR basis of one session: its linked health session, or null. A link with
 * no window is a missing basis rather than a zero-duration load.
 */
function hrBasis(row: SessionRow): EffortHr | null {
  if (row.health_session_id === null) return null;
  if (row.start_at === null || row.end_at === null) return null;
  return sessionHr(
    row.start_at,
    row.end_at,
    { avg_hr: row.avg_hr, resting_hr: row.resting_hr, max_hr: row.max_hr },
    parseZoneMinutes(row.zone_minutes),
  );
}

/**
 * A logged set as the effort model reads it. RIR is the recorded reserve; on a
 * set that recorded only an RPE the standard equivalence (RIR = 10 − RPE) keeps
 * the migrated rows comparable with the ones logged since — and a set with
 * neither keeps the model's documented default hardness rather than a guess.
 */
function effortSet(row: SetRow): EffortSet | null {
  if (row.reps === null) return null;
  const rir = row.rir ?? (row.rpe === null ? null : 10 - row.rpe);
  return { reps: row.reps, rir };
}

/** The calibration block's rows for the last `days` days, newest first. */
export function effortCalibration(
  db: Db,
  input: { days?: number | undefined } = {},
): WorkoutEffortView {
  const days = input.days ?? EFFORT_WINDOW_DAYS;
  const today = todayKey();
  const start = addDays(today, -(days - 1));

  const sessions = db.$client
    .prepare(
      `SELECT s.id, s.ref, s.date, s.title, s.felt_rpe, s.health_session_id,
              h.start_at, h.end_at, h.avg_hr, h.max_hr, h.resting_hr, h.zone_minutes, h.strain
         FROM workout_sessions s
         LEFT JOIN health_sessions h ON h.id = s.health_session_id
        WHERE s.status = 'complete' AND s.date >= ? AND s.date <= ?
        ORDER BY s.date DESC, COALESCE(s.started_at, s.created_at) DESC, s.id DESC`,
    )
    .all(start, today) as SessionRow[];

  // one query for the performed sets behind every session in the window: the
  // strength half is Σ reps × hardness, and it is read per session
  const setRows = db.$client
    .prepare(
      `SELECT se.session_id AS session_id, ws.reps, ws.rir, ws.rpe
         FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status = 'complete' AND s.date >= ? AND s.date <= ?`,
    )
    .all(start, today) as SetRow[];

  const setsBySession = new Map<number, EffortSet[]>();
  for (const row of setRows) {
    const set = effortSet(row);
    if (set === null) continue;
    const list = setsBySession.get(row.session_id);
    if (list === undefined) setsBySession.set(row.session_id, [set]);
    else list.push(set);
  }

  const rows: WorkoutEffortRowView[] = sessions.map((session) => {
    const sets = setsBySession.get(session.id) ?? [];
    const effort = effortIndex(sets, hrBasis(session));
    // a performed rep is the witness that the strength estimate has something
    // behind it; with none, the column is a dash and Δ is null
    const performed = sets.some((set) => set.reps > 0);
    const strength = performed ? normalizedStrength(effort.strengthLoad) : null;
    return {
      ref: session.ref,
      date: session.date,
      title: session.title,
      felt: session.felt_rpe,
      strength,
      hr: normalizedHr(effort.hrLoad),
      strain: session.strain,
      delta: calibrationDelta(session.felt_rpe, strength),
    };
  });

  return { days, rows };
}

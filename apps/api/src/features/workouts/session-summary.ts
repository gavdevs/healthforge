// The summary surfaces that used to count the JSON archive (rebuild §5; W10
// follow-up card t_3b88d2d8).
//
// `workout_logs` is a read-only archive since W10: `log_workout`, the web logger
// and the phone all write the 0017/0018 session tree. Anything that still counted
// the archive therefore under-reported — a week with a logged session read
// "0 of N done", which is the class of lie the rebuild forbids.
//
// Two facts, two sources, on purpose:
//
//   • COMPLETION is a plan fact. A planned slot is done when a `complete` session
//     holds that (plan, week, session) slot. `abandoned` frees the slot and is not
//     work; `active`/`paused` is unfinished, so it is not done.
//   • WORK is a date fact. A set counts when it is `logged` on a session that is
//     not `abandoned` and dated inside the plan week's seven days — including an
//     unfinished session's logged sets, because those reps really happened. The
//     session count says "unfinished"; the set count says "14 sets logged".
//
// The units never mix: a band set's load is a stored force snapshot (`work_j`,
// joules) and no mass; a mass set's is `kg × reps` and no joules; a bodyweight set
// is neither, and contributes its reps count only. A total with no contributing
// set is null, never 0 — a week where nothing carried a load has no tonnage, and a
// week with no band set has no band work.

import { sessionKey } from '@healthforge/shared/utils';

import type { Db } from '../../db/client';

/** The work done inside one plan week, in the units the set actually carried. */
export interface PlanWeekWorkView {
  /** every logged set of a non-abandoned session dated in the window */
  setsDone: number;
  /** logged sets that carried a mass (kg > 0) */
  massSets: number;
  /** logged sets that carried a band stack */
  bandSets: number;
  /** Σ reps × kg over the mass sets; null when none carried a load */
  tonnageKg: number | null;
  /** Σ stored work (J) over the band sets with a snapshot; null when none had one */
  bandWorkJ: number | null;
}

interface WorkRow {
  reps: number | null;
  kg: number | null;
  work_j: number | null;
  legacy_band_setup: string | null;
  band_rows: number;
}

const NO_WORK: PlanWeekWorkView = {
  setsDone: 0,
  massSets: 0,
  bandSets: 0,
  tonnageKg: null,
  bandWorkJ: null,
};

/**
 * The plan slots this plan has a finished session on. Only `complete` counts:
 * a paused session is not done and an abandoned one frees its slot (the write
 * path allows one live session per slot, so a slot maps to at most one row).
 */
export function completedSessionKeys(db: Db, planId: number): Set<string> {
  const rows = db.$client
    .prepare(
      `SELECT week_index, session_index FROM workout_sessions
        WHERE plan_id = ? AND status = 'complete'
          AND week_index IS NOT NULL AND session_index IS NOT NULL`,
    )
    .all(planId) as Array<{ week_index: number; session_index: number }>;
  return new Set(rows.map((row) => sessionKey(planId, row.week_index, row.session_index)));
}

/**
 * The work dated between `from` and `to` (inclusive, user-local date keys) — the
 * plan week's seven days for the summary, whatever plan (if any) the session was
 * opened from. One query, then the split by load kind in memory so the two totals
 * can never be added together by accident.
 */
export function planWeekWork(db: Db, from: string, to: string): PlanWeekWorkView {
  const rows = db.$client
    .prepare(
      `SELECT ws.reps AS reps, ws.kg AS kg, ws.work_j AS work_j,
              ws.legacy_band_setup AS legacy_band_setup,
              (SELECT COUNT(*) FROM workout_set_bands b WHERE b.set_id = ws.id) AS band_rows
         FROM workout_sets ws
         JOIN workout_session_exercises se ON se.id = ws.session_exercise_id
         JOIN workout_sessions s ON s.id = se.session_id
        WHERE ws.state = 'logged' AND s.status <> 'abandoned'
          AND s.date >= ? AND s.date <= ?
        ORDER BY s.date, s.id, se.position, ws.position`,
    )
    .all(from, to) as WorkRow[];

  if (rows.length === 0) return { ...NO_WORK };

  let massSets = 0;
  let bandSets = 0;
  let tonnageKg = 0;
  let bandWorkJ = 0;
  let hasTonnage = false;
  let hasBandWork = false;

  for (const row of rows) {
    // a migrated set keeps its legacy stack JSON even when the band rows are not
    // there; either one means the set's load was a stack, not a mass
    const isBandSet = row.band_rows > 0 || row.legacy_band_setup !== null;
    if (isBandSet) {
      bandSets += 1;
      if (row.work_j !== null) {
        bandWorkJ += row.work_j;
        hasBandWork = true;
      }
      continue;
    }
    // a bodyweight set recorded 0 kg — a real set with no mass to add, not a zero
    if (row.kg === null || row.kg <= 0 || row.reps === null || row.reps <= 0) continue;
    massSets += 1;
    tonnageKg += row.kg * row.reps;
    hasTonnage = true;
  }

  return {
    setsDone: rows.length,
    massSets,
    bandSets,
    tonnageKg: hasTonnage ? Math.round(tonnageKg * 10) / 10 : null,
    bandWorkJ: hasBandWork ? Math.round(bandWorkJ) : null,
  };
}

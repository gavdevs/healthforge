// History's model — one finished session rendered as the rows the archive
// actually holds (`docs/plans/workouts-rebuild.md` §5 History, §5.4, §9.3).
//
// The screen asks one question — _what did I do?_ — so every number below comes
// straight out of the session-tree read (`workoutSessions.history`, W3) and
// nothing is re-derived here except the display conversion:
//
// - a set row is the set, in position order: reps, its load in words, RIR, and
//   the stored force interval when the model had a basis for one;
// - a missing interval is never silent — `forceBasis` names the piece that is
//   missing (`no estimate — ROM missing`), which is what makes the receipt
//   auditable against the tables;
// - a set that was never recorded prints `— not logged`, and a skipped one says
//   `skipped`: neither contributes to the totals, and neither is a zero;
// - the work total is `Σ stored work_j` over logged band sets, so a session of
//   bodyweight sets has no joule figure at all rather than a confident `0 J`;
// - imperial is primary: kg becomes `lb`, N becomes `lbf`, and the only metric
//   the screen can print is a stored note, never a leading value.
//
// The functions are pure so the acceptance line — receipts match the tables — is
// a test over fixtures rather than a screenshot.

import type {
  ForceBasis,
  WorkoutHistoryFilter,
  WorkoutHistoryView,
  WorkoutSessionTreeView,
  WorkoutSetView,
} from '@healthforge/shared/schemas';

import { newtonsToLbf } from '../../lib/imperial';
import { shortDateLabel } from '../../lib/workoutToday';
import {
  copy,
  loggedSetRow,
  massLoad,
  prescription,
  receiptTotals,
  sessionMeta,
  setEstimate,
  setsValue,
} from './copy';

/** §5's filter chips, in reading order — everything, finished, still open. */
export const HISTORY_FILTERS: ReadonlyArray<{
  readonly id: WorkoutHistoryFilter;
  readonly label: string;
}> = [
  { id: 'all', label: copy.historyFilterAll },
  { id: 'complete', label: copy.historyFilterComplete },
  { id: 'unfinished', label: copy.historyFilterUnfinished },
];

/**
 * The read's own cap (`WorkoutHistoryInputSchema.limit`'s maximum). Asking for
 * the maximum keeps the screen from silently showing a smaller history than the
 * one the server offers.
 */
export const HISTORY_LIMIT = 50;

/** One receipt line: a set, as the tables hold it. */
export interface ReceiptSetRow {
  readonly key: string;
  /** the set's 1-based position, printed at the left of the row */
  readonly index: string;
  /** reps · load · RIR — or the state word when the set has no actuals */
  readonly text: string;
  /** `est. 21–35 lbf · 208 J`, or the basis that is missing; null on a mass set */
  readonly estimate: string | null;
  readonly state: WorkoutSetView['state'];
}

/** One exercise slot of the receipt: its prescription, then its sets. */
export interface ReceiptExercise {
  readonly key: string;
  readonly name: string;
  /** `3 × 8` when the slot carried a prescription, else the set count */
  readonly meta: string;
  readonly sets: ReceiptSetRow[];
}

/** One session, as a row and (when opened) its receipt. */
export interface HistoryRow {
  readonly ref: string;
  readonly title: string;
  /** `Wed 2 Dec · 42 min` */
  readonly meta: string;
  /** `6 sets` finished, `3 of 18 sets` still open */
  readonly value: string;
  readonly unfinished: boolean;
  readonly legacy: boolean;
  /** the receipt's own totals line: `6 sets · est. 1,240 J` */
  readonly totals: string;
  readonly receipt: ReceiptExercise[];
}

/** The basis of a missing estimate, in the plan's own words (§5.3). */
export function basisLine(basis: ForceBasis | null): string | null {
  switch (basis) {
    case 'rom_missing':
      return copy.setErrorRomMissing;
    case 'spec_missing':
      return copy.setErrorSpecMissing;
    case 'model_missing':
      return copy.setErrorModelMissing;
    case 'complete':
    case null:
      return null;
  }
}

/**
 * A set's load in the owner's words: the band stack's own summary when it has
 * one (it is stored, not re-composed), otherwise the mass in pounds, and
 * `bodyweight` for the zero case. Null means the set recorded no load at all —
 * which the row prints as an em dash rather than inventing one.
 */
export function loadWords(set: WorkoutSetView): string | null {
  if (set.bandSummary !== null) return set.bandSummary;
  if (set.kg !== null) return massLoad(set.kg);
  return null;
}

/**
 * The stored force interval, as the surface prints it. The snapshot in the row
 * decides — no read-time model call — and a set with no snapshot says why.
 */
export function estimateFor(set: WorkoutSetView): string | null {
  if (set.force !== null) {
    return setEstimate(
      Math.round(newtonsToLbf(set.force.loN)),
      Math.round(newtonsToLbf(set.force.hiN)),
      Math.round(set.force.workJ),
    );
  }
  // a band set that could not be estimated names the missing piece; a mass set
  // never had an interval to print, which is not a gap
  return set.bands.length > 0 ? basisLine(set.forceBasis) : null;
}

/** One set row, straight from the stored fields (§8.3's invariants in view form). */
export function setRow(set: WorkoutSetView, exercisePosition: number): ReceiptSetRow {
  const load = loadWords(set);
  let text: string;
  switch (set.state) {
    case 'logged':
      // a logged set always has a reps value; the load is em-dashed only when
      // the row genuinely recorded none
      text = loggedSetRow(set.reps ?? 0, load ?? '—', set.rir);
      break;
    case 'skipped':
      text = copy.sessionSkipped;
      break;
    case 'pending':
      text = copy.historyNotLogged;
      break;
  }
  return {
    key: `${exercisePosition}:${set.position}`,
    index: String(set.position + 1),
    text,
    estimate: set.state === 'logged' ? estimateFor(set) : null,
    state: set.state,
  };
}

/** A session's receipt: every exercise slot, every set, in stored position order. */
export function receiptFor(session: WorkoutSessionTreeView): ReceiptExercise[] {
  return session.exercises.map((exercise) => {
    // the prescription when the slot carried one, else what it recorded
    const written = prescription(exercise.targetSets, exercise.targetReps);
    return {
      key: `${session.ref}:${exercise.position}`,
      name: exercise.name,
      meta:
        exercise.targetSets === null || exercise.targetReps === null
          ? setsValue(exercise.setsLogged, exercise.setsTotal)
          : written,
      sets: exercise.sets.map((set) => setRow(set, exercise.position)),
    };
  });
}

/** One session as the row the screen lists before anything is opened. */
export function historyRow(session: WorkoutSessionTreeView): HistoryRow {
  const complete = session.status === 'complete';
  return {
    ref: session.ref,
    title: session.title,
    meta: sessionMeta(shortDateLabel(session.date), session.durationMin),
    // a finished session counts what it recorded; an open one says how far along
    value: complete
      ? setsValue(session.setsLogged, session.setsLogged)
      : setsValue(session.setsLogged, session.setsTotal),
    unfinished: !complete,
    legacy: session.legacy,
    // an unfinished session is not summarised (§6): no work total, no verdict
    totals: complete
      ? receiptTotals(session.setsLogged, session.workJ)
      : setsValue(session.setsLogged, session.setsLogged),
    receipt: receiptFor(session),
  };
}

/** Every row of a history read, newest first (the read's own order, kept). */
export function historyRows(view: WorkoutHistoryView | undefined): HistoryRow[] {
  if (view === undefined) return [];
  return view.rows.map(historyRow);
}

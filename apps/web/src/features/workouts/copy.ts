/**
 * The workout surfaces' copy — every string the owner reads, in one file.
 *
 * The plan (`docs/plans/workouts-rebuild.md` §9.2) makes the copy budget a test
 * rather than a style note, because the failure it encodes is measurable: the
 * old `/workouts` route carried 55 standing-copy nodes and 204 words of prose in
 * rows that should have been facts. So:
 *
 * - a **row** string is at most 10 words and 60 rendered characters;
 * - a **statement** is at most 16 words, and a screen renders at most one of
 *   them (variants of that one statement are allowed — Today's lapse line and
 *   its no-plan line are the same slot);
 * - headings, actions, status words and error lines are rows for budget
 *   purposes: they are still labels, not sentences.
 *
 * `copy.test.ts` walks `REGISTER` and fails a new string that breaks a budget, a
 * banned word, or the one-statement-per-screen rule. A string that is not in the
 * register is a test failure too — the register is typed against `copy`, so the
 * compiler catches the other direction.
 *
 * Voice (§9.1): facts, not encouragement. No exclamation marks, no "great job",
 * no "you're behind", no verdict on an unrecorded day, no "streak". A number
 * carries its unit, and a model output carries the word `est.`. Missing is an em
 * dash, never a zero.
 */

import type { EquipmentKind } from '@healthforge/shared/schemas';
import { formatNumber, kgToLb } from '@healthforge/shared/utils';
import { inchesLabel, lbfLabel, lbfNumber, N_PER_LBF } from '../../lib/imperial';

/** The six addresses of §5. The phone renders four of them (W9). */
export type CopyScreen = 'today' | 'session' | 'set' | 'history' | 'exercise' | 'equipment';
/**
 * What a string is, which is what decides its budget.
 *
 * - `row`: label, metadata or value inside one row (≤ 10 words, ≤ 60 chars)
 * - `statement`: the one page-level line a screen is allowed (≤ 16 words)
 * - `heading`: a section title (row budget)
 * - `action`: a control's label (row budget)
 * - `status`: an inline state word — `kept here`, `unsent` (row budget)
 * - `error`: a row-level failure that names its retry (row budget)
 * - `unit`: a value's unit note — `304 mm stored` (row budget)
 */
export type CopyKind = 'row' | 'statement' | 'heading' | 'action' | 'status' | 'error' | 'unit';

export interface CopySlot {
  readonly screen: CopyScreen;
  readonly kind: CopyKind;
  /**
   * Statements only: variants sharing a slot are alternatives for the same
   * rendered line, so "at most one statement per screen" counts slots, not
   * strings.
   */
  readonly slot?: string;
}

export const ROW_WORD_CAP = 10;
export const ROW_CHAR_CAP = 60;
export const STATEMENT_WORD_CAP = 16;

/**
 * The strings of Appendix C plus the state strings of §6. Nothing here is
 * dynamic; anything that composes a number is a formatter below, so a unit can
 * never be forgotten by a caller.
 */
export const copy = {
  // ── Today (`/workouts`) ────────────────────────────────────────────────────
  /** §5.1 lapse line, and §6's empty line: one slot, two states. */
  todayLapsed: 'Last trained 9 days ago · Wed 2 Dec · one set counts as a session',
  todayNoPlan: 'No plan yet — log one set and the week starts here',
  todayDoorOneSet: 'One set',
  todayDoorFinisherSuffix: 'finisher',
  todayResumeLabel: 'Resume',
  todayDiscard: 'Discard',
  todayWeekLegend: 'today ○ · a gap is a gap, not a debt',
  todayHistoryRow: 'History',
  todayEquipmentRow: 'Equipment',
  todayError: "Couldn't load today · Retry",
  todayTitle: 'Workouts',
  todayWeekLabel: 'This week',
  todayWeekRecorded: 'recorded',
  todayWeekToday: 'today',
  todayWeekNothing: 'nothing',
  todayPaused: 'paused',
  /** the one-set door's movement list (the picker the old logger used to be) */
  todayPickHeading: 'One set of which movement?',
  todayPickLabel: 'Movements',
  todayPickEmpty: 'No movements in the library',
  todayPickReading: 'Reading the library…',
  todayPickCancel: 'Cancel',
  todayNextHeading: 'Next up',
  /** the day the visible rows describe — the anchor, or the session they fall back to */
  todayWorkToday: 'today',
  todayBandWorkRow: 'Band work',
  todayEffortRow: 'Effort',
  todayPerSetHeading: 'Per-set detail',
  todayForceHeading: 'Force breakdown',
  todayExerciseHistoryHeading: 'Exercise history',
  todayNoteHeading: 'Session note',
  todayNoSets: 'no sets logged yet',
  todayNoBands: 'no band sets',
  todayNoNote: 'no note',
  todayNoMovement: 'no planned movement',
  todayNeverDone: 'never logged — no last performance',
  todayNoFelt: 'no felt number',
  todayNoEstimateRom: 'no estimate — stroke not recorded',
  todayNoEstimateSpec: 'no estimate — band spec missing',
  todayNoEstimateModel: 'no estimate — model missing',

  // ── Session (`/workouts/session/$ref`) ─────────────────────────────────────
  sessionBack: 'Today',
  sessionEmpty: 'Nothing logged yet',
  sessionNext: 'NEXT',
  sessionLog: 'Log',
  sessionFinish: 'Finish',
  sessionKeptHere: 'kept here',
  sessionNotSaved: 'not saved · retry',
  sessionSkipped: 'skipped',
  sessionUnfinished: 'unfinished',
  sessionCloseHeading: 'Close the session',
  sessionCloseHint: 'how hard was that? 0–10 · skip',
  sessionError: "Couldn't load this session · Retry",
  sessionPause: 'Not today',
  sessionRowNotLogged: '— not logged',
  sessionRestShrink: '−15 s',
  sessionRestExtend: '+15 s',
  sessionRestSkip: 'skip',
  sessionElapsedLabel: 'elapsed',

  // ── Set (`/workouts/session/$ref/set/$position`) ───────────────────────────
  setLoadHeading: 'Load',
  setKindHeading: 'kind',
  setLoadBands: 'Bands',
  setLoadMass: 'Mass',
  setBandsHeading: 'Bands',
  setRangeHeading: 'Range of motion',
  setRepsHeading: 'Reps',
  setReserveHeading: 'Reserve (RIR)',
  setReserveNote: '0 is failure',
  setTempoHeading: 'Tempo',
  setPlatformHeading: 'platform',
  setSpacersHeading: 'spacers',
  setSave: 'Save set',
  setUnsent: 'unsent',
  setErrorRomMissing: 'no estimate — ROM missing',
  setErrorSpecMissing: 'no estimate — band spec missing',
  setErrorModelMissing: 'no estimate — model missing',
  setEstimateHeading: 'Estimate',
  setStackSetupHeading: 'Stack setup',
  setCopiesHeading: 'copies',
  setOrientationHeading: 'orientation',
  setSingle: 'single',
  setDoubled: 'doubled',
  setOrientationLongways: 'longways',
  setOrientationShortways: 'shortways',
  setRopeLoopsHeading: 'rope loops',
  setRpeHeading: 'RPE',
  setAttachmentHeading: 'Attachments',
  setAttachmentAdd: 'Add attachment',
  setAttachmentOtherHint: 'name the attachment',
  setBandAdd: 'Add band',
  setMassBodyweightNote: 'empty = bodyweight',
  setRemove: 'Remove',
  setMoveUp: 'Move up',
  setBlockedNoBand: 'Save blocked · no band in the stack',

  // ── History (`/workouts/history`) ──────────────────────────────────────────
  historyHeading: 'History',
  historyEmpty: 'No sessions yet — history starts with one set',
  historyEffortHeading: 'Calibration, not a score',
  historyError: "Couldn't load history · Retry",
  /** §5's filter chips, in reading order: everything, finished, still open. */
  historyFilterAll: 'All',
  historyFilterComplete: 'Complete',
  historyFilterUnfinished: 'Unfinished',
  /** a set row that was never recorded — a gap, not a zero (§6) */
  historyNotLogged: '— not logged',
  /** a row migrated from the JSON archive — the receipt says so (§8.4) */
  historyLegacy: 'legacy',

  // ── History: the calibration block (W8) ────────────────────────────────────
  //
  // The block's columns are separate measurements, not one score (§11: "no score
  // for a session"). Its heads are 11 px uppercase column heads — the one place
  // §4.2 allows that size — and each head carries the direction and range so a
  // value can never be read on the wrong scale.
  effortColSession: 'Session',
  effortColFelt: 'Felt · yours 0–10',
  effortColStrength: 'Strength · est. 0–100',
  effortColHr: 'HR · est. 0–100',
  effortColStrain: 'Strain · device 0–21',
  effortColDelta: 'Δ · calibration',
  /** the three notes under the table: rows, not the paragraphs they replace */
  effortNoteDash: '— means the input does not exist',
  effortNoteDelta: 'Δ is calibration, not a grade',
  effortNoteStrain: 'device strain is never rescaled',
  /** the 28-day Δ line's heading; the line draws one series and no second axis */
  effortLineHeading: 'Δ · last 28 days',
  /** nothing finished in the window — a gap, not a zero (§6) */
  effortEmpty: 'No finished sessions in 28 days yet',
  effortError: "Couldn't load the calibration · Retry",

  // ── Exercise (`/workouts/exercise/$exerciseId`) ────────────────────────────
  /** the h1 while the movement's own name is not known yet (loading, error) */
  exerciseHeading: 'Exercise',
  exerciseEmpty: 'Never logged — no performances yet',
  exerciseStepsHeading: 'Steps',
  exerciseCuesHeading: 'Cues',
  exerciseLastHeading: 'Last 5',
  exerciseChartHeading: 'Chart',
  exerciseDemoHeading: 'Demo',
  exerciseWatchOnWeb: 'Watch on web',
  exerciseError: "Couldn't load this movement · Retry",
  /** the guide's own gap words — the library row is missing this, and says so */
  exerciseGapSteps: 'steps not written yet',
  exerciseGapCues: 'cues not written yet',
  exerciseGapDemo: 'no demo linked',
  /** the two chart modes — one axis each, and only one on screen at a time */
  exerciseChartMass: 'e1RM · lb',
  exerciseChartWork: 'Work · J',
  /** a mode with nothing in it: a gap, not a flat line at zero */
  exerciseChartNone: 'no values in this mode',

  // ── Equipment (`/workouts/equipment`) ──────────────────────────────────────
  equipmentHeading: 'Equipment',
  equipmentEmpty: 'No equipment yet',
  equipmentAddBand: 'Add a band',
  equipmentNotRated: 'not rated',
  equipmentNotEntered: '— not entered',
  equipmentError: "Couldn't save this item · Retry",
  equipmentLoadError: "Couldn't load equipment · Retry",
  /** the form: add a row, or correct the one the owner selected */
  equipmentFormHeading: 'Add or correct an item',
  equipmentFieldLabel: 'Label',
  equipmentFieldKind: 'Kind',
  equipmentFieldForceRest: 'Force at rest, lbf',
  equipmentFieldForceStretched: 'Force stretched, lbf',
  equipmentFieldRestLength: 'Rest length, in',
  equipmentFieldStretchedLength: 'Stretched length, in',
  equipmentSave: 'Save item',
  equipmentCancel: 'Cancel',
  /** inline field errors — a row's own message, never a modal (§6) */
  equipmentLabelRequired: 'Label is required',
  equipmentNumberRequired: 'Enter a number above zero',
  equipmentForceOrder: 'Stretched force is below rest force',
  equipmentLengthOrder: 'Stretched length must exceed rest length',
} as const;

/**
 * The classification of every string above. Typed as a total map of `copy`'s
 * keys, so adding a string without classifying it does not compile; the test
 * fails the other way round (a key that was removed from `copy`).
 */
export const REGISTER = {
  todayLapsed: { screen: 'today', kind: 'statement', slot: 'statement' },
  todayNoPlan: { screen: 'today', kind: 'statement', slot: 'statement' },
  todayDoorOneSet: { screen: 'today', kind: 'row' },
  todayDoorFinisherSuffix: { screen: 'today', kind: 'row' },
  todayResumeLabel: { screen: 'today', kind: 'row' },
  todayDiscard: { screen: 'today', kind: 'action' },
  todayWeekLegend: { screen: 'today', kind: 'row' },
  todayHistoryRow: { screen: 'today', kind: 'row' },
  todayEquipmentRow: { screen: 'today', kind: 'row' },
  todayError: { screen: 'today', kind: 'error' },
  todayTitle: { screen: 'today', kind: 'heading' },
  todayWeekLabel: { screen: 'today', kind: 'heading' },
  todayWeekRecorded: { screen: 'today', kind: 'status' },
  todayWeekToday: { screen: 'today', kind: 'status' },
  todayWeekNothing: { screen: 'today', kind: 'status' },
  todayPaused: { screen: 'today', kind: 'status' },
  todayPickHeading: { screen: 'today', kind: 'heading' },
  todayPickLabel: { screen: 'today', kind: 'heading' },
  todayPickEmpty: { screen: 'today', kind: 'row' },
  todayPickReading: { screen: 'today', kind: 'row' },
  todayPickCancel: { screen: 'today', kind: 'action' },
  todayNextHeading: { screen: 'today', kind: 'heading' },
  todayWorkToday: { screen: 'today', kind: 'status' },
  todayBandWorkRow: { screen: 'today', kind: 'row' },
  todayEffortRow: { screen: 'today', kind: 'row' },
  todayPerSetHeading: { screen: 'today', kind: 'heading' },
  todayForceHeading: { screen: 'today', kind: 'heading' },
  todayExerciseHistoryHeading: { screen: 'today', kind: 'heading' },
  todayNoteHeading: { screen: 'today', kind: 'heading' },
  todayNoSets: { screen: 'today', kind: 'row' },
  todayNoBands: { screen: 'today', kind: 'row' },
  todayNoNote: { screen: 'today', kind: 'row' },
  todayNoMovement: { screen: 'today', kind: 'row' },
  todayNeverDone: { screen: 'today', kind: 'row' },
  todayNoFelt: { screen: 'today', kind: 'row' },
  todayNoEstimateRom: { screen: 'today', kind: 'row' },
  todayNoEstimateSpec: { screen: 'today', kind: 'row' },
  todayNoEstimateModel: { screen: 'today', kind: 'row' },

  sessionBack: { screen: 'session', kind: 'action' },
  sessionEmpty: { screen: 'session', kind: 'statement', slot: 'statement' },
  sessionNext: { screen: 'session', kind: 'row' },
  sessionLog: { screen: 'session', kind: 'action' },
  sessionFinish: { screen: 'session', kind: 'action' },
  sessionKeptHere: { screen: 'session', kind: 'status' },
  sessionNotSaved: { screen: 'session', kind: 'error' },
  sessionSkipped: { screen: 'session', kind: 'status' },
  sessionUnfinished: { screen: 'session', kind: 'status' },
  sessionCloseHeading: { screen: 'session', kind: 'heading' },
  sessionCloseHint: { screen: 'session', kind: 'status' },
  sessionError: { screen: 'session', kind: 'error' },
  sessionPause: { screen: 'session', kind: 'action' },
  sessionRowNotLogged: { screen: 'session', kind: 'status' },
  sessionRestShrink: { screen: 'session', kind: 'action' },
  sessionRestExtend: { screen: 'session', kind: 'action' },
  sessionRestSkip: { screen: 'session', kind: 'action' },
  sessionElapsedLabel: { screen: 'session', kind: 'heading' },

  setLoadHeading: { screen: 'set', kind: 'heading' },
  setKindHeading: { screen: 'set', kind: 'heading' },
  setLoadBands: { screen: 'set', kind: 'action' },
  setLoadMass: { screen: 'set', kind: 'action' },
  setBandsHeading: { screen: 'set', kind: 'heading' },
  setRangeHeading: { screen: 'set', kind: 'heading' },
  setRepsHeading: { screen: 'set', kind: 'heading' },
  setReserveHeading: { screen: 'set', kind: 'heading' },
  setReserveNote: { screen: 'set', kind: 'row' },
  setTempoHeading: { screen: 'set', kind: 'heading' },
  setPlatformHeading: { screen: 'set', kind: 'heading' },
  setSpacersHeading: { screen: 'set', kind: 'heading' },
  setSave: { screen: 'set', kind: 'action' },
  setUnsent: { screen: 'set', kind: 'status' },
  setErrorRomMissing: { screen: 'set', kind: 'row' },
  setErrorSpecMissing: { screen: 'set', kind: 'row' },
  setErrorModelMissing: { screen: 'set', kind: 'row' },
  setEstimateHeading: { screen: 'set', kind: 'heading' },
  setStackSetupHeading: { screen: 'set', kind: 'heading' },
  setCopiesHeading: { screen: 'set', kind: 'heading' },
  setOrientationHeading: { screen: 'set', kind: 'heading' },
  setSingle: { screen: 'set', kind: 'action' },
  setDoubled: { screen: 'set', kind: 'action' },
  setOrientationLongways: { screen: 'set', kind: 'action' },
  setOrientationShortways: { screen: 'set', kind: 'action' },
  setRopeLoopsHeading: { screen: 'set', kind: 'heading' },
  setRpeHeading: { screen: 'set', kind: 'heading' },
  setAttachmentHeading: { screen: 'set', kind: 'heading' },
  setAttachmentAdd: { screen: 'set', kind: 'action' },
  setAttachmentOtherHint: { screen: 'set', kind: 'status' },
  setBandAdd: { screen: 'set', kind: 'action' },
  setMassBodyweightNote: { screen: 'set', kind: 'status' },
  setRemove: { screen: 'set', kind: 'action' },
  setMoveUp: { screen: 'set', kind: 'action' },
  setBlockedNoBand: { screen: 'set', kind: 'status' },

  historyHeading: { screen: 'history', kind: 'heading' },
  historyEmpty: { screen: 'history', kind: 'statement', slot: 'statement' },
  historyEffortHeading: { screen: 'history', kind: 'heading' },
  historyError: { screen: 'history', kind: 'error' },
  historyFilterAll: { screen: 'history', kind: 'action' },
  historyFilterComplete: { screen: 'history', kind: 'action' },
  historyFilterUnfinished: { screen: 'history', kind: 'action' },
  historyNotLogged: { screen: 'history', kind: 'row' },
  historyLegacy: { screen: 'history', kind: 'status' },

  effortColSession: { screen: 'history', kind: 'row' },
  effortColFelt: { screen: 'history', kind: 'row' },
  effortColStrength: { screen: 'history', kind: 'row' },
  effortColHr: { screen: 'history', kind: 'row' },
  effortColStrain: { screen: 'history', kind: 'row' },
  effortColDelta: { screen: 'history', kind: 'row' },
  effortNoteDash: { screen: 'history', kind: 'row' },
  effortNoteDelta: { screen: 'history', kind: 'row' },
  effortNoteStrain: { screen: 'history', kind: 'row' },
  effortLineHeading: { screen: 'history', kind: 'heading' },
  effortEmpty: { screen: 'history', kind: 'statement', slot: 'statement' },
  effortError: { screen: 'history', kind: 'error' },

  exerciseHeading: { screen: 'exercise', kind: 'heading' },
  exerciseEmpty: { screen: 'exercise', kind: 'statement', slot: 'statement' },
  exerciseStepsHeading: { screen: 'exercise', kind: 'heading' },
  exerciseCuesHeading: { screen: 'exercise', kind: 'heading' },
  exerciseLastHeading: { screen: 'exercise', kind: 'heading' },
  exerciseChartHeading: { screen: 'exercise', kind: 'heading' },
  exerciseDemoHeading: { screen: 'exercise', kind: 'heading' },
  exerciseWatchOnWeb: { screen: 'exercise', kind: 'row' },
  exerciseError: { screen: 'exercise', kind: 'error' },
  exerciseGapSteps: { screen: 'exercise', kind: 'row' },
  exerciseGapCues: { screen: 'exercise', kind: 'row' },
  exerciseGapDemo: { screen: 'exercise', kind: 'row' },
  exerciseChartMass: { screen: 'exercise', kind: 'action' },
  exerciseChartWork: { screen: 'exercise', kind: 'action' },
  exerciseChartNone: { screen: 'exercise', kind: 'row' },

  equipmentHeading: { screen: 'equipment', kind: 'heading' },
  equipmentEmpty: { screen: 'equipment', kind: 'statement', slot: 'statement' },
  equipmentAddBand: { screen: 'equipment', kind: 'action' },
  equipmentNotRated: { screen: 'equipment', kind: 'status' },
  equipmentNotEntered: { screen: 'equipment', kind: 'unit' },
  equipmentError: { screen: 'equipment', kind: 'error' },
  equipmentLoadError: { screen: 'equipment', kind: 'error' },
  equipmentFormHeading: { screen: 'equipment', kind: 'heading' },
  equipmentFieldLabel: { screen: 'equipment', kind: 'row' },
  equipmentFieldKind: { screen: 'equipment', kind: 'row' },
  equipmentFieldForceRest: { screen: 'equipment', kind: 'row' },
  equipmentFieldForceStretched: { screen: 'equipment', kind: 'row' },
  equipmentFieldRestLength: { screen: 'equipment', kind: 'row' },
  equipmentFieldStretchedLength: { screen: 'equipment', kind: 'row' },
  equipmentSave: { screen: 'equipment', kind: 'action' },
  equipmentCancel: { screen: 'equipment', kind: 'action' },
  equipmentLabelRequired: { screen: 'equipment', kind: 'row' },
  equipmentNumberRequired: { screen: 'equipment', kind: 'row' },
  equipmentForceOrder: { screen: 'equipment', kind: 'row' },
  equipmentLengthOrder: { screen: 'equipment', kind: 'row' },
} satisfies Record<keyof typeof copy, CopySlot>;

export type CopyKey = keyof typeof copy;

/**
 * Words, for the budget. `·` is a separator and marks such as `○` are glyphs, so
 * neither counts; a token counts when it carries a letter or a digit.
 */
export function words(text: string): string[] {
  return text.split(/[\s·]+/u).filter((token) => /[\p{L}\p{N}]/u.test(token));
}

// ── Formatters: the slots that compose a number ─────────────────────────────
//
// Every one of these owns its unit, so a caller cannot print a bare number and a
// model output cannot lose its `est.`. Appendix C's example is in the doc
// comment and is what the test measures against the row budget.

/** `3 min` — a measured door duration (§5.4 state 1). */
export function measuredMinutes(minutes: number): string {
  return `${minutes} min`;
}

/** `est. 42 min` — the honest-duration rule's state 2, always prefixed. */
export function estimatedMinutes(minutes: number): string {
  return `est. ${minutes} min`;
}

/** `—` — a door with no history and no prescription still opens. */
export const UNKNOWN_DURATION = '—';

/** `42 min · 6 exercises` — a door's metadata line. */
export function doorMeta(duration: string, exerciseCount: number): string {
  return `${duration} · ${exerciseCount} ${exerciseCount === 1 ? 'exercise' : 'exercises'}`;
}

/** `52 min · +2 sets core` — a door's metadata when the variant adds work. */
export function doorMetaFinisher(duration: string, sets: number, focus: string): string {
  return `${duration} · +${sets} sets ${focus}`;
}

/**
 * `Resume · Upper A · 22 min in · set 3 of 18` — the only starting option. The
 * `· N min in` part is dropped when the session has no elapsed clock yet, so the
 * row never prints a number it does not have.
 */
export function resumeRow(
  title: string,
  minutes: number | null,
  set: number,
  setCount: number,
): string {
  const elapsed = minutes === null ? '' : ` · ${minutes} min in`;
  return `${copy.todayResumeLabel} · ${title}${elapsed} · set ${set} of ${setCount}`;
}

/**
 * `White single, longways, bar, 2 spacers` — a band set's setup as the owner
 * rigged it: the stack and its doubling, the orientation, the attachments and the
 * spacer count. Null for a set with no stack, because a mass set has no setup to
 * describe and an invented one would be worse than the absence.
 */
export function setupLine(
  bands: ReadonlyArray<string>,
  doubled: boolean,
  orientation: string | null,
  attachmentSummary: string | null,
  spacers: number | null,
): string | null {
  if (bands.length === 0) return null;
  const parts = [`${bands.join(' + ')} ${doubled ? 'doubled' : 'single'}`];
  // 'unknown' and 'not_applicable' are stored states, not descriptions
  if (orientation !== null && orientation !== 'unknown' && orientation !== 'not_applicable') {
    parts.push(orientation);
  }
  if (attachmentSummary !== null) parts.push(attachmentSummary);
  if (spacers !== null) parts.push(`${spacers} ${spacers === 1 ? 'spacer' : 'spacers'}`);
  return parts.join(', ');
}

/**
 * `last: 10 reps · est. 41 lbf mean · 24 in stroke` — the last performance of a
 * movement, with whatever the estimate was taken at. The caller supplies the
 * tail, so a mass set and a band set each say their own load and neither invents
 * the other's.
 */
export function lastSetLine(reps: number, parts: ReadonlyArray<string>): string {
  const tail = parts.length === 0 ? '' : ` · ${parts.join(' · ')}`;
  return `last: ${reps} reps${tail}`;
}

/** `est. 41 lbf mean` — the model's mean force, prefixed as the estimate it is. */
export function meanForceLine(newtons: number): string {
  return `est. ${lbfLabel(newtons)} mean`;
}

/** `24 in stroke` — the sweep the estimate was taken at; null when none was recorded. */
export function strokeLine(mm: number | null): string | null {
  return mm === null ? null : `${inchesLabel(mm)} stroke`;
}

/** Joules as inch-pounds-force: 1 in·lbf = 0.0254 m × 4.448 221 6 N. */
export const IN_LBF_PER_J = 1 / (0.0254 * N_PER_LBF);

/** `8,452 in·lbf` — modelled work in the unit the owner reads it in. */
export function workInLbf(joules: number): string {
  return `${new Intl.NumberFormat('en-US').format(Math.round(joules * IN_LBF_PER_J))} in·lbf`;
}

/**
 * `8 sets · est. 8,452 in·lbf · mean 30.3 lbf` — the band-work row's value: the
 * sets that used bands, the modelled work they did and the mean force of them.
 * A total is only printed when a stored interval produced it.
 */
export function bandWorkLine(
  sets: number,
  workJ: number | null,
  meanForceN: number | null,
): string {
  const parts = [`${sets} ${sets === 1 ? 'set' : 'sets'}`];
  if (workJ !== null) parts.push(`est. ${workInLbf(workJ)}`);
  if (meanForceN !== null) parts.push(`mean ${lbfLabel(meanForceN)}`);
  return parts.join(' · ');
}

/** `8 sets · 3 with bands · 2 skipped` — the per-set accordion's summary line. */
export function setCountsLine(logged: number, withBands: number, skipped: number): string {
  const parts = [`${logged} ${logged === 1 ? 'set' : 'sets'}`];
  parts.push(withBands === 0 ? 'no bands' : `${withBands} with bands`);
  if (skipped > 0) parts.push(`${skipped} skipped`);
  return parts.join(' · ');
}

/** `est. 30.3→40 lbf · 8,452 in·lbf` — the force accordion's summary line. */
export function forceIntervalLine(loN: number, hiN: number, workJ: number | null): string {
  const range = `est. ${lbfNumber(loN)}→${lbfNumber(hiN)} lbf`;
  return workJ === null ? range : `${range} · ${workInLbf(workJ)}`;
}

/**
 * `felt 7/10 · Δ +1.5 · calibration` — the effort row's own words. The delta is
 * felt effort minus the modelled load on the same 0–10 scale, and the block says
 * what it is: calibration, not a grade.
 */
export function feltCalibrationLine(felt: number, delta: number | null): string {
  const signed = delta === null ? '' : ` · Δ ${delta > 0 ? '+' : ''}${delta.toFixed(1)}`;
  return `felt ${felt}/10${signed} · calibration`;
}

/** `Z Press · 7 sessions · best 12 reps` — the exercise-history summary line. */
export function exerciseHistoryLine(
  name: string,
  sessions: number,
  bestReps: number | null,
): string {
  const parts = [name, `${sessions} ${sessions === 1 ? 'session' : 'sessions'}`];
  if (bestReps !== null) parts.push(`best ${bestReps} reps`);
  return parts.join(' · ');
}

/** `6 sessions · last Tue 9 Dec` — History's count and the one fact that matters. */
export function historyMeta(count: number, last: string | null): string {
  const head = sessionsMeta(count);
  return last === null ? head : `${head} · last ${dayStamp(last)}`;
}

/** `"left shoulder tight, kept it light"` — a note, quoted, shortened to a line. */
export function quotedNote(note: string): string {
  const text = note.length > 48 ? `${note.slice(0, 47).trimEnd()}…` : note;
  return `"${text}"`;
}

/** `Rest 1:12 · next: set 3, 8 reps` — the rest block's single line. */
export function restBlock(remaining: string, set: number, reps: number): string {
  return `Rest ${remaining} · next: set ${set}, ${reps} reps`;
}

/** `Rest 1:12 · next: set 3` — the same line when the prescription has no rep count. */
export function restBlockNoReps(remaining: string, set: number): string {
  return `Rest ${remaining} · next: set ${set}`;
}

/** `22:41` — the elapsed clock, minutes:seconds, tabular (a counting number never shifts). */
export function elapsedClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`;
}

/** `42 min left` / `est. 18 min left` — the honest-duration rule, on the session head. */
export function timeLeft(minutes: number, basis: 'measured' | 'estimated'): string {
  return basis === 'measured' ? `${minutes} min left` : `est. ${minutes} min left`;
}

/**
 * `per 11.8 in stroke — remembered` — the stroke the estimate was taken at, when
 * it is the last one the owner actually saved (§12: ROM is remembered, not typed).
 */
export function strokeRemembered(inches: number): string {
  return `per ${inches} in stroke — remembered`;
}

/** `per 11.8 in stroke — model default` — nothing was remembered, so the default is named. */
export function strokeDefault(inches: number): string {
  return `per ${inches} in stroke — model default`;
}

/** `per 11.8 in stroke — as logged` — a saved set, estimated at the sweep it recorded. */
export function strokeLogged(inches: number): string {
  return `per ${inches} in stroke — as logged`;
}

/** `est. 21–35 lbf · 208 J` — the interval and the work, both model outputs. */
export function setEstimate(loLbf: number, hiLbf: number, workJ: number): string {
  return `est. ${loLbf}–${hiLbf} lbf · ${workJ} J`;
}

/**
 * `304 mm remembered` — the secondary note; the primary readout is inches.
 *
 * The words follow the source rather than assuming one: a sweep the model had to
 * default is *not* remembered, and saying it was would be the one thing the
 * estimate line exists to prevent (§12). A saved set's own sweep is `as logged`,
 * because that is where the number came from — not from a memory of it.
 */
export function romNote(
  mm: number,
  source: 'logged' | 'remembered' | 'last' | 'from_exercise' | 'default',
): string | null {
  if (source === 'default') return null;
  return source === 'logged' ? `${mm} mm as logged` : `${mm} mm remembered`;
}

/** `12 in` — the range of motion as the owner reads it. */
export function rangeOfMotion(inches: number): string {
  return `${inches} in`;
}

/** `Last trained 9 days ago · Wed 2 Dec · one set counts as a session` — the lapse line (§5.1). */
export function lapseLine(days: number, stamp: string): string {
  return `Last trained ${days} ${days === 1 ? 'day' : 'days'} ago · ${stamp} · one set counts as a session`;
}

/** `12 sessions` — the History row's value (a count, so zero is honest here). */
export function sessionsMeta(count: number): string {
  return `${count} ${count === 1 ? 'session' : 'sessions'}`;
}

/**
 * `5 bands · 3 plates · 3 used` — the Equipment row's value: what is on the wall,
 * and how much of it a logged set has actually pulled. `—` when there is nothing
 * to count.
 */
export function equipmentMeta(bands: number, plates: number, used: number): string {
  const parts: string[] = [];
  if (bands > 0) parts.push(`${bands} ${bands === 1 ? 'band' : 'bands'}`);
  if (plates > 0) parts.push(`${plates} ${plates === 1 ? 'plate' : 'plates'}`);
  if (bands > 0) parts.push(`${used} used`);
  return parts.length === 0 ? UNKNOWN_DURATION : parts.join(' · ');
}

/** `showing 18:04 · sets stay here` — the stale/offline status line (§6). */
export function showingLine(clock: string): string {
  return `showing ${clock} · sets stay here`;
}

/** The two name lists `dayStamp` reads; they live above it because it is called at module init. */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** `Sun 13 Dec` — a date stamp, TZ-independent: read the key's own parts, never a local Date. */
export function dayStamp(key: string): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return `${WEEKDAYS[date.getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}

/** `8 reps · White single · 2 RIR` — a saved set's row, in that order. */
export function loggedSetRow(reps: number, band: string | null, rir: number | null): string {
  const parts = [`${reps} reps`];
  if (band !== null) parts.push(band);
  if (rir !== null) parts.push(`${rir} RIR`);
  return parts.join(' · ');
}

/** `offline · 2 sets kept here` — one status line, all rows still readable. */
export function offlineLine(kept: number): string {
  return `offline · ${kept} ${kept === 1 ? 'set' : 'sets'} ${copy.sessionKeptHere}`;
}

/** `read is 3 h old` — a stale read states its age (§6). */
export function staleRead(age: string): string {
  return `read is ${age} old`;
}

// ── History, Exercise, Equipment (W7) ───────────────────────────────────────
//
// The three screens of §5 that read the finished session tree. Their numbers
// follow the same rule as the rest: the unit is the formatter's, and a missing
// fact is an em dash rather than a confident zero.

/** `Wed 2 Dec · 42 min` — a session row's metadata; `—` when no duration was recorded. */
export function sessionMeta(date: string, durationMin: number | null): string {
  return `${date} · ${durationMin === null ? UNKNOWN_DURATION : measuredMinutes(durationMin)}`;
}

/**
 * `6 sets` for a finished session, `3 of 18 sets` for one still open — the
 * second form is why an unfinished row never needs a percentage or a verdict.
 */
export function setsValue(logged: number, total: number): string {
  if (logged === total) return `${logged} ${logged === 1 ? 'set' : 'sets'}`;
  return `${logged} of ${total} sets`;
}

/**
 * `6 sets · est. 1,240 J` — a receipt's totals. The work total appears only
 * when the session has one: a bodyweight session has no joule figure, and an
 * unfinished one is not summarised (§6).
 */
export function receiptTotals(logged: number, workJ: number | null): string {
  const base = setsValue(logged, logged);
  return workJ === null ? base : `${base} · est. ${formatNumber(workJ, 0)} J`;
}

/** `3 × 8` — the prescription as written; `—` when the slot carries none. */
export function prescription(targetSets: number | null, targetReps: string | null): string {
  if (targetSets === null || targetReps === null) return UNKNOWN_DURATION;
  return `${targetSets} × ${targetReps}`;
}

/**
 * `45 lb` — a mass set's load in the owner's units, and `bodyweight` for the
 * zero case: a bodyweight set records `kg = 0`, and zero is never printed as a
 * measured load (§8.3 invariant 1).
 */
export function massLoad(kg: number): string {
  return kg === 0 ? 'bodyweight' : `${formatNumber(kgToLb(kg), 1)} lb`;
}

/** `est. 20–40 lbf` — a modelled interval. The `est.` is not optional. */
export function intervalLbf(loLbf: number, hiLbf: number): string {
  return `est. ${Math.round(loLbf)}–${Math.round(hiLbf)} lbf`;
}

/** `8 reps` — a performed set's count, unit attached. */
export function repsValue(reps: number): string {
  return `${reps} ${reps === 1 ? 'rep' : 'reps'}`;
}

/** `Wed 2 Dec · 8 reps` — a Last-5 row's label: when, and how many. */
export function performanceLabel(date: string, reps: number): string {
  return `${date} · ${repsValue(reps)}`;
}

/**
 * `newest 24 lb · 4 sessions` — a chart's caption. One mode, its own unit, and
 * the count behind it, so a two-point line never reads as a trend.
 */
export function chartCaption(newest: string, sessions: number): string {
  return `newest ${newest} · ${sessions} ${sessions === 1 ? 'session' : 'sessions'}`;
}

/** `41 in · 0.5 in thick` — a band's published dimensions; `—` when none are entered. */
export function dimensions(lengthIn: number | null, thicknessIn: number | null): string {
  const parts: string[] = [];
  if (lengthIn !== null) parts.push(`${formatNumber(lengthIn, 1)} in`);
  if (thicknessIn !== null) parts.push(`${formatNumber(thicknessIn, 2)} in thick`);
  return parts.length === 0 ? UNKNOWN_DURATION : parts.join(' · ');
}

/**
 * `Δ line needs five matched sessions · 2 so far` — the calibration line's
 * withheld state (W8). It says the count rather than leaving a blank panel: a
 * line through two points is a slope, not a trend, and the note is how the
 * block stays honest while the felt half is still accumulating.
 */
export function effortLineNote(matched: number): string {
  return `Δ line needs five matched sessions · ${matched} so far`;
}

/** `Band` / `Free weight` — an equipment kind in the owner's words, not the schema's. */
export function kindLabel(kind: EquipmentKind): string {
  switch (kind) {
    case 'band':
      return 'Band';
    case 'free_weight':
      return 'Free weight';
    case 'machine':
      return 'Machine';
    case 'bodyweight':
      return 'Bodyweight';
    case 'platform':
      return 'Platform';
  }
}

/**
 * Appendix C's rendered example for each formatter, so the test can hold the
 * composed string to the same row budget as a literal.
 */
export const EXAMPLES = {
  measuredMinutes: measuredMinutes(3),
  estimatedMinutes: estimatedMinutes(42),
  doorMeta: doorMeta(measuredMinutes(42), 6),
  doorMetaFinisher: doorMetaFinisher(measuredMinutes(52), 2, 'core'),
  resumeRow: resumeRow('Upper A', 22, 3, 18),
  setupLine: setupLine(['White'], false, 'longways', 'bar', 2) ?? '',
  lastSetLine: lastSetLine(10, ['est. 41 lbf mean', '24 in stroke']),
  meanForceLine: meanForceLine(124.5),
  strokeLine: strokeLine(300) ?? '',
  workInLbf: workInLbf(208),
  bandWorkLine: bandWorkLine(8, 208, 124.5),
  setCountsLine: setCountsLine(8, 3, 2),
  forceIntervalLine: forceIntervalLine(93, 156, 208),
  feltCalibrationLine: feltCalibrationLine(7, 1.5),
  exerciseHistoryLine: exerciseHistoryLine('Z Press', 7, 12),
  historyMeta: historyMeta(6, '2026-12-09'),
  quotedNote: quotedNote('left shoulder tight, kept it light'),
  restBlock: restBlock('1:12', 3, 8),
  restBlockNoReps: restBlockNoReps('1:12', 3),
  elapsedClock: elapsedClock(1361),
  timeLeft: timeLeft(18, 'estimated'),
  strokeRemembered: strokeRemembered(11.8),
  strokeDefault: strokeDefault(11.8),
  strokeLogged: strokeLogged(11.8),
  setEstimate: setEstimate(21, 35, 208),
  romNote: romNote(304, 'last'),
  rangeOfMotion: rangeOfMotion(12),
  loggedSetRow: loggedSetRow(8, 'White single', 2),
  offlineLine: offlineLine(2),
  staleRead: staleRead('3 h'),
  sessionsMeta: sessionsMeta(12),
  equipmentMeta: equipmentMeta(5, 3, 3),
  showingLine: showingLine('18:04'),
  dayStamp: dayStamp('2026-12-13'),
  sessionMeta: sessionMeta('Wed 2 Dec', 42),
  setsValue: setsValue(3, 18),
  receiptTotals: receiptTotals(6, 1240.4),
  prescription: prescription(3, '8'),
  massLoad: massLoad(20.41165665),
  intervalLbf: intervalLbf(21.4, 35.1),
  repsValue: repsValue(8),
  performanceLabel: performanceLabel('Wed 2 Dec', 8),
  chartCaption: chartCaption('24 lb', 4),
  dimensions: dimensions(41, 0.5),
  kindLabel: kindLabel('free_weight'),
  effortLineNote: effortLineNote(2),
} as const;

export type FormatterName = keyof typeof EXAMPLES;

/** The screen each formatter renders on. */
export const FORMATTER_SCREENS: Record<FormatterName, CopyScreen> = {
  measuredMinutes: 'today',
  estimatedMinutes: 'today',
  doorMeta: 'today',
  doorMetaFinisher: 'today',
  resumeRow: 'today',
  setupLine: 'today',
  lastSetLine: 'today',
  meanForceLine: 'today',
  strokeLine: 'today',
  workInLbf: 'today',
  bandWorkLine: 'today',
  setCountsLine: 'today',
  forceIntervalLine: 'today',
  feltCalibrationLine: 'today',
  exerciseHistoryLine: 'today',
  historyMeta: 'today',
  quotedNote: 'today',
  restBlock: 'session',
  restBlockNoReps: 'session',
  elapsedClock: 'session',
  timeLeft: 'session',
  strokeRemembered: 'set',
  strokeDefault: 'set',
  strokeLogged: 'set',
  setEstimate: 'set',
  romNote: 'set',
  rangeOfMotion: 'set',
  loggedSetRow: 'session',
  offlineLine: 'session',
  staleRead: 'history',
  sessionsMeta: 'today',
  equipmentMeta: 'today',
  showingLine: 'today',
  dayStamp: 'today',
  sessionMeta: 'history',
  setsValue: 'history',
  receiptTotals: 'history',
  prescription: 'history',
  massLoad: 'history',
  intervalLbf: 'exercise',
  repsValue: 'exercise',
  performanceLabel: 'exercise',
  chartCaption: 'exercise',
  dimensions: 'equipment',
  kindLabel: 'equipment',
  effortLineNote: 'history',
};

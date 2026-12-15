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
  todayIfThenChange: 'Change',
  todayHistoryRow: 'History',
  todayEquipmentRow: 'Equipment',
  todayError: "Couldn't load today · Retry",
  todayTitle: 'Workouts',
  todayWeekLabel: 'This week',
  todayWeekRecorded: 'recorded',
  todayWeekToday: 'today',
  todayWeekNothing: 'nothing',
  todayPaused: 'paused',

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
  historyEmpty: 'No sessions yet — history starts with one set',
  historyEffortHeading: 'Calibration, not a score',
  historyError: "Couldn't load history · Retry",

  // ── Exercise (`/workouts/exercise/$exerciseId`) ────────────────────────────
  exerciseEmpty: 'Never logged — no performances yet',
  exerciseStepsHeading: 'Steps',
  exerciseCuesHeading: 'Cues',
  exerciseLastHeading: 'Last 5',
  exerciseChartHeading: 'Chart',
  exerciseDemoHeading: 'Demo',
  exerciseWatchOnWeb: 'Watch on web',
  exerciseError: "Couldn't load this movement · Retry",

  // ── Equipment (`/workouts/equipment`) ──────────────────────────────────────
  equipmentEmpty: 'No equipment yet',
  equipmentAddBand: 'Add a band',
  equipmentNotRated: 'not rated',
  equipmentNotEntered: '— not entered',
  equipmentError: "Couldn't save this item · Retry",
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
  todayIfThenChange: { screen: 'today', kind: 'action' },
  todayHistoryRow: { screen: 'today', kind: 'row' },
  todayEquipmentRow: { screen: 'today', kind: 'row' },
  todayError: { screen: 'today', kind: 'error' },
  todayTitle: { screen: 'today', kind: 'heading' },
  todayWeekLabel: { screen: 'today', kind: 'heading' },
  todayWeekRecorded: { screen: 'today', kind: 'status' },
  todayWeekToday: { screen: 'today', kind: 'status' },
  todayWeekNothing: { screen: 'today', kind: 'status' },
  todayPaused: { screen: 'today', kind: 'status' },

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

  historyEmpty: { screen: 'history', kind: 'statement', slot: 'statement' },
  historyEffortHeading: { screen: 'history', kind: 'heading' },
  historyError: { screen: 'history', kind: 'error' },

  exerciseEmpty: { screen: 'exercise', kind: 'statement', slot: 'statement' },
  exerciseStepsHeading: { screen: 'exercise', kind: 'heading' },
  exerciseCuesHeading: { screen: 'exercise', kind: 'heading' },
  exerciseLastHeading: { screen: 'exercise', kind: 'heading' },
  exerciseChartHeading: { screen: 'exercise', kind: 'heading' },
  exerciseDemoHeading: { screen: 'exercise', kind: 'heading' },
  exerciseWatchOnWeb: { screen: 'exercise', kind: 'row' },
  exerciseError: { screen: 'exercise', kind: 'error' },

  equipmentEmpty: { screen: 'equipment', kind: 'statement', slot: 'statement' },
  equipmentAddBand: { screen: 'equipment', kind: 'action' },
  equipmentNotRated: { screen: 'equipment', kind: 'status' },
  equipmentNotEntered: { screen: 'equipment', kind: 'unit' },
  equipmentError: { screen: 'equipment', kind: 'error' },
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

/** `If Sunday morning → Upper A` — a hint, not a plan. */
export function ifThenRow(condition: string, title: string): string {
  return `If ${condition} → ${title}`;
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

/** `est. 21–35 lbf · 208 J` — the interval and the work, both model outputs. */
export function setEstimate(loLbf: number, hiLbf: number, workJ: number): string {
  return `est. ${loLbf}–${hiLbf} lbf · ${workJ} J`;
}

/**
 * `304 mm remembered` — the secondary note; the primary readout is inches.
 *
 * The words follow the source rather than assuming one: a sweep the model had to
 * default is *not* remembered, and saying it was would be the one thing the
 * estimate line exists to prevent (§12).
 */
export function romNote(mm: number, source: 'last' | 'device' | 'default'): string | null {
  return source === 'default' ? null : `${mm} mm remembered`;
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

/** `5 bands · 3 plates` — the Equipment row's value; `—` when there is nothing to count. */
export function equipmentMeta(bands: number, plates: number): string {
  const parts: string[] = [];
  if (bands > 0) parts.push(`${bands} ${bands === 1 ? 'band' : 'bands'}`);
  if (plates > 0) parts.push(`${plates} ${plates === 1 ? 'plate' : 'plates'}`);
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
  ifThenRow: ifThenRow('Sunday morning', 'Upper A'),
  restBlock: restBlock('1:12', 3, 8),
  restBlockNoReps: restBlockNoReps('1:12', 3),
  elapsedClock: elapsedClock(1361),
  timeLeft: timeLeft(18, 'estimated'),
  strokeRemembered: strokeRemembered(11.8),
  strokeDefault: strokeDefault(11.8),
  setEstimate: setEstimate(21, 35, 208),
  romNote: romNote(304, 'last'),
  rangeOfMotion: rangeOfMotion(12),
  loggedSetRow: loggedSetRow(8, 'White single', 2),
  offlineLine: offlineLine(2),
  staleRead: staleRead('3 h'),
  sessionsMeta: sessionsMeta(12),
  equipmentMeta: equipmentMeta(5, 3),
  showingLine: showingLine('18:04'),
  dayStamp: dayStamp('2026-12-13'),
} as const;

export type FormatterName = keyof typeof EXAMPLES;

/** The screen each formatter renders on. */
export const FORMATTER_SCREENS: Record<FormatterName, CopyScreen> = {
  measuredMinutes: 'today',
  estimatedMinutes: 'today',
  doorMeta: 'today',
  doorMetaFinisher: 'today',
  resumeRow: 'today',
  ifThenRow: 'today',
  restBlock: 'session',
  restBlockNoReps: 'session',
  elapsedClock: 'session',
  timeLeft: 'session',
  strokeRemembered: 'set',
  strokeDefault: 'set',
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
};

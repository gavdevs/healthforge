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
  sessionCloseHeading: 'How hard was that? 0–10 · skip',
  sessionError: "Couldn't load this session · Retry",

  // ── Set (`/workouts/session/$ref/set/$position`) ───────────────────────────
  setLoadHeading: 'Load',
  setLoadBands: 'Bands',
  setLoadMass: 'Mass',
  setBandsHeading: 'Bands',
  setRangeHeading: 'Range of motion',
  setRepsHeading: 'Reps',
  setReserveHeading: 'Reserve (RIR)',
  setReserveNote: '0 is failure',
  setTempoHeading: 'Tempo',
  setPlatformHeading: 'Platform',
  setSpacersHeading: 'spacers',
  setSave: 'Save set',
  setUnsent: 'unsent',
  setErrorRomMissing: 'no estimate — ROM missing',
  setErrorSpecMissing: 'no estimate — band spec missing',
  setErrorModelMissing: 'no estimate — model missing',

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
  todayHistoryRow: { screen: 'today', kind: 'row' },
  todayEquipmentRow: { screen: 'today', kind: 'row' },
  todayError: { screen: 'today', kind: 'error' },
  todayTitle: { screen: 'today', kind: 'heading' },
  todayWeekLabel: { screen: 'today', kind: 'heading' },
  todayWeekRecorded: { screen: 'today', kind: 'status' },
  todayWeekToday: { screen: 'today', kind: 'status' },
  todayWeekNothing: { screen: 'today', kind: 'status' },
  todayPaused: { screen: 'today', kind: 'status' },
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
  sessionError: { screen: 'session', kind: 'error' },

  setLoadHeading: { screen: 'set', kind: 'heading' },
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

/** `est. 21–35 lbf · 208 J` — the interval and the work, both model outputs. */
export function setEstimate(loLbf: number, hiLbf: number, workJ: number): string {
  return `est. ${loLbf}–${hiLbf} lbf · ${workJ} J`;
}

/** `304 mm stored` — the secondary note; the primary readout is inches. */
export function storedRom(mm: number): string {
  return `${mm} mm stored`;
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
  setEstimate: setEstimate(21, 35, 208),
  storedRom: storedRom(304),
  rangeOfMotion: rangeOfMotion(12),
  loggedSetRow: loggedSetRow(8, 'White single', 2),
  offlineLine: offlineLine(2),
  staleRead: staleRead('3 h'),
  sessionsMeta: sessionsMeta(12),
  equipmentMeta: equipmentMeta(5, 3, 3),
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
  setEstimate: 'set',
  storedRom: 'set',
  rangeOfMotion: 'set',
  loggedSetRow: 'session',
  offlineLine: 'session',
  staleRead: 'history',
  sessionsMeta: 'today',
  equipmentMeta: 'today',
  showingLine: 'today',
  dayStamp: 'today',
};

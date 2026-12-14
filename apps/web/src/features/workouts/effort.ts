// The effort calibration block's model (rebuild §5 History, W8) — felt and
// measured kept apart, Δ signed, one line over 28 days.
//
// The card's acceptance line is the whole design: **missing = —; Δ labelled
// calibration; no grade, no colour by good/bad.** So every function here has
// one job, and none of them has an opinion:
//
// - `felt` is the owner's own 0–10 rating; a session that skipped the question
//   is a dash, and it is never back-filled from per-set RIR (that would make Δ
//   zero by construction and teach nothing);
// - `strength` and `hr` are the modelled halves of the effort index, each on its
//   own 0–100, and `strain` is the device's own 0–21 — copied, never rescaled;
// - `Δ` is felt minus strength read on the same 0–10 scale, signed and one
//   decimal. It is calibration: the number that tells the owner whether his
//   sense of reserve matches what he actually did. No grade, no threshold, and
//   no colour: a positive Δ and a negative Δ are the same ink;
// - the line is drawn only once five sessions are matched. Two points make a
//   slope, not a trend, and the block says so with a count instead of drawing
//   one.
//
// Pure functions, so the acceptance line is a test over fixtures rather than a
// screenshot — the same choice W7's receipt model made.

import {
  EFFORT_WINDOW_DAYS,
  type WorkoutEffortRowView,
  type WorkoutEffortView,
} from '@healthforge/shared/schemas';

import { shortDateLabel } from '../../lib/workoutToday';
import { chartCaption, copy, effortLineNote, UNKNOWN_DURATION } from './copy';

/** §5's window — the schema's own constant, so the block cannot ask for a span
 * the read does not default to. */
export const EFFORT_WINDOW = EFFORT_WINDOW_DAYS;

/**
 * The line's floor. Inherited from the shipped effort surface: five matched
 * sessions is where a Δ line is a trend instead of two points and a slope.
 */
export const EFFORT_LINE_MIN = 5;

/** The table's columns, in reading order — owner's half first, then measured. */
export const EFFORT_COLUMNS: ReadonlyArray<{ readonly id: string; readonly label: string }> = [
  { id: 'session', label: copy.effortColSession },
  { id: 'felt', label: copy.effortColFelt },
  { id: 'strength', label: copy.effortColStrength },
  { id: 'hr', label: copy.effortColHr },
  { id: 'strain', label: copy.effortColStrain },
  { id: 'delta', label: copy.effortColDelta },
];

/** One session as the table renders it: a label and five value cells. */
export interface EffortRow {
  readonly ref: string;
  /** `2 Dec · Upper A` */
  readonly label: string;
  readonly felt: string;
  readonly strength: string;
  readonly hr: string;
  readonly strain: string;
  readonly delta: string;
}

/** Up to one decimal, trailing `.0` dropped (62 → 62, 48.5 → 48.5). */
export function oneDecimal(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** Felt is a 0–10 rating: it prints on its own scale, always one decimal. */
export function feltCell(felt: number | null): string {
  return felt === null ? UNKNOWN_DURATION : felt.toFixed(1);
}

/** The strength estimate is an index value: whole numbers unless it has halves. */
export function strengthCell(strength: number | null): string {
  return strength === null ? UNKNOWN_DURATION : oneDecimal(strength);
}

export function hrCell(hr: number | null): string {
  return hr === null ? UNKNOWN_DURATION : oneDecimal(hr);
}

/** Device strain is copied verbatim, one decimal, on the device's own scale. */
export function strainCell(strain: number | null): string {
  return strain === null ? UNKNOWN_DURATION : strain.toFixed(1);
}

/**
 * `+0.8` / `-1.2` / `0.0` — the sign is part of the fact, so a match reads as a
 * real zero and never as a dash. ASCII signs keep the value copyable and
 * sortable; the only zero this prints is a measured one.
 */
export function signedDelta(delta: number): string {
  const magnitude = Math.abs(delta).toFixed(1);
  if (delta > 0) return `+${magnitude}`;
  if (delta < 0) return `-${magnitude}`;
  return magnitude;
}

export function deltaCell(delta: number | null): string {
  return delta === null ? UNKNOWN_DURATION : signedDelta(delta);
}

/** One calibration row, straight from the read's fields. */
export function effortRow(row: WorkoutEffortRowView): EffortRow {
  return {
    ref: row.ref,
    label: `${shortDateLabel(row.date)} · ${row.title}`,
    felt: feltCell(row.felt),
    strength: strengthCell(row.strength),
    hr: hrCell(row.hr),
    strain: strainCell(row.strain),
    delta: deltaCell(row.delta),
  };
}

/** Every row of the read, newest first (the read's own order, kept). */
export function effortRows(view: WorkoutEffortView | undefined): EffortRow[] {
  if (view === undefined) return [];
  return view.rows.map(effortRow);
}

// ── the 28-day Δ line ───────────────────────────────────────────────────────

/** One plotted Δ, oldest first, with the label the caption prints. */
export interface DeltaPoint {
  readonly date: string;
  readonly value: number;
  readonly label: string;
}

/**
 * The points of the line: rows with a Δ, oldest → newest. A session without a
 * felt rating contributes no point — the line never interpolates over a gap.
 */
export function deltaPoints(view: WorkoutEffortView | undefined): DeltaPoint[] {
  if (view === undefined) return [];
  const points: DeltaPoint[] = [];
  for (let index = view.rows.length - 1; index >= 0; index--) {
    const row = view.rows[index];
    if (row === undefined || row.delta === null) continue;
    points.push({ date: row.date, value: row.delta, label: signedDelta(row.delta) });
  }
  return points;
}

/** The line's own geometry: a 100 × 40 viewBox, one polyline, no second axis. */
export const DELTA_VIEWBOX = { width: 100, height: 40 } as const;

/** Half a point of head-room, so a flat line is not drawn on the frame. */
const DOMAIN_PAD = 0.5;

/**
 * The vertical domain, which always contains zero: the zero line is the whole
 * reference of this chart (a Δ of 0 is a match, not a floor), so a window that
 * excluded it would flatter every point.
 */
export function deltaDomain(points: readonly DeltaPoint[]): { lo: number; hi: number } {
  let lo = 0;
  let hi = 0;
  for (const point of points) {
    lo = Math.min(lo, point.value);
    hi = Math.max(hi, point.value);
  }
  return { lo: lo - DOMAIN_PAD, hi: hi + DOMAIN_PAD };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The y of a value in the viewBox (SVG y grows down). */
function deltaY(value: number, points: readonly DeltaPoint[]): number {
  const { lo, hi } = deltaDomain(points);
  const span = hi - lo;
  if (span === 0) return DELTA_VIEWBOX.height / 2;
  return DELTA_VIEWBOX.height - ((value - lo) / span) * DELTA_VIEWBOX.height;
}

/** The polyline for the series; a single matched session is one point. */
export function deltaPolyline(points: readonly DeltaPoint[]): string {
  if (points.length === 0) return '';
  return points
    .map((point, index) => {
      const x = points.length === 1 ? 50 : (index / (points.length - 1)) * DELTA_VIEWBOX.width;
      return `${round2(x)},${round2(deltaY(point.value, points))}`;
    })
    .join(' ');
}

/** Where the zero line sits — the one reference the chart draws. */
export function deltaZeroY(points: readonly DeltaPoint[]): number {
  return round2(deltaY(0, points));
}

/** The line is drawn only at the floor of five matched sessions. */
export function deltaLineReady(points: readonly DeltaPoint[]): boolean {
  return points.length >= EFFORT_LINE_MIN;
}

/**
 * The caption under the line: `newest +0.8 · 6 sessions`, or — below the floor —
 * the note that says how many are matched so far.
 */
export function deltaCaption(points: readonly DeltaPoint[]): string {
  const newest = points[points.length - 1];
  if (!deltaLineReady(points) || newest === undefined) return effortLineNote(points.length);
  return chartCaption(newest.label, points.length);
}

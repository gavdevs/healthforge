// Exercise's model — _how do I do this?_ (`docs/plans/workouts-rebuild.md` §5
// Exercise, §9.3, §9.5).
//
// The screen reads three things that already exist and composes nothing it
// cannot defend:
//
// 1. the library row and its authored guide (`exercises.get`) — steps, cues and
//    the demo link, with the guide's own `gaps` said out loud when a field was
//    never written;
// 2. the last five performances from the session tree
//    (`workoutSessions.recentPerformances`, W3) — one recalled set per session;
// 3. the movement's trend (`workoutSessions.exerciseHistory`), split by load
//    kind, because a kilogram e1RM and a joule of band work cannot share an
//    axis. **One mode is on screen at a time** — the chart renders exactly one
//    series, and the caption carries that series' own unit.
//
// Imperial first: a mass point is converted from stored kg to `lb` here, the
// band series is already joules, and no metric value leads a row.

import type {
  ExerciseDetailView,
  ExerciseHistoryPoint,
  ExerciseHistoryView,
  ForceBasis,
  WorkoutLastPerformanceView,
  WorkoutRecentPerformancesView,
} from '@healthforge/shared/schemas';
import { formatNumber, kgToLb } from '@healthforge/shared/utils';

import { newtonsToLbf } from '../../lib/imperial';
import { shortDateLabel } from '../../lib/workoutToday';
import { chartCaption, copy, intervalLbf, massLoad, performanceLabel } from './copy';
import { basisLine } from './history';

/** The two load kinds a chart may plot, and nothing else (§9.3). */
export type ChartMode = 'mass' | 'band';

export interface ChartModeView {
  readonly id: ChartMode;
  readonly label: string;
  readonly unit: string;
}

/** The chips of the chart, in reading order: mass first, then modelled work. */
export const CHART_MODES: readonly ChartModeView[] = [
  { id: 'mass', label: copy.exerciseChartMass, unit: 'lb' },
  { id: 'band', label: copy.exerciseChartWork, unit: 'J' },
];

/** A guide field's absence, in the guide's own words — never an invented step. */
export function gapWord(gap: 'instructions' | 'cues' | 'demo'): string {
  switch (gap) {
    case 'instructions':
      return copy.exerciseGapSteps;
    case 'cues':
      return copy.exerciseGapCues;
    case 'demo':
      return copy.exerciseGapDemo;
  }
}

/**
 * The items of a markdown list field. The library stores authored prose as
 * markdown (`1. …`, `- …`); the screen needs rows, so the markers come off and
 * empty lines are dropped. Nothing inside an item is rewritten — a step is the
 * owner's copy, not this module's.
 */
export function listItems(markdown: string | null): string[] {
  if (markdown === null) return [];
  return markdown
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) =>
      line
        .replace(/^(\d+[.)]|[-*•])\s+/u, '')
        .replace(/^\*\*(.*)\*\*$/u, '$1')
        .trim(),
    )
    .filter((line) => line.length > 0);
}

/** The plate safety sentence the guide carries verbatim on plate movements. */
const SAFETY_PATTERN = /step(?:ping)? off the plate/iu;

/**
 * Hoist the safety line out of the prose it hides in. The seed puts the plate
 * warning inside a step or a cue (it is authored as an item, not a field), so
 * the screen would otherwise bury the one sentence about getting hurt at the
 * bottom of a list. It is removed from where it was found and returned once.
 */
export function safetySplit(
  steps: readonly string[],
  cues: readonly string[],
): { steps: string[]; cues: string[]; safety: string | null } {
  let safety: string | null = null;
  const pick = (items: readonly string[]): string[] => {
    const kept: string[] = [];
    for (const item of items) {
      if (safety === null && SAFETY_PATTERN.test(item)) safety = item;
      else kept.push(item);
    }
    return kept;
  };
  const keptSteps = pick(steps);
  const keptCues = pick(cues);
  return { steps: keptSteps, cues: keptCues, safety };
}

/**
 * A prose list as renderable rows. The position is part of the identity — a
 * step's number is how the owner reads it, and two steps of a guide can share a
 * sentence — so the key is built here rather than from the JSX index.
 */
export function stepRows(
  items: readonly string[],
): Array<{ key: string; position: number; text: string }> {
  return items.map((text, index) => ({ key: `${index}:${text}`, position: index, text }));
}

/** What the guide section renders: its rows, or the gap that is missing. */
export interface GuideView {
  readonly steps: string[];
  readonly stepsGap: string | null;
  readonly cues: string[];
  readonly cuesGap: string | null;
  readonly safety: string | null;
  readonly demoUrl: string | null;
  readonly demoGap: string | null;
}

/** The guide, with the safety line hoisted and every gap named (§6). */
export function guideView(detail: ExerciseDetailView | undefined): GuideView | null {
  if (detail === undefined) return null;
  const steps = listItems(detail.guide.instructionsMd);
  const split = safetySplit(steps, listItems(detail.guide.cuesMd));
  return {
    steps: split.steps,
    stepsGap: detail.guide.gaps.includes('instructions') ? gapWord('instructions') : null,
    cues: split.cues,
    cuesGap: detail.guide.gaps.includes('cues') ? gapWord('cues') : null,
    safety: split.safety,
    demoUrl: detail.guide.demoUrl,
    demoGap: detail.guide.demoUrl === null ? gapWord('demo') : null,
  };
}

// ── the last five performances ──────────────────────────────────────────────

/** One row of the Last-5 table, with the unit already attached to every value. */
export interface PerformanceRow {
  readonly key: string;
  /** `Wed 2 Dec · 8 reps` */
  readonly label: string;
  /** the load in the owner's words — `White single`, `45 lb`, `bodyweight` */
  readonly load: string;
  /** `est. 21–35 lbf`, or the basis that is missing; em dash on a mass set */
  readonly estimate: string;
  /** the session the set was recalled from, so the row can open the receipt */
  readonly sessionRef: string;
}

/** The estimate for one recalled set: the stored snapshot, or why there is none. */
export function performanceEstimate(performance: WorkoutLastPerformanceView): string {
  if (performance.force !== null) {
    return intervalLbf(newtonsToLbf(performance.force.loN), newtonsToLbf(performance.force.hiN));
  }
  const basis: ForceBasis | null = performance.forceBasis;
  const line = basisLine(basis);
  if (line !== null) return line;
  // a mass set carries no band interval at all — an em dash, not an estimate
  return '—';
}

/** The Last-5 rows, newest first, exactly as the read hands them over. */
export function performanceRows(view: WorkoutRecentPerformancesView | undefined): PerformanceRow[] {
  if (view === undefined) return [];
  return view.performances.map((performance) => {
    const load =
      performance.bandSummary ?? (performance.kg === null ? '—' : massLoad(performance.kg));
    return {
      key: `${performance.sessionRef}:${performance.exercisePosition}:${performance.setPosition}`,
      label: performanceLabel(shortDateLabel(performance.date), performance.reps),
      load,
      estimate: performanceEstimate(performance),
      sessionRef: performance.sessionRef,
    };
  });
}

/** The movement has never been performed: no rows, and the screen says so. */
export function neverPerformed(view: WorkoutRecentPerformancesView | undefined): boolean {
  return view !== undefined && view.performances.length === 0;
}

// ── the chart: one mode at a time ───────────────────────────────────────────

/** One plotted point, in display units, with the label the caption prints. */
export interface ChartPoint {
  readonly date: string;
  readonly value: number;
  readonly label: string;
}

/** The unit a mode is plotted in — a function of the mode, never of the data. */
export function modeUnit(mode: ChartMode): string {
  return mode === 'mass' ? 'lb' : 'J';
}

/**
 * A stored point as the surface reads it. Mass is stored in kg and printed in
 * pounds (one decimal — an e1RM is an estimate, not a scale reading); band work
 * is stored in joules and has no imperial equivalent, so it keeps its unit and
 * its `est.` on the caption.
 */
export function displayPoint(point: ExerciseHistoryPoint, mode: ChartMode): ChartPoint {
  // the plotted value IS the printed value: a point that says `50 lb` is at 50,
  // so the line and its caption can never disagree by a rounding step
  if (mode === 'band') {
    const joules = round(point.value, 0);
    return { date: point.date, value: joules, label: `${formatNumber(joules, 0)} J` };
  }
  const lb = round(kgToLb(point.value), 1);
  return { date: point.date, value: lb, label: `${formatNumber(lb, 1)} lb` };
}

/** Round for display — one decimal on an e1RM, whole joules on band work. */
function round(value: number, dp: number): number {
  const factor = 10 ** dp;
  return Math.round(value * factor) / factor;
}

/** The points of one mode, ascending by date — never both series. */
export function chartPoints(view: ExerciseHistoryView | undefined, mode: ChartMode): ChartPoint[] {
  if (view === undefined) return [];
  return view.series[mode].map((point) => displayPoint(point, mode));
}

/** The chart's own geometry: a 100 × 40 viewBox, one polyline, no second axis. */
export const CHART_VIEWBOX = { width: 100, height: 40 } as const;

/**
 * The polyline for a series. A flat series is drawn down the middle rather than
 * divided by zero, and a single point becomes a one-point line (the marker).
 */
export function chartPolyline(points: readonly ChartPoint[]): string {
  if (points.length === 0) return '';
  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  return points
    .map((point, index) => {
      const x = points.length === 1 ? 50 : (index / (points.length - 1)) * CHART_VIEWBOX.width;
      const y =
        span === 0
          ? CHART_VIEWBOX.height / 2
          : CHART_VIEWBOX.height - ((point.value - min) / span) * CHART_VIEWBOX.height;
      return `${round2(x)},${round2(y)}`;
    })
    .join(' ');
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The caption under the one visible series: `newest 24 lb · 4 sessions`. */
export function chartCaptionFor(points: readonly ChartPoint[]): string {
  const newest = points[points.length - 1];
  if (newest === undefined) return copy.exerciseChartNone;
  return chartCaption(newest.label, points.length);
}

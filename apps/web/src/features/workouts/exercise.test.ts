import { describe, expect, it } from 'vitest';

import { copy } from './copy';
import {
  CHART_MODES,
  chartCaptionFor,
  chartPoints,
  chartPolyline,
  displayPoint,
  guideView,
  listItems,
  modeUnit,
  neverPerformed,
  performanceRows,
  safetySplit,
} from './exercise';
import { exerciseDetail, exerciseHistoryView, performance, recentPerformances } from './fixtures';

/**
 * W7's second and third acceptance lines live here: **one chart mode at a time**
 * and **imperial primary**.
 *
 * The chart is the place where a rebuild like this usually lies: two series on
 * one axis, a kilogram line beside a joule line, a legend that hides which is
 * which. So the split is a value here — `series[mode]` — and the tests hold the
 * surface to plotting exactly one of them, in that mode's own unit.
 */

describe('the guide', () => {
  it('turns the authored markdown list into rows', () => {
    expect(listItems('1. Loop the band\n2. Press overhead')).toEqual([
      'Loop the band',
      'Press overhead',
    ]);
    expect(listItems('- Ribs down\n- Knees soft')).toEqual(['Ribs down', 'Knees soft']);
    expect(listItems(null)).toEqual([]);
  });

  it('hoists the plate safety line out of the step it was authored in', () => {
    const detail = exerciseDetail();
    const guide = guideView(detail);
    expect(guide?.safety).toBe('Never step off the plate while bands are under tension');
    // and it is not printed twice: the leading step loses the sentence
    expect(guide?.steps).toEqual([
      'Loop the band under the plate and stand on it',
      'Sit tall and press overhead',
    ]);
    expect(guide?.cues).toEqual(['Ribs down', 'Knees soft']);
  });

  it('hoists it from a cue list too, and reports no safety line when there is none', () => {
    const split = safetySplit(['Press'], ['Keep the ribs down', 'Never step off the plate']);
    expect(split.safety).toBe('Never step off the plate');
    expect(split.cues).toEqual(['Keep the ribs down']);
    expect(safetySplit(['Press'], ['Ribs down']).safety).toBeNull();
  });

  it('names a field the library never authored instead of inventing one', () => {
    const guide = guideView(
      exerciseDetail({
        guide: {
          instructionsMd: null,
          cuesMd: null,
          demoUrl: null,
          demoSource: null,
          demoMedia: null,
          source: null,
          sourceUrl: null,
          gaps: ['instructions', 'cues', 'demo'],
        },
      }),
    );
    expect(guide?.steps).toEqual([]);
    expect(guide?.stepsGap).toBe(copy.exerciseGapSteps);
    expect(guide?.cuesGap).toBe(copy.exerciseGapCues);
    expect(guide?.demoGap).toBe(copy.exerciseGapDemo);
  });

  it('returns null when the read has not landed', () => {
    expect(guideView(undefined)).toBeNull();
  });
});

describe('the last five', () => {
  it('prints one row per recalled set, with the date, reps and its own unit', () => {
    const rows = performanceRows(recentPerformances([performance()]));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.label).toBe('2 Dec · 8 reps');
    expect(rows[0]?.load).toBe('White single');
    expect(rows[0]?.estimate).toBe('est. 21–35 lbf');
  });

  it('gives a mass set pounds and an em dash where a band interval would go', () => {
    const rows = performanceRows(
      recentPerformances([
        performance({ bandSummary: null, kg: 20.41165665, force: null, forceBasis: null }),
      ]),
    );
    expect(rows[0]?.load).toBe('45 lb');
    expect(rows[0]?.estimate).toBe('—');
  });

  it('says why a band performance has no interval', () => {
    const rows = performanceRows(
      recentPerformances([performance({ force: null, forceBasis: 'rom_missing' })]),
    );
    expect(rows[0]?.estimate).toBe(copy.setErrorRomMissing);
  });

  it('distinguishes never performed from not read yet', () => {
    expect(neverPerformed(recentPerformances([]))).toBe(true);
    expect(neverPerformed(recentPerformances())).toBe(false);
    // an unread movement has no answer — the screen shows its skeleton, not `never`
    expect(neverPerformed(undefined)).toBe(false);
    expect(performanceRows(undefined)).toEqual([]);
  });
});

describe('the chart: one mode at a time', () => {
  it('plots only the selected series, never both', () => {
    const view = exerciseHistoryView();
    const mass = chartPoints(view, 'mass');
    const band = chartPoints(view, 'band');
    expect(mass).toHaveLength(1);
    expect(band).toHaveLength(2);
    // the two series are different lengths here, so a stitched plot is impossible
    // to hide: each mode is its own array
    expect(mass.map((point) => point.date)).toEqual(['2026-11-20']);
    expect(band.map((point) => point.date)).toEqual(['2026-11-20', '2026-12-02']);
  });

  it('converts mass to pounds and leaves joules in joules', () => {
    expect(
      displayPoint({ date: '2026-11-20', kind: 'mass', value: 22.6796181, unit: 'kg' }, 'mass'),
    ).toEqual({
      date: '2026-11-20',
      value: 50,
      label: '50 lb',
    });
    expect(
      displayPoint({ date: '2026-12-02', kind: 'band', value: 208.4, unit: 'J' }, 'band').label,
    ).toBe('208 J');
  });

  it('carries the mode’s unit, and only that unit, into the caption', () => {
    expect(chartCaptionFor(chartPoints(exerciseHistoryView(), 'mass'))).toBe(
      'newest 50 lb · 1 session',
    );
    expect(chartCaptionFor(chartPoints(exerciseHistoryView(), 'band'))).toBe(
      'newest 208 J · 2 sessions',
    );
    expect(chartCaptionFor([])).toBe(copy.exerciseChartNone);
  });

  it('names both modes with their unit, in reading order', () => {
    expect(CHART_MODES.map((mode) => mode.id)).toEqual(['mass', 'band']);
    expect(CHART_MODES.map((mode) => mode.label)).toEqual(['e1RM · lb', 'Work · J']);
    expect(modeUnit('mass')).toBe('lb');
    expect(modeUnit('band')).toBe('J');
  });

  it('plots a series inside the 100 × 40 viewBox, flat series down the middle', () => {
    const flat = chartPolyline([
      { date: 'a', value: 5, label: '5 lb' },
      { date: 'b', value: 5, label: '5 lb' },
    ]);
    expect(flat).toBe('0,20 100,20');

    const rising = chartPolyline([
      { date: 'a', value: 0, label: '0 lb' },
      { date: 'b', value: 10, label: '10 lb' },
    ]);
    // the smallest value sits on the floor, the largest at the top
    expect(rising).toBe('0,40 100,0');
  });

  it('draws a single point as a point, not as a stretched line', () => {
    expect(chartPolyline([{ date: 'a', value: 3, label: '3 lb' }])).toBe('50,20');
    expect(chartPolyline([])).toBe('');
  });

  it('never derives the unit from the data', () => {
    // a mass point labelled in joules is impossible: the mode decides the unit
    const asBand = displayPoint({ date: 'x', kind: 'band', value: 100, unit: 'J' }, 'band');
    expect(asBand.label.endsWith(' J')).toBe(true);
    const asMass = displayPoint({ date: 'x', kind: 'mass', value: 10, unit: 'kg' }, 'mass');
    expect(asMass.label.endsWith(' lb')).toBe(true);
  });
});

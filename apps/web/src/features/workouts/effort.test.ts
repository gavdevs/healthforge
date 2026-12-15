// The calibration block's model (W8) — the card's acceptance line as arithmetic.
//
// Three things are asserted here and nowhere else:
//
// 1. **missing = —**: every column functions returns an em dash for null, and
//    no function turns a missing input into a 0;
// 2. **Δ labelled calibration**: the delta is felt minus the strength estimate
//    on the same scale, signed, and 0.0 is a real match rather than a dash;
// 3. **no grade, no colour by good/bad**: the model has no threshold and no
//    severity — a positive and a negative Δ differ only by their sign, which the
//    component paints in the same ink.
//
// The line's geometry is checked too, because "one line over 28 days" is only
// true if the domain contains zero and the points are ordered oldest → newest.

import { describe, expect, it } from 'vitest';

import { UNKNOWN_DURATION } from './copy';
import {
  DELTA_VIEWBOX,
  deltaCaption,
  deltaCell,
  deltaDomain,
  deltaLineReady,
  deltaPoints,
  deltaPolyline,
  deltaZeroY,
  EFFORT_COLUMNS,
  EFFORT_LINE_MIN,
  effortRow,
  effortRows,
  feltCell,
  hrCell,
  oneDecimal,
  signedDelta,
  strainCell,
  strengthCell,
} from './effort';
import { effortView, effortRow as fixtureRow, matchedEffortRows } from './fixtures';

describe('the cells keep felt and measured apart', () => {
  it('prints felt on the owner’s own 0–10 scale, one decimal', () => {
    expect(feltCell(7)).toBe('7.0');
    expect(feltCell(0)).toBe('0.0'); // a real rating, not a missing one
    expect(feltCell(6.5)).toBe('6.5');
    expect(feltCell(null)).toBe(UNKNOWN_DURATION);
  });

  it('prints the strength estimate as an index value without a trailing .0', () => {
    expect(strengthCell(62)).toBe('62');
    expect(strengthCell(48.5)).toBe('48.5');
    expect(strengthCell(null)).toBe(UNKNOWN_DURATION);
  });

  it('dashes a missing HR basis and a missing device export', () => {
    expect(hrCell(null)).toBe(UNKNOWN_DURATION);
    expect(hrCell(48)).toBe('48');
    expect(strainCell(null)).toBe(UNKNOWN_DURATION);
    // device strain keeps the device's own precision on its own scale
    expect(strainCell(12.4)).toBe('12.4');
    expect(strainCell(11)).toBe('11.0');
  });

  it('never prints a fabricated zero for a missing measurement', () => {
    const row = effortRow(
      fixtureRow({ felt: null, strength: null, hr: null, strain: null, delta: null }),
    );
    expect([row.felt, row.strength, row.hr, row.strain, row.delta]).toEqual([
      UNKNOWN_DURATION,
      UNKNOWN_DURATION,
      UNKNOWN_DURATION,
      UNKNOWN_DURATION,
      UNKNOWN_DURATION,
    ]);
  });
});

describe('Δ is calibration, signed, and never graded', () => {
  it('signs the delta in felt points, one decimal', () => {
    expect(signedDelta(0.8)).toBe('+0.8');
    expect(signedDelta(-0.2)).toBe('-0.2');
    expect(signedDelta(-1.25)).toBe('-1.3');
    // an exact match is a measured zero, not a dash
    expect(signedDelta(0)).toBe('0.0');
  });

  it('dashes the delta exactly when a half is missing', () => {
    expect(deltaCell(5.4)).toBe('+5.4');
    expect(deltaCell(0)).toBe('0.0');
    expect(deltaCell(null)).toBe(UNKNOWN_DURATION);
  });

  it('has no severity: the same function formats both directions', () => {
    // the model returns a string and nothing else — there is no grade, no band
    // and no threshold anywhere in it
    expect(typeof deltaCell(4.2)).toBe('string');
    expect(typeof deltaCell(-4.2)).toBe('string');
  });
});

describe('one row per session, straight from the read', () => {
  it('labels the row with the day and the session title', () => {
    const [row] = effortRows(effortView([fixtureRow()]));
    expect(row?.label).toBe('2 Dec · Upper A');
    expect(row).toMatchObject({
      felt: '7.0',
      strength: '16',
      hr: UNKNOWN_DURATION,
      strain: UNKNOWN_DURATION,
      delta: '+5.4',
    });
  });

  it('keeps the read’s order and answers nothing for an absent read', () => {
    const view = effortView([
      fixtureRow({ ref: 'b', date: '2026-12-02' }),
      fixtureRow({ ref: 'a', date: '2026-11-30' }),
    ]);
    expect(effortRows(view).map((row) => row.ref)).toEqual(['b', 'a']);
    expect(effortRows(undefined)).toEqual([]);
  });

  it('names the six columns of the block, felt first', () => {
    expect(EFFORT_COLUMNS.map((column) => column.id)).toEqual([
      'session',
      'felt',
      'strength',
      'hr',
      'strain',
      'delta',
    ]);
  });

  it('prints a whole number as a whole number', () => {
    expect(oneDecimal(62)).toBe('62');
    expect(oneDecimal(62.04)).toBe('62');
    expect(oneDecimal(62.05)).toBe('62.1');
  });
});

describe('the 28-day Δ line', () => {
  it('plots matched sessions oldest → newest and skips the gaps', () => {
    const points = deltaPoints(
      effortView([
        fixtureRow({ ref: 'new', date: '2026-12-02', delta: 0.8 }),
        fixtureRow({ ref: 'gap', date: '2026-11-30', delta: null }),
        fixtureRow({ ref: 'old', date: '2026-11-21', delta: -0.2 }),
      ]),
    );
    expect(points.map((point) => point.date)).toEqual(['2026-11-21', '2026-12-02']);
    expect(points.map((point) => point.label)).toEqual(['-0.2', '+0.8']);
  });

  it('always contains zero, so the zero rule is the reference of the chart', () => {
    const positive = deltaDomain(deltaPoints(effortView(matchedEffortRows())));
    expect(positive.lo).toBeLessThan(0);
    expect(positive.hi).toBeGreaterThan(0);
    expect(deltaZeroY(deltaPoints(effortView(matchedEffortRows())))).toBeGreaterThan(0);
    expect(deltaZeroY(deltaPoints(effortView(matchedEffortRows())))).toBeLessThan(
      DELTA_VIEWBOX.height,
    );
  });

  it('draws the points across the full width, oldest at x = 0', () => {
    const points = deltaPoints(effortView(matchedEffortRows()));
    const coords = deltaPolyline(points).split(' ');
    expect(coords).toHaveLength(points.length);
    expect(coords[0]?.startsWith('0,')).toBe(true);
    expect(coords[coords.length - 1]?.startsWith(`${DELTA_VIEWBOX.width},`)).toBe(true);
  });

  it('is withheld below five matched sessions and says how many are matched', () => {
    const four = deltaPoints(effortView(matchedEffortRows().slice(0, 4)));
    expect(EFFORT_LINE_MIN).toBe(5);
    expect(deltaLineReady(four)).toBe(false);
    expect(deltaCaption(four)).toBe('Δ line needs five matched sessions · 4 so far');
  });

  it('captions the drawn line with its newest value and the count', () => {
    const points = deltaPoints(effortView(matchedEffortRows()));
    expect(deltaLineReady(points)).toBe(true);
    // the read is newest first and the line is oldest → newest, so the caption's
    // "newest" is the read's first row
    expect(deltaCaption(points)).toBe('newest +0.8 · 6 sessions');
  });

  it('has nothing to caption when no session is matched', () => {
    expect(deltaCaption([])).toBe('Δ line needs five matched sessions · 0 so far');
    expect(deltaPolyline([])).toBe('');
  });
});

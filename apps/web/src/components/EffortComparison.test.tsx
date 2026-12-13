// @vitest-environment jsdom
// The effort comparison keeps felt, our strength estimate, HR and device
// strain in separate columns (design decisions 4 and 7). These fixtures pin
// the honest-null rule: a missing input is a dash, never a fabricated zero,
// and the Δ trend line appears only once five sessions are matched.

import type { ComparisonRow } from '@healthforge/shared/utils';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EffortComparison } from './EffortComparison';

const columns = [
  'Session',
  'Felt · your call (0–10)',
  'Strength · estimate (0–100)',
  'HR · Health Connect (0–100)',
  'Strain · Whoop/Edge (0–21)',
  'Δ · felt − strength/10',
];

// Six sessions, newest first: 7.0 / 62 / 48 / 12.4 → +0.8, plus one exact 0.0.
const FULL_FIXTURE: readonly ComparisonRow[] = [
  {
    sessionId: 1,
    date: '2026-12-02',
    felt: 70,
    measuredStrength: 62,
    measuredHr: 48,
    deviceStrain: 12.4,
    delta: 1.4,
    index: 68.6,
  },
  {
    sessionId: 2,
    date: '2026-11-30',
    felt: 60,
    measuredStrength: 60,
    measuredHr: 40,
    deviceStrain: 9.1,
    delta: 0,
    index: 60,
  },
  {
    sessionId: 3,
    date: '2026-11-27',
    felt: 65,
    measuredStrength: 61,
    measuredHr: 55,
    deviceStrain: 10.2,
    delta: 0.6,
    index: 64.4,
  },
  {
    sessionId: 4,
    date: '2026-11-24',
    felt: 80,
    measuredStrength: 75,
    measuredHr: 60,
    deviceStrain: 14.3,
    delta: 1.5,
    index: 78.5,
  },
  {
    sessionId: 5,
    date: '2026-11-21',
    felt: 50,
    measuredStrength: 52,
    measuredHr: 30,
    deviceStrain: 7.8,
    delta: -0.1,
    index: 50.1,
  },
  {
    sessionId: 6,
    date: '2026-11-18',
    felt: 75,
    measuredStrength: 70,
    measuredHr: 44,
    deviceStrain: 11,
    delta: 1.1,
    index: 73.9,
  },
];

// No HR basis and no device export: those columns are dashes, but felt and Δ
// are real numbers.
const STRENGTH_ONLY_FIXTURE: readonly ComparisonRow[] = [
  {
    sessionId: 11,
    date: '2026-12-01',
    felt: 60,
    measuredStrength: 55,
    measuredHr: null,
    deviceStrain: null,
    delta: 0.5,
    index: 59.5,
  },
  {
    sessionId: 12,
    date: '2026-11-28',
    felt: 70,
    measuredStrength: 66,
    measuredHr: null,
    deviceStrain: null,
    delta: 0.4,
    index: 69.6,
  },
];

// No sets recorded, so felt and the strength estimate do not exist — the
// API's measuredStrength is 0 here, and 0 must still render as a dash.
const FELT_MISSING_FIXTURE: readonly ComparisonRow[] = [
  {
    sessionId: 21,
    date: '2026-12-05',
    felt: null,
    measuredStrength: 0,
    measuredHr: null,
    deviceStrain: null,
    delta: null,
    index: 0.5,
  },
];

function cellTexts(rowIndex: number): string[] {
  const rows = screen.getAllByRole('row');
  const row = rows[rowIndex];
  if (row === undefined) throw new Error(`Missing row ${rowIndex}`);
  return within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '');
}

afterEach(cleanup);

describe('EffortComparison', () => {
  it('renders the six design column headers verbatim', () => {
    render(<EffortComparison rows={FULL_FIXTURE} />);
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(columns);
  });

  it('puts felt, strength, HR, strain and Δ in the right cells', () => {
    render(<EffortComparison rows={FULL_FIXTURE} />);
    expect(cellTexts(1)).toEqual(['12/02', '7.0', '62', '48', '12.4', '+0.8']);
    // Up to one decimal, trailing .0 dropped; strain stays verbatim.
    expect(cellTexts(6)).toEqual(['11/18', '7.5', '70', '44', '11.0', '+0.5']);
  });

  it('labels every cell for the stacked phone layout', () => {
    render(<EffortComparison rows={FULL_FIXTURE} />);
    const expected = ['Session', 'Felt', 'Strength', 'HR', 'Strain', 'Δ'];
    for (const row of screen.getAllByRole('row').slice(1)) {
      expect(
        within(row)
          .getAllByRole('cell')
          .map((cell) => cell.dataset.label),
      ).toEqual(expected);
    }
  });

  it('renders a zero Δ as 0.0, never a dash', () => {
    render(<EffortComparison rows={FULL_FIXTURE} />);
    expect(cellTexts(2)[5]).toBe('0.0');
  });

  it('dashes HR and strain when only the strength estimate is matched', () => {
    render(<EffortComparison rows={STRENGTH_ONLY_FIXTURE} />);
    expect(cellTexts(1)).toEqual(['12/01', '6.0', '55', '—', '—', '+0.5']);
  });

  it('never fabricates a zero when no sets were recorded', () => {
    render(<EffortComparison rows={FELT_MISSING_FIXTURE} />);
    const cells = cellTexts(1);
    expect(cells).toEqual(['12/05', '—', '—', '—', '—', '—']);
    expect(cells).not.toContain('0');
  });

  it('draws the Δ line with six matched sessions and captions the count', () => {
    render(<EffortComparison rows={FULL_FIXTURE} />);
    expect(screen.getByTestId('effort-calibration-chart')).toBeTruthy();
    expect(screen.getByText('6 sessions with a Δ in the last 28 days.')).toBeTruthy();
  });

  it('withholds the Δ line under five matched sessions and says so', () => {
    render(<EffortComparison rows={FULL_FIXTURE.slice(0, 4)} />);
    expect(screen.queryByTestId('effort-calibration-chart')).toBeNull();
    expect(
      screen.getByText(
        'Δ trend needs five matched sessions — 4 so far. The table is the only view today.',
      ),
    ).toBeTruthy();
  });

  it('renders the empty state when there are no sessions', () => {
    render(<EffortComparison rows={[]} />);
    expect(
      screen.getByText(
        'No sessions in the last 28 days — the comparison fills in as you log and as Health Connect syncs.',
      ),
    ).toBeTruthy();
  });
});

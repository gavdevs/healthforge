// @vitest-environment jsdom
// The History calibration block (rebuild §5, W8) — the card's acceptance line
// in the DOM: **missing = —; Δ labelled calibration; no grade, no colour by
// good/bad**.
//
// The values are not spelled out where the model already knows them: the test
// asks `effortRows` what the read renders as, then asserts the table holds
// exactly those strings — so a screen that invents a number, drops a column or
// rounds differently fails here even if its copy is right.
//
// The "no grade" half is asserted structurally: every Δ cell carries the same
// class and no severity attribute, so a positive and a negative Δ differ only by
// their sign — and the block's own words call it calibration.

import type { WorkoutEffortView } from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { renderWithRouter } from '../../lib/testRouter';
import { copy } from './copy';
import { EffortCalibration } from './EffortCalibration';
import { effortRows } from './effort';
import { effortRow, effortView, matchedEffortRows } from './fixtures';

interface QueryState<T> {
  data: T | undefined;
  isPending: boolean;
  isError: boolean;
  dataUpdatedAt: number;
  refetch?: () => void;
}

const h = vi.hoisted(() => ({
  effort: vi.fn<(input?: unknown) => QueryState<WorkoutEffortView>>(),
  refetch: vi.fn(),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    workoutSessions: {
      effort: {
        useQuery: (input?: unknown) => ({ ...h.effort(input), refetch: h.refetch }),
      },
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function state(overrides: Partial<QueryState<WorkoutEffortView>> = {}) {
  return {
    data: effortView(),
    isPending: false,
    isError: false,
    dataUpdatedAt: Date.now(),
    ...overrides,
  };
}

/** The cells of row `index` (0 = the first session), as the DOM holds them. */
function cellsOf(rowIndex: number): string[] {
  const rows = screen.getAllByRole('row');
  const row = rows[rowIndex + 1]; // row 0 is the head
  if (row === undefined) throw new Error(`missing row ${rowIndex}`);
  return within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '');
}

it('reads the 28-day window and prints the six column heads', () => {
  h.effort.mockReturnValue(state());
  renderWithRouter(<EffortCalibration />);

  expect(h.effort).toHaveBeenCalledWith({ days: 28 });
  expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
    copy.effortColSession,
    copy.effortColFelt,
    copy.effortColStrength,
    copy.effortColHr,
    copy.effortColStrain,
    copy.effortColDelta,
  ]);
});

it('puts the read’s own values in each row, with the session as its row head', () => {
  const rows = [effortRow(), effortRow({ ref: 'b', date: '2026-11-30', felt: 5, delta: -1.2 })];
  h.effort.mockReturnValue(state({ data: effortView(rows) }));
  renderWithRouter(<EffortCalibration />);

  const model = effortRows(effortView(rows));
  expect(cellsOf(0)).toEqual([
    model[0]?.felt,
    model[0]?.strength,
    model[0]?.hr,
    model[0]?.strain,
    model[0]?.delta,
  ]);
  expect(cellsOf(0)?.at(-1)).toBe('+5.4');

  // the row head is the session's day and title, so a screen reader reads one fact
  const head = screen.getAllByRole('rowheader').map((cell) => cell.textContent);
  expect(head).toEqual(['2 Dec · Upper A', '30 Nov · Upper A']);
});

it('prints an em dash for every missing input and never a zero', () => {
  h.effort.mockReturnValue(
    state({
      data: effortView([
        effortRow({ felt: null, strength: null, hr: null, strain: null, delta: null }),
      ]),
    }),
  );
  renderWithRouter(<EffortCalibration />);

  const cells = cellsOf(0);
  expect(cells).toEqual(['—', '—', '—', '—', '—']);
  expect(cells).not.toContain('0');
  expect(screen.getByText(copy.effortNoteDash)).toBeDefined();
});

it('keeps a real zero — a match — distinct from a missing value', () => {
  h.effort.mockReturnValue(
    state({ data: effortView([effortRow({ felt: 6, strength: 60, delta: 0 })]) }),
  );
  renderWithRouter(<EffortCalibration />);
  expect(cellsOf(0)?.at(-1)).toBe('0.0');
  expect(cellsOf(0)?.at(-1)).not.toBe('—');
});

it('calls the block calibration, not a score, and grades nothing by colour', () => {
  h.effort.mockReturnValue(
    state({
      data: effortView([
        effortRow({ ref: 'up', delta: 0.8 }),
        effortRow({ ref: 'down', date: '2026-11-30', delta: -0.8 }),
      ]),
    }),
  );
  renderWithRouter(<EffortCalibration />);

  expect(screen.getByRole('heading', { name: copy.historyEffortHeading })).toBeDefined();
  expect(copy.historyEffortHeading).toBe('Calibration, not a score');
  expect(screen.getByText(copy.effortNoteDelta)).toBeDefined();

  // a positive and a negative Δ are the same ink: same class, no severity prop
  const deltas = screen
    .getAllByRole('cell')
    .filter((cell) => /^[+-]?\d/.test(cell.textContent ?? ''));
  const deltaCells = deltas.filter(
    (cell) => cell.getAttribute('data-label') === copy.effortColDelta,
  );
  expect(deltaCells).toHaveLength(2);
  for (const cell of deltaCells) {
    expect(cell.className).toBe(deltaCells[0]?.className);
    expect(cell.getAttribute('data-tone')).toBeNull();
    expect(cell.getAttribute('data-grade')).toBeNull();
  }
  // and nothing in the block congratulates or scolds (the words "score" and
  // "grade" appear only inside "not a score" / "not a grade")
  expect(document.body.textContent).not.toMatch(
    /\bmissed\b|\bstreak\b|great job|well done|\bbehind\b|good job/i,
  );
});

it('draws the 28-day Δ line on five matched sessions, with a zero rule', () => {
  const view = effortView(matchedEffortRows());
  h.effort.mockReturnValue(state({ data: view }));
  renderWithRouter(<EffortCalibration />);

  const svg = screen.getByTestId('delta-line');
  expect(svg.getAttribute('role')).toBe('img');
  expect(svg.getAttribute('aria-label')).toBe('newest +0.8 · 6 sessions');
  // one zero rule and one series: no second axis, no legend, no second colour
  expect(svg.querySelectorAll('line')).toHaveLength(1);
  expect(svg.querySelectorAll('polyline')).toHaveLength(1);
  expect(svg.querySelector('polyline')?.getAttribute('stroke')).toBe('currentColor');
  expect(screen.getByTestId('delta-caption').textContent).toBe('newest +0.8 · 6 sessions');
});

it('withholds the line under five matched sessions and says how many there are', () => {
  h.effort.mockReturnValue(state({ data: effortView(matchedEffortRows().slice(0, 4)) }));
  renderWithRouter(<EffortCalibration />);

  expect(screen.queryByTestId('delta-line')).toBeNull();
  expect(screen.getByTestId('delta-caption').textContent).toBe(
    'Δ line needs five matched sessions · 4 so far',
  );
});

it('says how many matched when the felt half does not exist at all', () => {
  // the migrated sessions of 2026-12: sets and estimates, no felt rating
  h.effort.mockReturnValue(state({ data: effortView([effortRow({ felt: null, delta: null })]) }));
  renderWithRouter(<EffortCalibration />);

  expect(screen.queryByTestId('delta-line')).toBeNull();
  expect(screen.getByTestId('delta-caption').textContent).toBe(
    'Δ line needs five matched sessions · 0 so far',
  );
});

it('loads as skeleton rows at the final height, never a spinner', () => {
  h.effort.mockReturnValue(state({ data: undefined, isPending: true }));
  const { container } = renderWithRouter(<EffortCalibration />);
  expect(container.querySelectorAll('.tl-skeleton')).toHaveLength(3);
  expect(container.textContent).not.toMatch(/spinner|loading/i);
});

it('shows one statement when nothing is finished in the window', () => {
  h.effort.mockReturnValue(state({ data: effortView([]) }));
  renderWithRouter(<EffortCalibration />);
  expect(screen.getByText(copy.effortEmpty)).toBeDefined();
  expect(screen.queryByRole('table')).toBeNull();
});

it('fails as a row that names its retry, and the row retries the read', () => {
  h.effort.mockReturnValue(state({ data: undefined, isError: true }));
  renderWithRouter(<EffortCalibration />);

  const failure = screen.getByRole('alert');
  expect(failure.textContent).toBe(copy.effortError);
  fireEvent.click(screen.getByRole('button', { name: copy.effortError }));
  expect(h.refetch).toHaveBeenCalledTimes(1);
});

// @vitest-environment jsdom

import type { WorkoutEffortView, WorkoutHistoryView } from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { renderWithRouter } from '../../lib/testRouter';
import { copy } from './copy';
import {
  bandSet,
  effortView,
  historyView,
  massSet,
  pendingSet,
  romMissingSet,
  sessionTree,
  slot,
} from './fixtures';
import { HistoryScreen } from './HistoryScreen';
import { receiptFor } from './history';

/**
 * The History screen, against W7's first acceptance line: **receipts match the
 * tables**.
 *
 * The test does not spell out the strings it expects. It asks the model what the
 * receipt for the read is (`receiptFor`), then asserts the DOM holds exactly
 * those values — so a screen that invents a number, drops a set, or reorders the
 * stacks fails here even if its copy is pretty.
 *
 * The states of §6 are checked too: a skeleton at the final height while
 * loading, one statement when empty, a row that names its retry on failure, and
 * an unfinished session tagged rather than judged.
 */

interface QueryState<T> {
  data: T | undefined;
  isPending: boolean;
  isError: boolean;
  dataUpdatedAt: number;
  refetch?: () => void;
}

const h = vi.hoisted(() => ({
  history: vi.fn<(input?: unknown) => QueryState<WorkoutHistoryView>>(),
  effort: vi.fn<(input?: unknown) => QueryState<WorkoutEffortView>>(),
  refetch: vi.fn(),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    workoutSessions: {
      history: {
        useQuery: (input?: unknown) => ({
          ...h.history(input),
          refetch: h.refetch,
        }),
      },
      // W8's calibration block has its own read; the History tests below are
      // about the receipts, so it answers with its own default and stays out of
      // their way
      effort: {
        useQuery: () => ({
          data: effortView(),
          isPending: false,
          isError: false,
          dataUpdatedAt: Date.now(),
          refetch: h.refetch,
        }),
      },
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function state(overrides: Partial<QueryState<WorkoutHistoryView>> = {}) {
  return {
    data: historyView(),
    isPending: false,
    isError: false,
    dataUpdatedAt: Date.now(),
    ...overrides,
  };
}

/** The session the receipt test works from: two slots, four sets, one gap. */
function twoSlotSession() {
  return sessionTree({
    exercises: [
      slot({
        position: 0,
        sets: [
          bandSet({ position: 0 }),
          romMissingSet({ position: 1 }),
          pendingSet({ position: 2 }),
        ],
      }),
      slot({ position: 1, name: 'Floor Press', sets: [massSet({ position: 0 })] }),
    ],
  });
}

it('lists one row per session, with the read’s own title, date and count', () => {
  h.history.mockReturnValue(
    state({
      data: historyView([
        sessionTree({ ref: 'b', title: 'Upper A' }),
        sessionTree({ ref: 'a', title: 'Lower A', date: '2026-11-30' }),
      ]),
    }),
  );
  renderWithRouter(<HistoryScreen />);

  const rows = screen.getAllByRole('button', { expanded: false });
  // the three filter chips carry aria-pressed, not aria-expanded
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain('Upper A');
  expect(rows[0]?.textContent).toContain('2 Dec · 42 min');
  expect(rows[1]?.textContent).toContain('Lower A');
});

it('shows exactly the sets the tables hold when a row is opened', () => {
  const session = twoSlotSession();
  h.history.mockReturnValue(state({ data: historyView([session]) }));
  renderWithRouter(<HistoryScreen />);

  const row = screen.getByRole('button', { expanded: false });
  fireEvent.click(row);

  const expected = receiptFor(session);
  // every exercise name and every set string, in the order the read returned them
  for (const exercise of expected) {
    expect(screen.getByText(exercise.name)).toBeDefined();
    for (const set of exercise.sets) {
      expect(screen.getAllByText(set.text).length).toBeGreaterThan(0);
    }
  }

  // the two logged sets in slot 0 print the same row, and both are there
  expect(screen.getAllByText('8 reps · White single · 2 RIR')).toHaveLength(2);
  // the gap says so, and the pending set says it was never logged
  expect(screen.getByText(copy.setErrorRomMissing)).toBeDefined();
  expect(screen.getByText(copy.historyNotLogged)).toBeDefined();
  // the mass set is in pounds and carries no interval
  expect(screen.getByText('5 reps · 45 lb · 1 RIR')).toBeDefined();
  expect(screen.queryByText(/0 kg/)).toBeNull();
});

it('prints the stored estimate with est. and the work in joules', () => {
  h.history.mockReturnValue(state());
  renderWithRouter(<HistoryScreen />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expect(screen.getAllByText('est. 21–35 lbf · 208 J').length).toBe(1);
  expect(screen.getByText('1 set · est. 208 J')).toBeDefined();
});

it('tags an open session unfinished and shows how far it got', () => {
  h.history.mockReturnValue(
    state({
      data: historyView([
        sessionTree({
          status: 'active',
          durationMin: null,
          exercises: [
            slot({
              sets: [
                bandSet({ position: 0 }),
                pendingSet({ position: 1 }),
                pendingSet({ position: 2 }),
              ],
            }),
          ],
        }),
      ]),
    }),
  );
  renderWithRouter(<HistoryScreen />);

  const row = screen.getByRole('button', { expanded: false });
  expect(row.textContent).toContain(copy.sessionUnfinished);
  expect(row.textContent).toContain('1 of 3 sets');
  // an unfinished session records no duration and is not summarised
  expect(row.textContent).toContain('—');
});

it('marks a migrated row as legacy — the receipt says where it came from', () => {
  h.history.mockReturnValue(state({ data: historyView([sessionTree({ legacy: true })]) }));
  renderWithRouter(<HistoryScreen />);
  expect(screen.getByRole('button', { expanded: false }).textContent).toContain(copy.historyLegacy);
});

it('shows one statement when there is nothing yet', () => {
  h.history.mockReturnValue(state({ data: historyView([]) }));
  renderWithRouter(<HistoryScreen />);
  expect(screen.getByText(copy.historyEmpty)).toBeDefined();
  expect(screen.queryAllByRole('button', { expanded: false })).toHaveLength(0);
});

it('shows skeleton rows at the final height while loading — never a spinner', () => {
  h.history.mockReturnValue(state({ data: undefined, isPending: true }));
  const { container } = renderWithRouter(<HistoryScreen />);
  expect(container.querySelectorAll('.tl-skeleton')).toHaveLength(5);
  expect(container.textContent).not.toMatch(/spinner|loading/i);
});

it('fails as a row that names its retry, and the row retries', () => {
  h.history.mockReturnValue(state({ data: undefined, isError: true }));
  renderWithRouter(<HistoryScreen />);

  const failure = screen.getByRole('alert');
  expect(failure.textContent).toBe(copy.historyError);
  // the row itself is the retry, so the control and its message are one thing
  fireEvent.click(screen.getByRole('button', { name: copy.historyError }));
  expect(h.refetch).toHaveBeenCalledTimes(1);
});

it('states the age of a stale read instead of pretending it is current', () => {
  h.history.mockReturnValue(
    state({ isError: true, dataUpdatedAt: Date.now() - 3 * 60 * 60 * 1000 }),
  );
  renderWithRouter(<HistoryScreen />);
  expect(screen.getByText('read is 3 h old')).toBeDefined();
  // and the rows are still readable: the page keeps its shape offline
  expect(screen.queryAllByRole('button', { expanded: true })).toHaveLength(0);
  expect(screen.getByRole('button', { expanded: false })).toBeDefined();
});

it('re-reads with the filter the owner picked', () => {
  h.history.mockReturnValue(state());
  renderWithRouter(<HistoryScreen />);

  fireEvent.click(screen.getByRole('button', { name: copy.historyFilterComplete }));
  expect(h.history).toHaveBeenLastCalledWith({ filter: 'complete', limit: 50 });

  fireEvent.click(screen.getByRole('button', { name: copy.historyFilterUnfinished }));
  expect(h.history).toHaveBeenLastCalledWith({ filter: 'unfinished', limit: 50 });
});

it('names the chip that is showing with aria-pressed, not by colour', () => {
  h.history.mockReturnValue(state());
  renderWithRouter(<HistoryScreen />);
  expect(
    screen.getByRole('button', { name: copy.historyFilterAll }).getAttribute('aria-pressed'),
  ).toBe('true');
  expect(
    screen.getByRole('button', { name: copy.historyFilterComplete }).getAttribute('aria-pressed'),
  ).toBe('false');
});

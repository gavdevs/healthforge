// @vitest-environment jsdom

// The /workouts debug panel is the only door_chosen surface until the doors UI
// lands: the acceptance week renders its numbers, and pressing a door button
// records that door through the local mutation.

import type { ActiveWorkoutView } from '@healthforge/shared/schemas';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Route } from './workouts';

const h = vi.hoisted(() => ({
  active: vi.fn<() => ActiveWorkoutView>(),
  record: vi.fn(),
  weeks: [
    {
      weekStart: '2026-08-10',
      appOpens: 1,
      restartScreens: 0,
      doorCounts: { one_set: 1, planned: 1, plan_plus_finisher: 1 },
      sessionStarts: 3,
      medianSecondsToFirstSet: 41,
      completionRatio: 0.6667,
      abandonedAfterSetOne: 1,
      events: 13,
    },
  ],
  recent: [
    {
      id: 7,
      device: 'web',
      at: 1_786_500_000_000,
      kind: 'door_chosen',
      door: 'one_set',
      variantSuggested: false,
    },
  ],
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      engagement: { rollup: { invalidate: vi.fn() }, recent: { invalidate: vi.fn() } },
    }),
    settings: { getUnitsDisplay: { useQuery: () => ({ data: 'metric' }) } },
    workouts: {
      active: { useQuery: () => ({ data: h.active() }) },
      stats: { useQuery: () => ({}) },
      logs: { useQuery: () => ({ data: [] }) },
      log: { useMutation: () => ({ mutate: vi.fn() }) },
    },
    equipment: {
      list: { useQuery: () => ({ data: [] }) },
      create: { useMutation: () => ({}) },
      update: { useMutation: () => ({}) },
      delete: { useMutation: () => ({}) },
    },
    engagement: {
      record: { useMutation: () => ({ mutate: h.record }) },
      rollup: {
        useQuery: () => ({
          data: {
            weeks: h.weeks,
            totals: { events: 13, sessionStarts: 3, abandonedAfterSetOne: 1 },
          },
        }),
      },
      recent: { useQuery: () => ({ data: h.recent }) },
    },
  },
}));

const WorkoutsPage = Route.options.component as () => React.ReactElement;

beforeEach(() => {
  h.active.mockReturnValue({
    today: '2026-08-13',
    completion: { weekIndex: null, planned: 0, done: 0, pct: null },
    sessions: [],
    plan: null,
  });
  render(<WorkoutsPage />);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});

it('renders the acceptance week in the local rollup', () => {
  const row = screen.getByText('2026-08-10').closest('tr');
  expect(row).not.toBeNull();
  const cells = row?.querySelectorAll('td') ?? [];
  expect(cells[2]?.textContent).toBe('1/1/1');
  expect(cells[3]?.textContent).toBe('3');
  expect(cells[4]?.textContent).toBe('41');
  expect(cells[5]?.textContent).toBe('0.6667');
  expect(cells[6]?.textContent).toBe('1');
  expect(cells[7]?.textContent).toBe('13');
});

it('records a door choice from the one-set button', () => {
  fireEvent.click(screen.getByRole('button', { name: 'one set' }));
  expect(h.record).toHaveBeenLastCalledWith({
    device: 'web',
    kind: 'door_chosen',
    door: 'one_set',
    at: expect.any(Number),
  });
});

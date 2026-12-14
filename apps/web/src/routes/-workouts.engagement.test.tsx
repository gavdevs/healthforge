// @vitest-environment jsdom

// The /workouts doors are the surface that names a door: one press records
// exactly one door_chosen through the local mutation, opens the guided log for
// that session, refetches the rollup, and prefills the form to the door's own
// scope. The debug panel stays a read-only readout of those events.

import type { ActiveWorkoutView, WorkoutSessionView } from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { localToday } from '../lib/dates';
import { renderWithRouter } from '../lib/testRouter';
import { Route } from './workouts_.log';

const h = vi.hoisted(() => ({
  active: vi.fn<() => ActiveWorkoutView>(),
  record: vi.fn(),
  invalidateRollup: vi.fn(),
  invalidateRecent: vi.fn(),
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
      engagement: {
        rollup: { invalidate: h.invalidateRollup },
        recent: { invalidate: h.invalidateRecent },
      },
      workouts: {
        active: { invalidate: vi.fn() },
        stats: { invalidate: vi.fn() },
        logs: { invalidate: vi.fn() },
      },
      weekly: { summary: { invalidate: vi.fn() } },
    }),
    settings: { getUnitsDisplay: { useQuery: () => ({ data: 'metric' }) } },
    workouts: {
      active: { useQuery: () => ({ data: h.active() }) },
      stats: { useQuery: () => ({}) },
      logs: { useQuery: () => ({ data: [] }) },
      lastExercise: { useQuery: () => ({ data: null }) },
      exerciseHistory: { useQuery: () => ({ data: undefined }) },
      log: { useMutation: () => ({ mutate: vi.fn() }) },
    },
    exercises: { list: { useQuery: () => ({ data: [] }) } },
    equipment: {
      list: { useQuery: () => ({ data: [] }) },
      ladder: { useQuery: () => ({ data: undefined, isLoading: false }) },
      create: { useMutation: () => ({}) },
      update: { useMutation: () => ({}) },
      delete: { useMutation: () => ({}) },
    },
    engagement: {
      record: {
        useMutation: (options?: { onSuccess?: () => void }) => ({
          mutate: (input: unknown) => {
            h.record(input);
            options?.onSuccess?.();
          },
        }),
      },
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
    hc: { compare: { useQuery: () => ({ data: [] }) } },
  },
}));

function upperA(): WorkoutSessionView {
  return {
    weekIndex: 0,
    sessionIndex: 0,
    date: localToday(),
    title: 'Upper A',
    exercises: [
      { name: 'Z Press', sets: 2, repTarget: '8-10', rpeTarget: 7 },
      { name: 'Band Row', sets: 2, repTarget: '12', rpeTarget: 8 },
      { name: 'Face Pull', sets: 1, repTarget: '20', rpeTarget: 9, role: 'finisher' },
    ],
    done: false,
    isToday: true,
    due: true,
    log: null,
  };
}

/** The active view the page reads: one plan week whose only session is `session`. */
function activeViewFor(session: WorkoutSessionView): ActiveWorkoutView {
  return {
    today: localToday(),
    completion: { weekIndex: 0, planned: 1, done: 0, pct: 0 },
    sessions: [session],
    plan: {
      id: 2,
      name: 'Base 02',
      status: 'active',
      startDate: localToday(),
      weeks: [
        {
          label: 'week 1',
          sessions: [{ title: session.title, dayOffset: 0, exercises: session.exercises }],
        },
      ],
      rationale: 'hold the block',
      pushedBy: 'coach',
      createdAt: 0,
      completedAt: null,
    },
  };
}

const WorkoutsPage = Route.options.component as () => React.ReactElement;

// jsdom has no layout; a door press scrolls to the #session region.
Element.prototype.scrollIntoView = vi.fn();

beforeEach(() => {
  h.active.mockReturnValue(activeViewFor(upperA()));
  renderWithRouter(<WorkoutsPage />);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});

const DOORS = [
  { label: /^One set:/, door: 'one_set' },
  { label: /^Planned session:/, door: 'planned' },
  { label: /^Plan \+ finisher:/, door: 'plan_plus_finisher' },
] as const;

function doorCalls(): unknown[] {
  return h.record.mock.calls
    .map(([event]) => event)
    .filter(
      (event) =>
        event !== null &&
        typeof event === 'object' &&
        'kind' in event &&
        event.kind === 'door_chosen',
    );
}

function repValues(): string[] {
  return screen.getAllByLabelText<HTMLInputElement>('reps').map((input) => input.value);
}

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

it('offers all three doors when the plan carries a finisher', () => {
  expect(screen.getByRole('button', { name: /^One set:/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Planned session:/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Plan \+ finisher:/ })).toBeTruthy();
});

it.each(DOORS)(
  'door $door records exactly one door_chosen and opens the log',
  ({ label, door }) => {
    const before = h.record.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: label }));

    const calls = h.record.mock.calls.slice(before).map(([event]) => event);
    expect(calls).toEqual([{ device: 'web', at: expect.any(Number), kind: 'door_chosen', door }]);
    expect(doorCalls()).toHaveLength(1);
    expect(screen.getByRole('button', { name: /log this session/ })).toBeTruthy();
    expect(h.invalidateRollup).toHaveBeenCalled();
    expect(h.invalidateRecent).toHaveBeenCalled();
  },
);

it('door 01 prefills only the first set row', () => {
  fireEvent.click(screen.getByRole('button', { name: /^One set:/ }));
  expect(repValues()).toEqual(['8', '', '', '', '']);
});

it('door 02 prefills the main rows and leaves the finisher blank', () => {
  fireEvent.click(screen.getByRole('button', { name: /^Planned session:/ }));
  expect(repValues()).toEqual(['8', '8', '12', '12', '']);
});

it('door 03 prefills the finisher row too', () => {
  fireEvent.click(screen.getByRole('button', { name: /^Plan \+ finisher:/ }));
  expect(repValues()).toEqual(['8', '8', '12', '12', '20']);
});

it('keeps the debug panel read-only: it has no manual door controls', () => {
  expect(screen.queryByRole('button', { name: 'one set' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'planned' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'plan + finisher' })).toBeNull();
  expect(screen.getByText(/read-only — the doors above record the choice/)).toBeTruthy();
});

/**
 * The review's double-emit risk: the door buttons are plain buttons on a page
 * that stays mounted, so a double click, a second press, or a reload the same
 * day must not add a second door_chosen for the same session and door.
 */
function press(label: RegExp): void {
  fireEvent.click(screen.getByRole('button', { name: label }));
}

function doorsRecorded(): string[] {
  return doorCalls().map((event) => (event as { door: string }).door);
}

it('a double click records one door_chosen, not two', () => {
  const one = screen.getByRole('button', { name: /^One set:/ });
  fireEvent.click(one);
  fireEvent.click(one);
  fireEvent.click(one);
  expect(doorsRecorded()).toEqual(['one_set']);
});

it('re-pressing the same door still opens the log but records nothing more', () => {
  // the page mounts with its own app_open mutation, whose onSuccess also
  // invalidates the panel — measure the press's own refetches, not the mount's
  const refetches = h.invalidateRollup.mock.calls.length;
  press(/^One set:/);
  press(/^One set:/);
  expect(doorsRecorded()).toEqual(['one_set']);
  // the second press is still a working control: the form is open and prefilled
  expect(screen.getByRole('button', { name: /log this session/ })).toBeTruthy();
  expect(repValues()).toEqual(['8', '', '', '', '']);
  // the readout refetched once per recorded event, not once per click
  expect(h.invalidateRollup.mock.calls.length - refetches).toBe(1);
});

it('a different door on the same session records its own choice', () => {
  // the decision this pins: one event per (session, door, day). Pressing door
  // 01 then door 02 is a change of scope, so the week's door counts show both.
  press(/^One set:/);
  press(/^Planned session:/);
  expect(doorsRecorded()).toEqual(['one_set', 'planned']);
});

it('a fresh mount on the same day does not record the same door again', () => {
  press(/^Plan \+ finisher:/);
  expect(doorsRecorded()).toEqual(['plan_plus_finisher']);

  // the owner reloads /workouts and presses the same door again
  cleanup();
  renderWithRouter(<WorkoutsPage />);
  press(/^Plan \+ finisher:/);
  expect(doorsRecorded()).toEqual(['plan_plus_finisher']);
});

it('a ledger from another day does not suppress today’s press', () => {
  localStorage.setItem(
    'hf.workouts.doorChoices',
    JSON.stringify({ date: '2020-01-01', keys: ['0:0|one_set'] }),
  );
  press(/^One set:/);
  expect(doorsRecorded()).toEqual(['one_set']);
});

it('a plan with no finisher role offers exactly two doors and records door 02', () => {
  cleanup();
  const roleless = upperA();
  roleless.exercises = [
    { name: 'Z Press', sets: 2, repTarget: '8-10', rpeTarget: 7 },
    { name: 'Band Row', sets: 2, repTarget: '12', rpeTarget: 8 },
    { name: 'Face Pull', sets: 1, repTarget: '20', rpeTarget: 9 },
  ];
  h.active.mockReturnValue(activeViewFor(roleless));
  renderWithRouter(<WorkoutsPage />);

  expect(screen.getByRole('button', { name: /^One set:/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Planned session:/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Plan \+ finisher:/ })).toBeNull();

  press(/^Planned session:/);
  expect(doorsRecorded()).toEqual(['planned']);
  // with no role to split on, door 02 prefills every row
  expect(repValues()).toEqual(['8', '8', '12', '12', '20']);
});

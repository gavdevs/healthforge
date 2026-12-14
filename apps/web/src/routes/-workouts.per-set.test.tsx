// @vitest-environment jsdom

import type {
  ActiveWorkoutView,
  BandStack,
  EquipmentView,
  LoggedExercise,
  UnitsDisplay,
  WorkoutSessionView,
} from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../lib/testRouter';
import { Route } from './workouts_.log';

const h = vi.hoisted(() => ({
  active: vi.fn<() => ActiveWorkoutView>(),
  display: vi.fn<() => UnitsDisplay | undefined>(),
  save: vi.fn(),
  equipment: [
    {
      id: 1,
      label: 'White',
      kind: 'band',
      bandSpec: {
        minForceN: 25,
        maxForceN: 80,
        restLengthMm: 1_200,
        maxElongationMm: 3_010,
      },
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: 2,
      label: 'Yellow',
      kind: 'band',
      bandSpec: {
        minForceN: 40,
        maxForceN: 120,
        restLengthMm: 1_200,
        maxElongationMm: 3_010,
      },
      createdAt: 0,
      updatedAt: 0,
    },
  ] as EquipmentView[],
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({}),
    settings: { getUnitsDisplay: { useQuery: () => ({ data: h.display() }) } },
    workouts: {
      active: { useQuery: () => ({ data: h.active() }) },
      logs: { useQuery: () => ({ data: [] }) },
      lastExercise: { useQuery: () => ({ data: null }) },
      exerciseHistory: { useQuery: () => ({ data: undefined }) },
      log: { useMutation: () => ({ mutate: h.save }) },
    },
    equipment: {
      list: { useQuery: () => ({ data: h.equipment }) },
      ladder: { useQuery: () => ({ data: undefined, isLoading: false }) },
      create: { useMutation: () => ({}) },
      update: { useMutation: () => ({}) },
      delete: { useMutation: () => ({}) },
    },
    exercises: { list: { useQuery: () => ({ data: [] }) } },
    hc: { compare: { useQuery: () => ({ data: [] }) } },
    engagement: {
      record: { useMutation: () => ({ mutate: vi.fn() }) },
      rollup: {
        useQuery: () => ({
          data: { weeks: [], totals: { events: 0, sessionStarts: 0, abandonedAfterSetOne: 0 } },
        }),
      },
      recent: { useQuery: () => ({ data: [] }) },
    },
  },
}));

const WorkoutsPage = Route.options.component as () => React.ReactElement;

function renderWorkout(
  exercises: WorkoutSessionView['exercises'],
  actuals: LoggedExercise[],
  done = true,
): void {
  const log = done
    ? {
        id: 6,
        date: '2026-12-07',
        planId: 1,
        weekIndex: 0,
        sessionIndex: 0,
        sessionTitle: 'Floor Press day',
        exercises: actuals,
        durationMin: null,
        notes: null,
        createdAt: 0,
      }
    : null;
  const session: WorkoutSessionView = {
    title: 'Floor Press day',
    date: '2026-12-07',
    weekIndex: 0,
    sessionIndex: 0,
    due: true,
    isToday: false,
    done,
    exercises,
    log,
  };
  h.active.mockReturnValue({
    today: '2026-12-08',
    completion: { weekIndex: 0, planned: 1, done: done ? 1 : 0, pct: done ? 100 : 0 },
    sessions: [session],
    plan: {
      id: 1,
      name: 'Floor press block',
      status: 'active',
      startDate: '2026-12-07',
      weeks: [{ sessions: [{ title: session.title, dayOffset: 0, exercises }] }],
      rationale: 'synthetic per-set fixture',
      pushedBy: 'coach',
      createdAt: 0,
      completedAt: null,
    },
  });
  renderWithRouter(<WorkoutsPage />);
}

function openSession(): void {
  fireEvent.click(screen.getByRole('button', { name: /floor press day/i }));
}

function savedSets(): Array<Record<string, unknown>> {
  const request = h.save.mock.calls[0]?.[0] as { exercises: LoggedExercise[] } | undefined;
  if (request === undefined) throw new Error('save was not called');
  return request.exercises[0]?.sets ?? [];
}

function setInputs(name: string, role: 'spinbutton' | 'textbox' = 'spinbutton') {
  return screen.getAllByRole(role, { name }) as HTMLInputElement[];
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});

it('reopens mixed sets with their own stored setup and round-trips them', () => {
  const set1Equipment = {
    romMm: 300,
    stack: [{ equipmentId: 1, doubled: false }],
  };
  const set2Equipment: BandStack = {
    romMm: null,
    stack: [
      {
        equipmentId: 1,
        doubled: true,
        orientation: 'longways',
        attachment: 'door_anchor',
        spacers: 2,
      },
      { equipmentId: 2, doubled: true },
    ],
  };
  renderWorkout(
    [{ name: 'Floor Press', sets: 2, repTarget: '15-20' }],
    [
      {
        name: 'Floor Press',
        exerciseIndex: 0,
        sets: [
          { setIndex: 0, reps: 20, kg: 0, equipment: set1Equipment },
          { setIndex: 1, reps: 17, kg: 0, equipment: set2Equipment },
        ],
      },
    ],
  );
  openSession();

  const set1Summary = screen.getByRole('button', { name: 'set 1 setup' }).textContent ?? '';
  expect(set1Summary).toContain('White single');
  const set2Summary = screen.getByRole('button', { name: 'set 2 setup' }).textContent ?? '';
  expect(set2Summary).toContain('White doubled');
  expect(set2Summary).toContain('longways');
  expect(set2Summary).toContain('door anchor');
  expect(set2Summary).toContain('2 spacers');
  expect(set2Summary).toContain('Yellow doubled');

  // ROM present for set 1 → an estimate; set 2 has no ROM → unavailable
  expect(screen.getByText(/estimate, from band specs/)).toBeTruthy();
  expect(screen.getByText('estimate unavailable — setup recorded')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'replace this log' }));
  expect(savedSets()).toEqual([
    {
      setIndex: 0,
      reps: 20,
      kg: 0,
      rpe: null,
      equipment: set1Equipment,
    },
    {
      setIndex: 1,
      reps: 17,
      kg: 0,
      rpe: null,
      equipment: set2Equipment,
    },
  ]);
});

it("copies the previous set's setup into one row only", () => {
  const band = { romMm: 300, stack: [{ equipmentId: 1, doubled: false }] };
  renderWorkout(
    [{ name: 'Floor Press', sets: 3, repTarget: '10' }],
    [
      {
        name: 'Floor Press',
        exerciseIndex: 0,
        sets: [
          { setIndex: 0, reps: 10, kg: 0, equipment: band },
          { setIndex: 1, reps: 8, kg: 20 },
          { setIndex: 2, reps: 6, kg: 25 },
        ],
      },
    ],
  );
  openSession();
  fireEvent.click(screen.getByRole('button', { name: 'set 2 setup' }));
  fireEvent.click(screen.getByRole('button', { name: "copy previous set's setup" }));
  fireEvent.click(screen.getByRole('button', { name: 'replace this log' }));

  const sets = savedSets();
  expect(sets[0]?.equipment).toEqual(band);
  expect(sets[1]?.equipment).toEqual(band);
  expect(sets[1]?.kg).toBe(0);
  // the third row kept its own weight log
  expect(sets[2]?.equipment).toBeUndefined();
  expect(sets[2]?.kg).toBe(25);
});

it('switching one row band → weight leaves another row’s stored set untouched', () => {
  const white = { romMm: 300, stack: [{ equipmentId: 1, doubled: false }] };
  const yellow = { romMm: 200, stack: [{ equipmentId: 2, doubled: true }] };
  renderWorkout(
    [{ name: 'Floor Press', sets: 2, repTarget: '10' }],
    [
      {
        name: 'Floor Press',
        exerciseIndex: 0,
        sets: [
          { setIndex: 0, reps: 10, kg: 0, equipment: white },
          { setIndex: 1, reps: 9, kg: 0, equipment: yellow },
        ],
      },
    ],
  );
  openSession();
  fireEvent.click(screen.getByRole('button', { name: 'set 1 setup' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'set 1 load kind' }), {
    target: { value: 'weight' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'replace this log' }));

  const sets = savedSets();
  expect(sets[0]?.equipment).toBeUndefined();
  expect(sets[1]?.equipment).toEqual(yellow);
  expect(screen.getByRole('button', { name: 'set 2 setup' }).textContent).toContain(
    'Yellow doubled',
  );
});

it('persists RIR and cadence without inventing a phase', () => {
  renderWorkout([{ name: 'Floor Press', sets: 1, repTarget: '10' }], [], false);
  openSession();
  expect(setInputs('reps')[0]?.value).toBe('10');

  fireEvent.change(setInputs('rir')[0] as HTMLInputElement, { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'set 1 setup' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'set 1 down s' }), {
    target: { value: '3' },
  });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'set 1 up s' }), {
    target: { value: '1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'log this session' }));

  const sets = savedSets();
  expect(sets[0]?.rir).toBe(2);
  expect(sets[0]?.cadence).toEqual({ downS: 3, pauseS: null, upS: 1 });
  expect(sets[0]?.rpe).toBeNull();
});

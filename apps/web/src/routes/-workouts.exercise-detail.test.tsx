// @vitest-environment jsdom

import type {
  ActiveWorkoutView,
  EquipmentView,
  ExerciseHistoryView,
  ExerciseView,
  LastPerformanceView,
  WorkoutLogView,
} from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ExerciseDetail } from '../components/workouts/ExerciseDetail';
import { renderWithRouter } from '../lib/testRouter';

const h = vi.hoisted(() => ({
  library: vi.fn<() => ExerciseView[]>(),
  logs: vi.fn<() => WorkoutLogView[]>(),
  active: vi.fn<() => ActiveWorkoutView | undefined>(),
  history: vi.fn<() => ExerciseHistoryView | undefined>(),
  last: vi.fn<() => LastPerformanceView | null>(),
  equipment: vi.fn<() => EquipmentView[]>(),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    exercises: { list: { useQuery: () => ({ data: h.library(), isLoading: false }) } },
    workouts: {
      logs: { useQuery: () => ({ data: h.logs() }) },
      active: { useQuery: () => ({ data: h.active() }) },
      exerciseHistory: { useQuery: () => ({ data: h.history() }) },
      lastExercise: { useQuery: () => ({ data: h.last() }) },
    },
    equipment: { list: { useQuery: () => ({ data: h.equipment() }) } },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function equipmentList(): EquipmentView[] {
  return [
    {
      id: 1,
      label: 'White',
      kind: 'band',
      bandSpec: null,
      stiffnessLbf: null,
      lambdaHi: null,
      lambdaLo: null,
      lambdaLoBasis: null,
      forceModel: null,
      lengthIn: 38,
      widthIn: 0.5,
      thicknessIn: 0.05,
      ratedLbfMin: 20,
      ratedLbfMax: 40,
      workingLoadLbf: null,
      routing: null,
      handling: null,
      notes: null,
      createdAt: 0,
      updatedAt: 0,
    },
  ];
}

function library(): ExerciseView[] {
  return [
    {
      id: 12,
      name: 'Z Press',
      setup: 'singled',
      muscleGroups: ['front-delts', 'triceps'],
      families: ['shoulders'],
      equipment: ['band', 'bar'],
    },
  ];
}

function bandStack(attachment: 'bar' | 'plate' = 'bar') {
  return {
    romMm: 304.8,
    stack: [
      { equipmentId: 1, doubled: false, orientation: 'longways' as const, attachment, spacers: 2 },
    ],
  };
}

function log(overrides: Partial<WorkoutLogView> = {}): WorkoutLogView {
  return {
    id: 1,
    date: '2026-12-02',
    planId: 2,
    weekIndex: 1,
    sessionIndex: 0,
    sessionTitle: 'Upper A',
    exercises: [
      {
        name: 'Z Press',
        exerciseId: 12,
        sets: [
          { reps: 12, kg: 0, rir: 1, equipment: bandStack(), meanForceN: 96, volumeJ: 351 },
          { reps: 11, kg: 0, rir: 2, equipment: bandStack(), meanForceN: 96, volumeJ: 322 },
        ],
      },
    ],
    durationMin: 48,
    notes: null,
    createdAt: 0,
    ...overrides,
  };
}

function activeView(): ActiveWorkoutView {
  return {
    plan: null,
    today: '2026-12-11',
    completion: { weekIndex: 0, planned: 1, done: 0, pct: 0 },
    sessions: [
      {
        weekIndex: 0,
        sessionIndex: 0,
        date: '2026-12-11',
        title: 'Upper A',
        exercises: [{ name: 'Z Press', exerciseId: 12, sets: 3, repTarget: '12' }],
        done: false,
        isToday: true,
        due: true,
        log: null,
      },
    ],
  };
}

function history(): ExerciseHistoryView {
  return {
    exercise: { exerciseId: 12, name: 'Z Press' },
    points: [],
    series: {
      mass: [],
      band: [
        { date: '2026-11-20', kind: 'band', value: 1_010, unit: 'J' },
        { date: '2026-12-02', kind: 'band', value: 966, unit: 'J' },
      ],
    },
  };
}

function renderDetail(): void {
  renderWithRouter(<ExerciseDetail exerciseId={12} />, { path: '/workouts/exercise/12' });
}

it('leads with the movement’s own setup authority and the how-to card', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([log()]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(history());
  h.last.mockReturnValue(null);
  h.equipment.mockReturnValue(equipmentList());

  renderDetail();

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Z Press');
  expect(screen.getByText(/Recorded singled/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'How to' })).toBeTruthy();
  // the copy is not authored yet, and the card says so instead of inventing cues
  expect(screen.getByText(/The authored how-to copy is not in the library yet/)).toBeTruthy();
});

it('adds the safety line only when a plate is involved', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([log()]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(history());
  h.last.mockReturnValue(null);
  h.equipment.mockReturnValue(equipmentList());

  const { container, unmount } = renderWithRouter(<ExerciseDetail exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });
  expect(container.textContent).not.toContain('never step off the plate');
  unmount();

  h.logs.mockReturnValue([
    log({
      exercises: [
        {
          name: 'Z Press',
          exerciseId: 12,
          sets: [{ reps: 10, kg: 0, equipment: bandStack('plate') }],
        },
      ],
    }),
  ]);
  renderWithRouter(<ExerciseDetail exerciseId={12} />, { path: '/workouts/exercise/12' });
  expect(screen.getByText(/never step off the plate/)).toBeTruthy();
});

it('shows one chart mode at a time and never mixes joules with pounds', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([log()]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(history());
  h.last.mockReturnValue(null);
  h.equipment.mockReturnValue(equipmentList());

  renderDetail();

  expect(screen.getByRole('tab', { name: 'Band work · J' }).getAttribute('aria-selected')).toBe(
    'true',
  );
  expect(
    screen.getByRole('img', { name: /Estimated band work per session for Z Press/ }),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole('tab', { name: 'Mass · lb' }));
  expect(
    screen.getByText(/Mass charts cover barbell, dumbbell and machine sets only/),
  ).toBeTruthy();
  expect(screen.queryByRole('img', { name: /Estimated band work/ })).toBeNull();

  fireEvent.click(screen.getByRole('tab', { name: 'Reps · setup' }));
  expect(screen.getByRole('img', { name: /Top-set reps/ })).toBeTruthy();
  expect(screen.getByText(/Reps only compare inside one setup signature/)).toBeTruthy();
});

it('reads the last five performances and the setup history back', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([
    log(),
    log({
      id: 2,
      date: '2026-11-27',
      exercises: [
        {
          name: 'Z Press',
          exerciseId: 12,
          sets: [{ reps: 13, kg: 0, rir: 1, equipment: bandStack(), meanForceN: 96, volumeJ: 380 }],
        },
      ],
    }),
  ]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(history());
  h.last.mockReturnValue({
    date: '2026-12-02',
    logId: 1,
    setIndex: 0,
    reps: 12,
    rir: 1,
    rpe: null,
    equipmentSummary: 'White single, longways, bar, 2 spacers',
    kg: null,
  });
  h.equipment.mockReturnValue(equipmentList());

  renderDetail();

  const table = screen.getByRole('table', { name: 'Last five Z Press performances' });
  expect(table.textContent).toContain('2 Dec');
  expect(table.textContent).toContain('27 Nov');
  expect(table.textContent).toContain('21.6 lbf');
  expect(table.textContent).toContain('351 J');

  const setups = screen.getByRole('table', { name: 'Setups recorded for Z Press' });
  expect(setups.textContent).toContain('White · single · longways · bar · 2 sp · 12 in');
  expect(setups.textContent).toContain('3'); // three sets share the setup
});

it('keeps an empty table for a movement that was never logged', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(undefined);
  h.last.mockReturnValue(null);
  h.equipment.mockReturnValue(equipmentList());

  renderDetail();

  expect(screen.getByText(/Never logged. The table stays empty/)).toBeTruthy();
  expect(screen.getByText('No setups recorded yet.')).toBeTruthy();
  expect(screen.getByText(/No band work to plot/)).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Reps · setup' }));
  expect(screen.getByText(/No recorded sets yet, so there is nothing to plot/)).toBeTruthy();
});

it('names the planned sessions that use the movement', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([log()]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(history());
  h.last.mockReturnValue(null);
  h.equipment.mockReturnValue(equipmentList());

  renderDetail();

  const used = screen.getByRole('table', { name: 'Sessions using Z Press' });
  expect(used.textContent).toContain('Upper A');
  expect(used.textContent).toContain('3 sets');
});

it('falls back to the vendor link when no local demo file exists, with no player', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([log()]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(history());
  h.last.mockReturnValue(null);
  h.equipment.mockReturnValue(equipmentList());

  const { container } = renderWithRouter(<ExerciseDetail exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });

  expect(container.querySelector('video')).toBeNull();
  const link = screen.getByRole('link', { name: /Watch on Harambé’s site/ });
  expect(link.getAttribute('href')).toBe('https://harambe.fit/');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(screen.getByText('local copy not downloaded')).toBeTruthy();
});

it('says plainly when the id is not in the library', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(undefined);
  h.last.mockReturnValue(null);
  h.equipment.mockReturnValue(equipmentList());

  renderWithRouter(<ExerciseDetail exerciseId={999} />, { path: '/workouts/exercise/999' });

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Movement not in the library');
  expect(screen.getByText(/No library row carries id 999/)).toBeTruthy();
});

it('carries no personal-best marker and no consecutive-day counter', () => {
  h.library.mockReturnValue(library());
  h.logs.mockReturnValue([log()]);
  h.active.mockReturnValue(activeView());
  h.history.mockReturnValue(history());
  h.last.mockReturnValue(null);
  h.equipment.mockReturnValue(equipmentList());

  const { container } = renderWithRouter(<ExerciseDetail exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });
  const text = (container.textContent ?? '').toLowerCase();
  expect(text).not.toContain('personal best');
  expect(text).not.toContain('streak');
  expect(
    screen.getByText(/No personal-best marker, no rank, no consecutive-day counter/),
  ).toBeTruthy();
});

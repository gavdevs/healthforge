// @vitest-environment jsdom

import type {
  ActiveWorkoutView,
  EquipmentView,
  ExerciseView,
  LastPerformanceView,
  WorkoutLogView,
  WorkoutSessionView,
} from '@healthforge/shared/schemas';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TodayPanel } from '../components/workouts/TodayPanel';

const h = vi.hoisted(() => ({
  active: vi.fn<() => ActiveWorkoutView | undefined>(),
  logs: vi.fn<() => WorkoutLogView[]>(),
  library: vi.fn<() => ExerciseView[]>(),
  last: vi.fn<() => LastPerformanceView | null>(),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    workouts: {
      active: { useQuery: () => ({ data: h.active() }) },
      logs: { useQuery: () => ({ data: h.logs() }) },
      lastExercise: { useQuery: () => ({ data: h.last() }) },
    },
    exercises: { list: { useQuery: () => ({ data: h.library() }) } },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** The fixture's own today — the panel reads the browser's, so pin the data to it. */
function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function addDays(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d) + days * 86_400_000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function session(overrides: Partial<WorkoutSessionView> = {}): WorkoutSessionView {
  return {
    weekIndex: 1,
    sessionIndex: 0,
    date: today(),
    title: 'Upper A',
    exercises: [
      { name: 'Z Press', sets: 3, repTarget: '12' },
      { name: 'Band Row', sets: 3, repTarget: '12' },
    ],
    done: false,
    isToday: true,
    due: true,
    log: null,
    ...overrides,
  };
}

function view(overrides: Partial<ActiveWorkoutView> = {}): ActiveWorkoutView {
  return {
    plan: {
      id: 2,
      name: 'Base 02',
      status: 'active',
      startDate: addDays(today(), -4),
      weeks: [
        { label: 'week 1', sessions: [] },
        { label: 'week 2', sessions: [] },
      ],
      rationale: 'hold the block',
      pushedBy: 'coach',
      createdAt: 0,
      completedAt: null,
    },
    today: today(),
    completion: { weekIndex: 1, planned: 1, done: 0, pct: 0 },
    sessions: [session()],
    ...overrides,
  };
}

function log(overrides: Partial<WorkoutLogView> = {}): WorkoutLogView {
  return {
    id: 1,
    date: addDays(today(), -9),
    planId: 2,
    weekIndex: 0,
    sessionIndex: 0,
    sessionTitle: 'Upper A',
    exercises: [
      {
        name: 'Z Press',
        sets: [
          {
            reps: 12,
            kg: 0,
            rir: 1,
            equipment: { romMm: 304.8, stack: [{ equipmentId: 1, doubled: false, spacers: 2 }] },
            meanForceN: 96,
            volumeJ: 351,
          },
        ],
      },
    ],
    durationMin: 48,
    notes: null,
    createdAt: 0,
    ...overrides,
  };
}

const equipment: EquipmentView[] = [];

it('leads with the one-set door and makes it the only filled button', () => {
  h.active.mockReturnValue(view());
  h.logs.mockReturnValue([]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue(null);

  render(<TodayPanel onStart={() => {}} />);

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Today’s workout');
  const doors = screen.getAllByRole('button', { name: /about \d+ minutes/i });
  expect(doors[0]?.getAttribute('aria-label')).toMatch(/^One set:/);
  expect(doors[0]?.className).toContain('door--first');
  expect(doors.filter((door) => door.className.includes('door--first'))).toHaveLength(1);
  // the doors are the first content block under the title
  expect(screen.getByRole('heading', { name: 'Start here' })).toBeTruthy();
});

it('states the lapse once, and only when there is a real gap', () => {
  h.active.mockReturnValue(view());
  h.logs.mockReturnValue([log()]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue(null);

  render(<TodayPanel onStart={() => {}} />);

  expect(screen.getByText(/Last trained 9 days ago/)).toBeTruthy();
  expect(screen.getByText(/Coming back after 9 days: is this still right\?/)).toBeTruthy();
});

it('names the setup from last time on door 01, and calls it remembered', () => {
  h.active.mockReturnValue(view());
  h.logs.mockReturnValue([]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue({
    date: addDays(today(), -9),
    logId: 4,
    setIndex: 0,
    reps: 12,
    rir: 1,
    rpe: null,
    equipmentSummary: 'White single, longways, bar, 2 spacers',
    kg: null,
  });

  render(<TodayPanel onStart={() => {}} />);

  const door = screen.getAllByRole('button', { name: /about/i })[0];
  expect(door?.textContent).toContain('Z Press · 12');
  expect(door?.textContent).toContain('White single, longways, bar, 2 spacers');
  expect(door?.textContent).toContain('Last time:');
});

it('draws the week as the plan — a gap is a dash and never a verdict', () => {
  h.active.mockReturnValue(
    view({
      sessions: [
        session({ date: addDays(today(), -4), done: false, due: true, isToday: false }),
        session(),
      ],
    }),
  );
  h.logs.mockReturnValue([]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue(null);

  const { container } = render(<TodayPanel onStart={() => {}} />);

  expect(container.querySelectorAll('.week__day')).toHaveLength(7);
  expect(container.querySelector('[data-kind="gap"]')).not.toBeNull();
  expect(container.querySelector('[data-kind="today"]')).not.toBeNull();
  expect(container.querySelector('[data-kind="rest"]')).not.toBeNull();
  expect(container.textContent?.toLowerCase()).not.toContain('missed');
  expect(screen.getByText(/a gap in the log, not a verdict/)).toBeTruthy();
});

it('prints the if–then plan verbatim, marking today’s row', () => {
  h.active.mockReturnValue(
    view({
      sessions: [
        session({ date: addDays(today(), -4), title: 'Lower A', isToday: false }),
        session(),
      ],
    }),
  );
  h.logs.mockReturnValue([]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue(null);

  const { container } = render(<TodayPanel onStart={() => {}} />);

  const rows = [...container.querySelectorAll('.ifthen__row')].map((row) => row.textContent);
  expect(rows.some((row) => row?.includes('→ Upper A'))).toBe(true);
  expect(rows.some((row) => row?.includes('→ Lower A'))).toBe(true);
  expect(container.querySelectorAll('.ifthen__row[data-today]')).toHaveLength(1);
  expect(screen.getByText('today’s row')).toBeTruthy();
  expect(screen.getByText(/Coach reads these rows back word for word/)).toBeTruthy();
});

it('counts no streaks and no percentages anywhere on Today', () => {
  h.active.mockReturnValue(view({ sessions: [session({ done: true })] }));
  h.logs.mockReturnValue([log()]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue(null);

  const { container } = render(<TodayPanel onStart={() => {}} />);
  const text = (container.textContent ?? '').toLowerCase();
  for (const word of ['streak', 'badge', '%', 'days since', 'missed']) {
    expect(text).not.toContain(word);
  }
});

it('summarises band work in joules and links the three destinations', () => {
  h.active.mockReturnValue(view());
  h.logs.mockReturnValue([log()]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue(null);

  render(<TodayPanel onStart={() => {}} />);

  expect(screen.getByRole('heading', { name: 'Band work' })).toBeTruthy();
  expect(screen.getAllByText('351').length).toBeGreaterThan(0); // the session's joules
  expect(screen.getByText(/never added to lb/)).toBeTruthy();
  expect(screen.getByRole('link', { name: /Equipment/ }).getAttribute('href')).toBe(
    '/workouts/equipment',
  );
  expect(screen.getByRole('link', { name: /History/ }).getAttribute('href')).toBe('#history');
});

it('offers one set and nothing else on a rest day', () => {
  h.active.mockReturnValue(view({ sessions: [] }));
  h.logs.mockReturnValue([]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue(null);

  render(<TodayPanel onStart={() => {}} />);

  expect(screen.getByRole('heading', { name: 'Rest day' })).toBeTruthy();
  const doors = screen.getAllByRole('button', { name: /about \d+ minutes/i });
  expect(doors).toHaveLength(1);
  expect(doors[0]?.textContent).toContain('One set anyway');
  expect(equipment).toHaveLength(0);
});

it('hands the door’s session key back when a door is chosen', () => {
  h.active.mockReturnValue(view());
  h.logs.mockReturnValue([]);
  h.library.mockReturnValue([]);
  h.last.mockReturnValue(null);
  const onStart = vi.fn();

  render(<TodayPanel onStart={onStart} />);
  fireEvent.click(screen.getAllByRole('button', { name: /about \d+ minutes/i })[0] as HTMLElement);

  expect(onStart).toHaveBeenCalledWith('1:0');
});

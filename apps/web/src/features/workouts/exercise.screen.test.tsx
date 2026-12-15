// @vitest-environment jsdom

import type {
  ExerciseDetailView,
  ExerciseHistoryView,
  WorkoutRecentPerformancesView,
} from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { renderWithRouter } from '../../lib/testRouter';
import { copy } from './copy';
import { ExerciseScreen } from './ExerciseScreen';
import { exerciseDetail, exerciseHistoryView, performance, recentPerformances } from './fixtures';

/**
 * The Exercise screen, against W7's second and third acceptance lines: **one
 * chart mode at a time**, and **imperial primary**.
 *
 * The chart test counts the plotted series in the DOM. That is the whole point:
 * an implementation that renders both series and hides one with CSS, or that
 * plots a second axis, cannot pass a count of `[data-chart-mode]` elements. The
 * unit checks read the rendered text and demand pounds, pounds-force and joules
 * — and no leading kilogram anywhere.
 */

interface QueryState<T> {
  data: T | undefined;
  isPending: boolean;
  isError: boolean;
  dataUpdatedAt: number;
  refetch?: () => void;
}

const h = vi.hoisted(() => ({
  detail: vi.fn<() => QueryState<ExerciseDetailView>>(),
  performances: vi.fn<() => QueryState<WorkoutRecentPerformancesView>>(),
  history: vi.fn<() => QueryState<ExerciseHistoryView>>(),
  refetch: vi.fn(),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    exercises: { get: { useQuery: () => ({ ...h.detail(), refetch: h.refetch }) } },
    workoutSessions: {
      recentPerformances: { useQuery: () => ({ ...h.performances(), refetch: h.refetch }) },
      exerciseHistory: { useQuery: () => ({ ...h.history(), refetch: h.refetch }) },
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function ok<T>(data: T): QueryState<T> {
  return { data, isPending: false, isError: false, dataUpdatedAt: Date.now() };
}

function standard(): void {
  h.detail.mockReturnValue(ok(exerciseDetail()));
  h.performances.mockReturnValue(ok(recentPerformances([performance()])));
  h.history.mockReturnValue(ok(exerciseHistoryView()));
}

it('renders the movement, its steps and its cues — the library’s own words', () => {
  standard();
  renderWithRouter(<ExerciseScreen exerciseId={12} />, { path: '/workouts/exercise/12' });

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Z Press');
  expect(screen.getByText(copy.exerciseStepsHeading)).toBeDefined();
  expect(screen.getByText('Loop the band under the plate and stand on it')).toBeDefined();
  expect(screen.getByText('Sit tall and press overhead')).toBeDefined();
  expect(screen.getByText(copy.exerciseCuesHeading)).toBeDefined();
  expect(screen.getByText('Ribs down')).toBeDefined();
});

it('prints the plate safety line once, on its own row', () => {
  standard();
  const { container } = renderWithRouter(<ExerciseScreen exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });
  const matches = screen.getAllByText('Never step off the plate while bands are under tension');
  expect(matches).toHaveLength(1);
  // and it is not also sitting in the step list
  expect(container.querySelectorAll('.tl-safety')).toHaveLength(1);
  expect(container.querySelectorAll('.tl-step-item')).toHaveLength(2);
});

it('prints the last five with pounds and pounds-force, never a leading kilogram', () => {
  standard();
  const { container } = renderWithRouter(<ExerciseScreen exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });
  expect(screen.getByText('2 Dec · 8 reps')).toBeDefined();
  expect(screen.getByText('White single')).toBeDefined();
  expect(screen.getByText('est. 21–35 lbf')).toBeDefined();
  expect(container.textContent).not.toContain('kg');
});

it('converts a mass performance to pounds', () => {
  h.detail.mockReturnValue(ok(exerciseDetail()));
  h.performances.mockReturnValue(
    ok(
      recentPerformances([
        performance({ bandSummary: null, kg: 20.41165665, force: null, forceBasis: null }),
      ]),
    ),
  );
  h.history.mockReturnValue(ok(exerciseHistoryView()));
  const { container } = renderWithRouter(<ExerciseScreen exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });
  expect(screen.getByText('45 lb')).toBeDefined();
  expect(container.textContent).not.toContain('20.4 kg');
});

it('plots exactly one chart mode, and the chips swap which one', () => {
  standard();
  const { container } = renderWithRouter(<ExerciseScreen exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });

  const plotted = () => container.querySelectorAll('[data-chart-mode]');
  expect(plotted()).toHaveLength(1);
  expect(plotted()[0]?.getAttribute('data-chart-mode')).toBe('mass');
  expect(plotted()[0]?.querySelectorAll('polyline, circle')).toHaveLength(1);
  // the caption carries the mode's own unit, and only that unit
  expect(screen.getByTestId('chart-caption').textContent).toBe('newest 50 lb · 1 session');

  fireEvent.click(screen.getByRole('button', { name: copy.exerciseChartWork }));

  expect(plotted()).toHaveLength(1);
  expect(plotted()[0]?.getAttribute('data-chart-mode')).toBe('band');
  expect(plotted()[0]?.querySelectorAll('polyline, circle')).toHaveLength(1);
  expect(screen.getByTestId('chart-caption').textContent).toBe('newest 208 J · 2 sessions');

  // both series are never on screen at once, before or after the switch
  expect(container.querySelectorAll('polyline')).toHaveLength(1);
});

it('names the visible mode with aria-pressed rather than colour alone', () => {
  standard();
  renderWithRouter(<ExerciseScreen exerciseId={12} />, { path: '/workouts/exercise/12' });
  expect(
    screen.getByRole('button', { name: copy.exerciseChartMass }).getAttribute('aria-pressed'),
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: copy.exerciseChartWork }));
  expect(
    screen.getByRole('button', { name: copy.exerciseChartWork }).getAttribute('aria-pressed'),
  ).toBe('true');
  expect(
    screen.getByRole('button', { name: copy.exerciseChartMass }).getAttribute('aria-pressed'),
  ).toBe('false');
});

it('says a mode has no values instead of drawing a flat line at zero', () => {
  h.detail.mockReturnValue(ok(exerciseDetail()));
  h.performances.mockReturnValue(ok(recentPerformances([])));
  h.history.mockReturnValue(
    ok({
      exercise: { exerciseId: 12, name: 'Z Press' },
      points: [],
      series: { mass: [], band: [] },
    }),
  );
  const { container } = renderWithRouter(<ExerciseScreen exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });
  expect(screen.getByText(copy.exerciseChartNone)).toBeDefined();
  expect(container.querySelectorAll('[data-chart-mode]')).toHaveLength(0);
});

it('keeps the steps when the movement has never been performed', () => {
  h.detail.mockReturnValue(ok(exerciseDetail()));
  h.performances.mockReturnValue(ok(recentPerformances([])));
  h.history.mockReturnValue(ok(exerciseHistoryView()));
  renderWithRouter(<ExerciseScreen exerciseId={12} />, { path: '/workouts/exercise/12' });
  expect(screen.getByText(copy.exerciseEmpty)).toBeDefined();
  expect(screen.getByText('Ribs down')).toBeDefined();
});

it('names a guide field the library never authored', () => {
  h.detail.mockReturnValue(
    ok(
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
    ),
  );
  h.performances.mockReturnValue(ok(recentPerformances([])));
  h.history.mockReturnValue(ok(exerciseHistoryView()));
  renderWithRouter(<ExerciseScreen exerciseId={12} />, { path: '/workouts/exercise/12' });
  expect(screen.getByText(copy.exerciseGapSteps)).toBeDefined();
  expect(screen.getByText(copy.exerciseGapCues)).toBeDefined();
  expect(screen.getByText(copy.exerciseGapDemo)).toBeDefined();
});

it('links the demo out, and does not fetch it on load', () => {
  standard();
  const { container } = renderWithRouter(<ExerciseScreen exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });
  const link = screen.getByRole('link', { name: new RegExp(copy.exerciseWatchOnWeb) });
  expect(link.getAttribute('href')).toBe('https://example.test/z-press.mp4');
  expect(link.getAttribute('rel')).toBe('noreferrer');
  // no video element and no thumbnail pipeline (§11)
  expect(container.querySelectorAll('video, img')).toHaveLength(0);
});

it('fails as a row that names its retry, and the row retries', () => {
  h.detail.mockReturnValue({ data: undefined, isPending: false, isError: true, dataUpdatedAt: 0 });
  h.performances.mockReturnValue({
    data: undefined,
    isPending: true,
    isError: false,
    dataUpdatedAt: 0,
  });
  h.history.mockReturnValue({ data: undefined, isPending: true, isError: false, dataUpdatedAt: 0 });
  renderWithRouter(<ExerciseScreen exerciseId={12} />, { path: '/workouts/exercise/12' });
  const failure = screen.getByRole('alert');
  expect(failure.textContent).toBe(copy.exerciseError);
  fireEvent.click(screen.getByRole('button', { name: copy.exerciseError }));
  expect(h.refetch).toHaveBeenCalled();
});

it('shows skeleton lines while the movement loads — never a spinner', () => {
  h.detail.mockReturnValue({ data: undefined, isPending: true, isError: false, dataUpdatedAt: 0 });
  h.performances.mockReturnValue({
    data: undefined,
    isPending: true,
    isError: false,
    dataUpdatedAt: 0,
  });
  h.history.mockReturnValue({ data: undefined, isPending: true, isError: false, dataUpdatedAt: 0 });
  const { container } = renderWithRouter(<ExerciseScreen exerciseId={12} />, {
    path: '/workouts/exercise/12',
  });
  expect(container.querySelectorAll('.tl-skeleton')).toHaveLength(5);
  expect(container.textContent).not.toMatch(/spinner|loading/i);
});

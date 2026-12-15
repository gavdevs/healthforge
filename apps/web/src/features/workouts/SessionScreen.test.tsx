// @vitest-environment jsdom

import type { WorkoutHistoryView, WorkoutSessionTreeView } from '@healthforge/shared/schemas';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../lib/testRouter';
import { basis, exerciseView, sessionTree, setView } from './__fixtures__/session';
import { restKey } from './restTimer';
import { SessionScreen } from './SessionScreen';
import { keptKey, readKept } from './sessionDrafts';

const h = vi.hoisted(() => ({
  session: vi.fn<() => WorkoutSessionTreeView | null>(),
  history: vi.fn<() => WorkoutHistoryView | undefined>(),
  upsert: vi.fn<(input: unknown) => Promise<unknown>>(),
  pause: vi.fn(),
  resume: vi.fn(),
  close: vi.fn(),
  refetch: vi.fn<() => Promise<unknown>>(),
  loading: false,
  error: false,
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    workoutSessions: {
      session: {
        useQuery: () => ({
          data: h.session(),
          isLoading: h.loading,
          isError: h.error,
          refetch: h.refetch,
        }),
      },
      history: { useQuery: () => ({ data: h.history() }) },
    },
    workouts: {
      sets: {
        upsert: {
          useMutation: () => ({ mutateAsync: h.upsert, isPending: false }),
        },
      },
      sessions: {
        pause: { useMutation: () => ({ mutate: h.pause, isPending: false }) },
        resume: { useMutation: () => ({ mutate: h.resume, isPending: false }) },
        close: { useMutation: () => ({ mutate: h.close, isPending: false }) },
      },
    },
  },
}));

const NOW = new Date(2026, 11, 14, 9, 30, 0).getTime();
const STARTED = NOW - 22 * 60_000;

/**
 * The plan's own session (§5.2): Z Press, three sets, one of them next; Floor
 * Press with a set that was recorded at a load the model cannot estimate.
 */
function upperA(overrides: Partial<WorkoutSessionTreeView> = {}): WorkoutSessionTreeView {
  return sessionTree({
    startedAt: STARTED,
    next: { exercisePosition: 0, setPosition: 2 },
    exercises: [
      exerciseView({
        position: 0,
        name: 'Z Press',
        sets: [
          setView({ position: 0, ...basis('complete'), romMm: 300 }),
          setView({ position: 1, ...basis('rom_missing'), reps: 8, rir: 1 }),
          setView({
            position: 2,
            state: 'pending',
            reps: null,
            rir: null,
            romMm: null,
            bands: [],
            bandSummary: null,
          }),
        ],
      }),
      exerciseView({
        position: 1,
        exerciseId: 9,
        name: 'Floor Press',
        targetReps: '12',
        sets: [setView({ position: 0, ...basis('model_missing'), reps: 12, rir: 0 })],
      }),
    ],
    ...overrides,
  });
}

function history(rows: number[]): WorkoutHistoryView {
  return {
    filter: 'complete',
    rows: rows.map((durationMin, index) =>
      sessionTree({ ref: `past-${index}`, status: 'complete', durationMin }),
    ),
    total: rows.length,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  h.session.mockReturnValue(upperA());
  h.history.mockReturnValue(history([40, 42, 50]));
  h.upsert.mockResolvedValue({});
  h.refetch.mockResolvedValue(undefined);
  h.loading = false;
  h.error = false;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

function render(): ReturnType<typeof renderWithRouter> {
  return renderWithRouter(<SessionScreen sessionRef="ref-upper-a" />, {
    path: '/workouts/session/$ref',
  });
}

it('renders the session tree with the honest elapsed clock and time left', () => {
  render();

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Upper A');
  expect(screen.getByText(/22:00/)).toBeTruthy();
  // 42 min measured for this title, 22 elapsed → 20 left, and it says `min left`
  expect(screen.getByText(/20 min left/)).toBeTruthy();
  // the clock is real: a minute later it has moved (and `act` flushes the tick)
  act(() => {
    vi.advanceTimersByTime(60_000);
  });
  expect(screen.getByText(/23:00/)).toBeTruthy();
});

it('prints all three states of the estimate line from the stored basis', () => {
  render();

  // complete — the interval and the work, both model outputs
  expect(screen.getByText('est. 21–35 lbf · 208 J')).toBeTruthy();
  // rom missing — a logged band set whose sweep was never recorded
  expect(screen.getByText('no estimate — ROM missing')).toBeTruthy();
  // band spec missing — a band on the stack with no calibrated curve
  expect(screen.getByText('no estimate — band spec missing')).toBeTruthy();
});

it('marks exactly one set NEXT, and it is the address the set screen opens', () => {
  const { container } = render();

  const next = container.querySelectorAll('[data-next]');
  expect(next).toHaveLength(1);
  const link = screen.getByRole('link', { name: /set 3, NEXT/i });
  expect(link.getAttribute('href')).toBe('/workouts/session/ref-upper-a/set/2');
  // the rows before and after it are links too, but none of them is the primary one
  expect(screen.getByRole('link', { name: /set 1, 8 reps/i })).toBeTruthy();
});

it('names the next set in the rest block, which exists only while resting', () => {
  const { container } = render();
  expect(container.querySelector('[data-rest]')).toBeNull();

  // a rest was running when the tab was closed: 1:12 left, before set 3
  localStorage.setItem(
    restKey('ref-upper-a'),
    JSON.stringify({ startedAt: NOW - 18_000, seconds: 90, next: 2 }),
  );
  cleanup();
  render();

  expect(screen.getByText('Rest 1:12 · next: set 3, 8 reps')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '+15 s' }));
  expect(screen.getByText('Rest 1:27 · next: set 3, 8 reps')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'skip' }));
  expect(container.querySelector('[data-rest]')).toBeNull();
});

it('drops the rest block when the countdown runs out', () => {
  localStorage.setItem(
    restKey('ref-upper-a'),
    JSON.stringify({ startedAt: NOW - 89_000, seconds: 90, next: 2 }),
  );
  const { container } = render();
  expect(container.querySelector('[data-rest]')).not.toBeNull();

  act(() => {
    vi.advanceTimersByTime(2_000);
  });
  expect(container.querySelector('[data-rest]')).toBeNull();
});

it('survives a reload mid-way: the rows come back from the server, the next set moves', () => {
  // the owner logged set 3 before the reload, so the session read now has it
  h.session.mockReturnValue(
    upperA({
      exercises: [
        exerciseView({
          position: 0,
          sets: [
            setView({ position: 0, ...basis('complete') }),
            setView({ position: 1, ...basis('complete') }),
            setView({ position: 2, ...basis('complete'), reps: 7 }),
          ],
        }),
        exerciseView({
          position: 1,
          exerciseId: 9,
          name: 'Floor Press',
          targetReps: '12',
          sets: [
            setView({
              position: 0,
              state: 'pending',
              reps: null,
              rir: null,
              romMm: null,
              bands: [],
              bandSummary: null,
            }),
          ],
        }),
      ],
      next: { exercisePosition: 1, setPosition: 0 },
    }),
  );

  render();

  // the row reads `3 · 7 reps · White single · 2 RIR`
  expect(
    screen.getByText((_, node) => node?.textContent === '3 · 7 reps · White single · 2 RIR'),
  ).toBeTruthy();
  // NEXT has moved on to the Floor Press set
  const next = screen.getByRole('link', { name: /set 4, NEXT/i });
  expect(next.getAttribute('href')).toBe('/workouts/session/ref-upper-a/set/3');
});

it('sends the sets it was holding when the page comes back', async () => {
  localStorage.setItem(
    keptKey('ref-upper-a'),
    JSON.stringify([
      {
        flat: 3,
        at: 1,
        payload: {
          exercise: { position: 1, name: 'Floor Press', exerciseId: 9 },
          position: 0,
          state: 'logged',
          reps: 12,
          kg: null,
          romMm: 300,
          bands: [{ equipmentId: 1 }],
        },
      },
    ]),
  );

  render();

  await vi.waitFor(() => expect(h.upsert).toHaveBeenCalledTimes(1));
  expect(h.upsert.mock.calls[0]?.[0]).toMatchObject({
    ref: 'ref-upper-a',
    position: 0,
    reps: 12,
  });
  // only a server response empties the store
  expect(readKept('ref-upper-a')).toEqual([]);
  await vi.waitFor(() => expect(h.refetch).toHaveBeenCalled());
});

it('shows a write that did not land on its own row — never a toast', async () => {
  h.upsert.mockRejectedValue(new Error('offline'));
  localStorage.setItem(
    keptKey('ref-upper-a'),
    JSON.stringify([
      {
        flat: 3,
        at: 1,
        payload: {
          exercise: { position: 1, name: 'Floor Press', exerciseId: 9 },
          position: 0,
          state: 'logged',
          reps: 12,
          kg: null,
          romMm: 300,
          bands: [{ equipmentId: 1 }],
        },
      },
    ]),
  );

  const { container } = render();

  await vi.waitFor(() => expect(screen.getByText('not saved · retry')).toBeTruthy());
  expect(container.querySelector('[data-state="failed"]')).not.toBeNull();
  // the failure is in the row and nowhere else: no status region, no alert, no dialog
  expect(container.querySelector('[role="status"], [role="alert"], [role="dialog"]')).toBeNull();
  // the draft is still held, so a reload can retry it
  expect(readKept('ref-upper-a')).toHaveLength(1);

  // pressing the row retries the same body
  h.upsert.mockResolvedValue({});
  fireEvent.click(screen.getByText('not saved · retry'));
  await vi.waitFor(() => expect(h.upsert).toHaveBeenCalledTimes(2));
});

it('holds a set that has not been confirmed and says so in the row', async () => {
  h.upsert.mockRejectedValue(new Error('offline'));
  localStorage.setItem(
    keptKey('ref-upper-a'),
    JSON.stringify([
      {
        flat: 3,
        at: 1,
        payload: {
          exercise: { position: 1, name: 'Floor Press', exerciseId: 9 },
          position: 0,
          state: 'logged',
          reps: 12,
          kg: null,
          romMm: 300,
          bands: [{ equipmentId: 1 }],
        },
      },
    ]),
  );

  const { container } = render();

  await vi.waitFor(() => expect(container.querySelector('[data-state="kept"]')).not.toBeNull());
  expect(screen.getByText(/kept here/)).toBeTruthy();
});

it('says nothing is logged yet, and still offers the first set', () => {
  h.session.mockReturnValue(
    upperA({
      exercises: [
        exerciseView({
          position: 0,
          sets: [
            setView({
              position: 0,
              state: 'pending',
              reps: null,
              rir: null,
              bands: [],
              bandSummary: null,
              romMm: null,
            }),
          ],
        }),
      ],
      next: { exercisePosition: 0, setPosition: 0 },
    }),
  );

  render();

  expect(screen.getByText('Nothing logged yet')).toBeTruthy();
  expect(screen.getByRole('link', { name: /set 1, NEXT/i }).getAttribute('href')).toBe(
    '/workouts/session/ref-upper-a/set/0',
  );
});

it('draws skeleton rows while loading and one retry row on failure', () => {
  h.loading = true;
  const { container } = render();
  expect(container.querySelectorAll('.tl-skeleton')).toHaveLength(3);
  cleanup();

  h.loading = false;
  h.error = true;
  h.session.mockReturnValue(null);
  render();
  expect(screen.getByText("Couldn't load this session · Retry")).toBeTruthy();
});

it('closes the session with the felt effort, and skips it without one', () => {
  render();

  fireEvent.click(screen.getByRole('button', { name: 'raise the felt effort' }));
  fireEvent.click(screen.getByRole('button', { name: 'raise the felt effort' }));
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }));

  expect(h.close).toHaveBeenCalledWith(
    expect.objectContaining({ ref: 'ref-upper-a', version: 3, feltRpe: 1 }),
    expect.anything(),
  );
});

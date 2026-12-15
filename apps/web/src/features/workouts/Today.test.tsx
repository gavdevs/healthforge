// @vitest-environment jsdom

import type {
  WorkoutDoorView,
  WorkoutTodayView,
  WorkoutWeekCellView,
} from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { renderWithRouter } from '../../lib/testRouter';
import { copy } from './copy';
import { Today } from './Today';

/**
 * Today is a chooser, so these tests pin the chooser: the doors in their fixed
 * order and at most three of them, the resume row that replaces them, the week
 * as marks, the if–then hint, the two footer rows — and the five states of §6,
 * including the ones that are an absence (no spinner, no "missed", no streak).
 *
 * Nothing here asserts a CSS value: the look is `tl-work.css` and the token
 * gate, and a test that pinned a class name would fail on a restyle rather than
 * on a regression.
 */

const h = vi.hoisted(() => ({
  view: {} as Record<string, unknown>,
  record: vi.fn(),
  open: vi.fn(),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    workoutSessions: {
      today: { useQuery: () => h.view },
    },
    workouts: {
      sessions: {
        open: { useMutation: () => ({ mutate: h.open }) },
      },
    },
    engagement: {
      record: {
        useMutation: () => ({ mutate: h.record }),
      },
    },
  },
}));

beforeEach(() => {
  h.view = query(todayView());
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

/** The shape `useQuery` returns, with only the fields Today reads. */
function query(data: WorkoutTodayView | undefined): Record<string, unknown> {
  return {
    data,
    isLoading: false,
    isError: false,
    // built from local parts on purpose: the stale line prints the browser's
    // own clock, so a UTC literal would read as 18:04 only in UTC
    dataUpdatedAt: new Date(2026, 11, 13, 18, 4).getTime(),
    refetch: vi.fn(),
  };
}

function door(
  kind: WorkoutDoorView['kind'],
  title: string,
  extras: Partial<WorkoutDoorView> = {},
): WorkoutDoorView {
  return {
    kind,
    title,
    weekIndex: kind === 'one-set' ? null : 0,
    sessionIndex: kind === 'one-set' ? null : 1,
    exercises: kind === 'one-set' ? 1 : 6,
    sets: kind === 'one-set' ? 1 : 18,
    durationMin: kind === 'one-set' ? 3 : 42,
    durationBasis: kind === 'one-set' ? 'measured' : 'estimated',
    ...extras,
  };
}

function week(): WorkoutWeekCellView[] {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const states: WorkoutWeekCellView['state'][] = [
    'recorded',
    'nothing',
    'recorded',
    'nothing',
    'nothing',
    'today',
    'nothing',
  ];
  return days.map((weekday, index) => ({
    date: `2026-12-${String(7 + index).padStart(2, '0')}`,
    weekday,
    state: states[index] as WorkoutWeekCellView['state'],
  }));
}

function todayView(extras: Partial<WorkoutTodayView> = {}): WorkoutTodayView {
  return {
    date: '2026-12-13',
    plan: { id: 2, name: 'Base 02', weekIndex: 0, weekLabel: 'week 1' },
    resume: null,
    doors: [
      door('one-set', 'One set'),
      door('planned', 'Upper A'),
      door('finisher', 'Upper A + finisher', { exercises: 7, sets: 20, durationMin: 52 }),
    ],
    week: week(),
    ifThen: { date: '2026-12-14', weekday: 'Sunday', title: 'Upper A' },
    lapse: { date: '2026-12-02', days: 9 },
    sessionCount: 12,
    equipment: { bands: 5, plates: 3, other: 0 },
    empty: false,
    ...extras,
  };
}

function doorLinks(): HTMLElement[] {
  return screen.queryAllByRole('link').filter((link) => link.classList.contains('tl-door'));
}

/** Every door, whichever control opens it: the one-set door is a link to the
 * transition logger, a planned door is a button that opens a session. */
function doors(): HTMLElement[] {
  return [...document.body.querySelectorAll<HTMLElement>('.tl-door')];
}

function renderToday(): HTMLElement {
  const { container } = renderWithRouter(<Today />, { path: '/workouts' });
  return container;
}

it('shows the three doors smallest first, and only the first is filled', () => {
  renderToday();

  const links = doors();
  expect(links.map((link) => link.textContent)).toEqual([
    expect.stringContaining('One set'),
    expect.stringContaining('Upper A'),
    expect.stringContaining('Upper A + finisher'),
  ]);
  expect(links[0]?.getAttribute('data-filled')).toBe('true');
  expect(links[1]?.getAttribute('data-filled')).toBeNull();
  expect(links[2]?.getAttribute('data-filled')).toBeNull();
  // the ordinal is the surface's own order, not the read's
  expect(links.map((link) => link.querySelector('.tl-door-order')?.textContent)).toEqual([
    '01',
    '02',
    '03',
  ]);
});

it('renders at most three doors even when the read returns more', () => {
  h.view = query(
    todayView({
      doors: [
        door('finisher', 'Upper A + finisher'),
        door('planned', 'Upper A'),
        door('one-set', 'One set'),
        door('planned', 'Lower A', { sessionIndex: 2 }),
        door('finisher', 'Lower A + finisher', { sessionIndex: 2 }),
      ],
    }),
  );

  renderToday();
  const links = doors();
  // sorted by rank, so a reordered read still opens with the smallest action
  expect(links[0]?.textContent).toContain('One set');
  // and capped at three: the surface owns the cap, not the read (§5.1)
  expect(links).toHaveLength(3);
  // the three kept are the smallest actions first, whatever order they arrived in
  expect(links.map((link) => link.querySelector('.tl-label')?.textContent)).toEqual([
    'One set',
    'Upper A',
    'Lower A',
  ]);
});

it('replaces the doors with the one resume row while a session is open', () => {
  h.view = query(
    todayView({
      doors: [],
      resume: {
        ref: '6f1c0b7e',
        title: 'Upper A',
        status: 'active',
        elapsedMin: 22,
        setsLogged: 2,
        setsTotal: 18,
        next: { exercisePosition: 1, setPosition: 2 },
      },
    }),
  );

  const container = renderToday();
  expect(doors()).toHaveLength(0);

  const row = container.querySelector('.tl-row');
  expect(row?.textContent).toContain('22 min in');
  // the *next* set is the one that is due, not the last one logged
  expect(row?.textContent).toContain('set 3 of 18');
});

it('says paused on the resume row, and the row opens that session', () => {
  h.view = query(
    todayView({
      doors: [],
      resume: {
        ref: '6f1c0b7e',
        title: 'Upper A',
        status: 'paused',
        elapsedMin: null,
        setsLogged: 1,
        setsTotal: 18,
        next: null,
      },
    }),
  );

  const container = renderToday();
  const row = container.querySelector('.tl-row');
  // a paused session is resumable, so the row is a control and not a statement
  expect(row?.getAttribute('href')).toBe('/workouts/session/6f1c0b7e');
  expect(row?.textContent).toContain(copy.todayPaused);
  // an elapsed clock that was never recorded is omitted, not printed as 0
  expect(row?.textContent).not.toContain('min in');
});

it('draws the week as seven marks and never as a verdict', () => {
  const container = renderToday();

  const cells = [...container.querySelectorAll('.tl-week-cell')];
  expect(cells).toHaveLength(7);
  expect(cells.map((cell) => cell.querySelector('.tl-week-mark')?.textContent)).toEqual([
    '●',
    '—',
    '●',
    '—',
    '—',
    '○',
    '—',
  ]);

  const text = (container.textContent ?? '').toLowerCase();
  for (const word of ['missed', 'streak', 'badge', '%']) {
    expect(text).not.toContain(word);
  }
});

it('states the lapse once, and not at all when nothing has lapsed', () => {
  const container = renderToday();
  expect(container.textContent).toContain('Last trained 9 days ago');
  expect(container.textContent).not.toContain(
    'Last trained 9 days ago · Wed 2 Dec · one set counts as a session ·',
  );

  cleanup();
  h.view = query(todayView({ lapse: null }));
  const without = renderToday();
  expect(without.textContent).not.toContain('Last trained');
});

it('reads the if–then row and points Change at the plan', () => {
  renderToday();

  expect(screen.getByText('If Sunday morning → Upper A')).toBeTruthy();
  const change = screen.getByRole('link', { name: /change/i });
  expect(change.getAttribute('href')).toBe('/plans');
});

it('carries the counts on the History and Equipment rows', () => {
  renderToday();

  const history = screen.getByRole('link', { name: /history/i });
  expect(history.getAttribute('href')).toBe('/workouts/history');
  expect(history.textContent).toContain('12 sessions');

  const equipment = screen.getByRole('link', { name: /equipment/i });
  expect(equipment.getAttribute('href')).toBe('/workouts/equipment');
  expect(equipment.textContent).toContain('5 bands · 3 plates');
});

it('loads as three skeleton rows and never a spinner', () => {
  h.view = { ...query(undefined), isLoading: true };

  const container = renderToday();
  expect(container.querySelectorAll('.tl-skeleton')).toHaveLength(3);
  expect(container.querySelector('[class*="animate-"]')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  // a loading page has no counts to be wrong about
  expect(screen.queryByRole('link', { name: /history/i })).toBeNull();
});

it('fails as one row that is its own retry', () => {
  const refetch = vi.fn();
  h.view = { ...query(undefined), isLoading: false, refetch };

  renderToday();
  const row = screen.getByRole('button', { name: /retry/i });
  expect(row.textContent).toBe("Couldn't load today · Retry");
  expect(row.getAttribute('data-state')).toBe('failed');

  fireEvent.click(row);
  expect(refetch).toHaveBeenCalledOnce();
});

it('offers one set when there is no plan yet', () => {
  h.view = query(todayView({ empty: true, plan: null, doors: [door('one-set', 'One set')] }));

  renderToday();
  expect(screen.getByText(copy.todayNoPlan)).toBeTruthy();
  const links = doors();
  expect(links).toHaveLength(1);
  expect(links[0]?.textContent).toContain('One set');
});

it('keeps every row readable offline and states the read time', () => {
  h.view = { ...query(todayView()), isError: true };

  const container = renderToday();
  expect(container.textContent).toContain('sets stay here');
  expect(container.textContent).toContain('18:04');
  // the shape is unchanged: doors, week and both footer rows are still there
  expect(doors()).toHaveLength(3);
  expect(container.querySelectorAll('.tl-week-cell')).toHaveLength(7);
  expect(screen.getByRole('link', { name: /history/i })).toBeTruthy();
});

it('records one door_chosen per press, and one per door', () => {
  renderToday();
  const [oneSet, planned] = doors();
  if (oneSet === undefined || planned === undefined) throw new Error('three doors expected');

  fireEvent.click(oneSet);
  fireEvent.click(oneSet);
  fireEvent.click(planned);

  const events = h.record.mock.calls.map(([event]) => event);
  expect(events).toHaveLength(2);
  expect(events).toEqual([
    expect.objectContaining({ kind: 'door_chosen', door: 'one_set', device: 'web' }),
    expect.objectContaining({ kind: 'door_chosen', door: 'planned', device: 'web' }),
  ]);
});

it('opens a planned door as a session and goes to it', () => {
  h.open.mockImplementation((input, options) => {
    options?.onSuccess?.({ ref: input.ref });
  });
  renderToday();

  const [, planned] = doors();
  if (planned === undefined) throw new Error('planned door expected');
  fireEvent.click(planned);

  expect(h.open).toHaveBeenCalledOnce();
  const [input] = h.open.mock.calls[0] as [Record<string, unknown>];
  // the slot comes from the door, the plan from the read, the ref from this client
  expect(input).toMatchObject({
    date: '2026-12-13',
    title: 'Upper A',
    plan: { planId: 2, weekIndex: 0, sessionIndex: 1 },
  });
  expect(String(input.ref)).toMatch(/^[a-z0-9]{32}$/);
});

it('leaves the one-set door on the transitional log address', () => {
  renderToday();

  // it has no slot and no prescription, so it cannot open a session without a
  // movement picker; W12 deletes this address once that picker exists
  const links = doorLinks();
  expect(links).toHaveLength(1);
  expect(links[0]?.getAttribute('href')).toBe('/workouts/log?door=one_set');
  // and it never mints a session of its own
  expect(h.open).not.toHaveBeenCalled();
});

it('names each week cell in words, not only in colour', () => {
  const container = renderToday();

  const cells = [...container.querySelectorAll('.tl-week-cell')];
  expect(cells[0]?.getAttribute('aria-label')).toBe('Mon 2026-12-07 · recorded');
  expect(cells[5]?.getAttribute('aria-label')).toBe('Sat 2026-12-12 · today');
  expect(cells[1]?.getAttribute('aria-label')).toBe('Tue 2026-12-08 · nothing');
});

it('labels the week strip as this week', () => {
  renderToday();
  const strip = screen.getByRole('list', { name: copy.todayWeekLabel });
  expect(within(strip).getAllByRole('listitem')).toHaveLength(7);
});

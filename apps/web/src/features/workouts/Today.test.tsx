// @vitest-environment jsdom

import type {
  WorkoutDoorView,
  WorkoutTodayFirstView,
  WorkoutTodayRecallView,
  WorkoutTodaySetView,
  WorkoutTodayView,
  WorkoutTodayWorkView,
  WorkoutWeekCellView,
} from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { renderWithRouter } from '../../lib/testRouter';
import { copy } from './copy';
import { Today } from './Today';

/**
 * Today is a chooser that has to carry its information on the first paint
 * (owner ruling, 2026-12-14): each door states the movement it opens with and
 * that movement's last performance, the strip names the planned session, the
 * day's band work and effort are visible rows, and every collapsed section's
 * summary line holds real values. These tests pin exactly that, plus the two
 * things the owner ordered deleted — the if–then row and the "Start here"
 * heading — and the five states of §6, including the ones that are an absence
 * (no spinner, no "missed", no streak).
 *
 * Nothing here asserts a CSS value: the look is `tl-work.css` and the token
 * gate, and a test that pinned a class name would fail on a restyle rather than
 * on a regression.
 */

const h = vi.hoisted(() => ({
  view: {} as Record<string, unknown>,
  library: {} as Record<string, unknown>,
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
    exercises: {
      list: { useQuery: () => h.library },
    },
  },
}));

beforeEach(() => {
  h.view = query(todayView());
  h.library = library([]);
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

/** A stored interval of 160–205 N: a 41 lbf mean over a 610 mm (24 in) stroke. */
const FORCE = {
  loN: 160,
  hiN: 205,
  workJ: 208,
  lambdaLo: null,
  lambdaHi: null,
  method: 'neo_hookean_v1',
  computedAt: null,
} as const;

function recall(extras: Partial<WorkoutTodayRecallView> = {}): WorkoutTodayRecallView {
  return {
    position: 0,
    exercisePosition: 0,
    exercise: 'Z Press',
    state: 'logged',
    reps: 10,
    rir: 2,
    rpe: 8,
    kg: null,
    romMm: 610,
    bands: ['White'],
    orientation: 'longways',
    attachmentSummary: 'bar',
    spacers: 2,
    doubled: false,
    force: FORCE,
    forceBasis: 'complete',
    date: '2026-12-09',
    sessionRef: 'ref-1',
    ...extras,
  };
}

function todaySet(extras: Partial<WorkoutTodaySetView> = {}): WorkoutTodaySetView {
  const { date: _date, sessionRef: _ref, ...set } = recall();
  return { ...set, ...extras };
}

function first(extras: Partial<WorkoutTodayFirstView> = {}): WorkoutTodayFirstView {
  return {
    name: 'Z Press',
    exerciseId: 4,
    sets: 3,
    repTarget: '8',
    loadScheme: null,
    last: recall(),
    sessions: 7,
    bestReps: 12,
    recent: [recall()],
    ...extras,
  };
}

function work(extras: Partial<WorkoutTodayWorkView> = {}): WorkoutTodayWorkView {
  return {
    ref: 'ref-1',
    date: '2026-12-09',
    title: 'Upper A',
    status: 'complete',
    setsLogged: 8,
    setsTotal: 10,
    setsSkipped: 2,
    setsWithBands: 3,
    workJ: 208,
    forceLoN: 160,
    forceHiN: 205,
    meanForceN: 182.5,
    loadIndex: 5.5,
    feltRpe: 7,
    notes: 'left shoulder tight, kept it light',
    sets: [
      todaySet(),
      todaySet({ position: 1, state: 'skipped', reps: null, rir: null, rpe: null }),
    ],
    ...extras,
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
    first: null,
    last: null,
    ...extras,
  };
}

function week(): WorkoutWeekCellView[] {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const states: WorkoutWeekCellView['state'][] = [
    'recorded',
    'nothing',
    'nothing',
    'nothing',
    'nothing',
    'today',
    'nothing',
  ];
  const planned: (string | null)[] = ['Upper A', null, 'Upper B', null, null, null, null];
  // Mon 7 Dec recorded, Sat 12 Dec the anchor: the strip's two facts are separate
  return days.map((weekday, index) => ({
    date: `2026-12-${String(7 + index).padStart(2, '0')}`,
    weekday,
    state: states[index] as WorkoutWeekCellView['state'],
    planned: planned[index] ?? null,
    recorded: index === 0 ? 'Upper A' : null,
  }));
}

function todayView(extras: Partial<WorkoutTodayView> = {}): WorkoutTodayView {
  return {
    date: '2026-12-13',
    plan: { id: 2, name: 'Base 02', weekIndex: 0, weekLabel: 'week 1' },
    resume: null,
    doors: [
      door('one-set', 'One set', {
        last: recall({ position: 2, exercise: 'Floor Press', bands: ['Yellow'], spacers: 0 }),
      }),
      door('planned', 'Upper A', { first: first() }),
      door('finisher', 'Upper A + finisher', { exercises: 7, sets: 20, durationMin: 52 }),
    ],
    week: week(),
    lapse: { date: '2026-12-02', days: 9 },
    work: work(),
    sessionCount: 12,
    lastSessionDate: '2026-12-09',
    equipment: { bands: 5, plates: 3, other: 0, used: 3 },
    empty: false,
    ...extras,
  };
}

/** The movement list the one-set door fetches once it is asked (W12's picker). */
function library(exercises: Array<{ id: number; name: string; families: string[] }>) {
  return { data: exercises, isLoading: false, isError: false, refetch: vi.fn() };
}

/** Every door, whichever control opens it: all three are buttons now — the
 * one-set door asks which movement before it opens a session. */
function doors(): HTMLElement[] {
  return [...document.body.querySelectorAll<HTMLElement>('.tl-door')];
}

function renderToday(): HTMLElement {
  const { container } = renderWithRouter(<Today />, { path: '/workouts' });
  return container;
}

/** The text of every collapsed section's summary line. */
function foldSummaries(container: ParentNode): string[] {
  return [...container.querySelectorAll('.tl-fold-head')].map((head) => head.textContent ?? '');
}

function fold(container: HTMLElement, name: string): HTMLDetailsElement {
  const head = [...container.querySelectorAll('.tl-fold-head')].find((summary) =>
    (summary.textContent ?? '').includes(name),
  );
  const details = head?.closest('details');
  if (details == null) throw new Error(`no collapsed section called ${name}`);
  return details;
}

/** The `.tl-sub` information lines under one door, found by its kind. */
function doorSubLines(kind: WorkoutDoorView['kind']): (string | null)[] {
  const block = [...document.body.querySelectorAll('.tl-door-block')].find(
    (candidate) => candidate.querySelector(`.tl-door[data-kind="${kind}"]`) !== null,
  );
  return [...(block?.querySelectorAll('.tl-sub') ?? [])].map((line) => line.textContent);
}

it('shows the three doors smallest first, and only the first is filled', () => {
  renderToday();

  const links = doors();
  expect(links.map((link) => link.textContent)).toEqual([
    expect.stringContaining('One set'),
    expect.stringContaining('Upper A'),
    expect.stringContaining('Upper A + finisher'),
  ]);
  // no door is an address any more: the old logger they linked to is gone (W12)
  expect(links.map((link) => link.tagName)).toEqual(['BUTTON', 'BUTTON', 'BUTTON']);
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

// ── information first: the zero-click values ───────────────────────────────

it('states the planned door as a movement, its rig and its last performance', () => {
  renderToday();

  expect(doorSubLines('planned')).toEqual([
    'Z Press · White single, longways, bar, 2 spacers',
    'last: 10 reps · White single · est. 41 lbf mean · 24 in stroke',
  ]);
});

it('states the smallest door as the last set actually logged', () => {
  const container = renderToday();
  const lines = doorSubLines('one-set');

  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('Floor Press');
  expect(lines[0]).toContain('last: 10 reps');
  expect(lines[0]).toContain('est. 41 lbf mean');
  expect(container.textContent).toContain('Floor Press');
});

it('says so rather than inventing a performance for a movement never done', () => {
  h.view = query(
    todayView({
      doors: [
        door('one-set', 'One set'),
        door('planned', 'Upper A', {
          first: first({ last: null, sessions: 0, bestReps: null, recent: [] }),
        }),
      ],
    }),
  );

  const container = renderToday();
  expect(container.textContent).toContain(copy.todayNeverDone);
  expect(foldSummaries(container)[2]).toContain('Z Press · 0 sessions');
});

it('draws the visible band-work and effort rows with their real numbers', () => {
  const container = renderToday();

  const bandWork = screen.getByText(copy.todayBandWorkRow).closest('.tl-row');
  expect(bandWork?.textContent).toContain('Wed 9 Dec');
  expect(bandWork?.textContent).toContain('3 sets');
  expect(bandWork?.textContent).toContain('est. 1,841 in·lbf');
  expect(bandWork?.textContent).toContain('mean 41 lbf');

  const effort = screen.getByText(copy.todayEffortRow).closest('.tl-row');
  // felt, the delta between felt and the modelled load, and the word calibration
  expect(effort?.textContent).toContain('felt 7/10');
  expect(effort?.textContent).toContain('Δ +1.5');
  expect(effort?.textContent).toContain('calibration');
  expect(effort?.textContent).toContain('est. 41 lbf mean');
  expect(container.textContent).not.toMatch(/\bscore\b/);
});

it('carries at least eight real values before any interaction', () => {
  const container = renderToday();
  const text = container.textContent ?? '';
  const numbers = text.match(/\d[\d,.]*/g) ?? [];

  // door durations and the exercise count, the spacers and reps of the last
  // performance, its mean force and stroke, band work, felt and Δ, the session
  // and band counts: every one of these is a stored column or a stored snapshot
  expect(numbers.length).toBeGreaterThanOrEqual(8);
  expect(text).toMatch(/\blbf\b/);
  expect(text).toMatch(/last: \d+ reps/);
});

it('names the planned session on each day of the strip, and a dash elsewhere', () => {
  const container = renderToday();

  const cells = [...container.querySelectorAll('.tl-week-cell')];
  expect(cells).toHaveLength(7);
  // a day with nothing planned carries no title: its mark is already the absence
  expect(cells.map((cell) => cell.querySelector('.tl-week-title')?.textContent ?? null)).toEqual([
    'Upper A',
    null,
    'Upper B',
    null,
    null,
    null,
    null,
  ]);
  expect(cells.map((cell) => cell.querySelector('.tl-week-mark')?.textContent)).toEqual([
    '●',
    '—',
    '—',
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

// ── the accordion rule, corrected ──────────────────────────────────────────

it('carries a value in every collapsed section summary', () => {
  const container = renderToday();
  const summaries = foldSummaries(container);

  expect(summaries).toHaveLength(4);
  for (const summary of summaries) expect(summary).toMatch(/\d/);
  expect(summaries[0]).toContain('8 sets · 3 with bands · 2 skipped');
  expect(summaries[1]).toContain('est. 36→46.1 lbf');
  expect(summaries[1]).toContain('1,841 in·lbf');
  expect(summaries[2]).toContain('Z Press · 7 sessions · best 12 reps');
  expect(summaries[3]).toContain('left shoulder tight, kept it light');
});

it('opens one section into its own content and nothing else', () => {
  const container = renderToday();
  const perSet = fold(container, copy.todayPerSetHeading);
  const force = fold(container, copy.todayForceHeading);

  // collapsed is the summary line: neither body is showing yet
  expect(perSet.open).toBe(false);
  expect(force.open).toBe(false);

  const summary = perSet.querySelector('summary');
  if (summary == null) throw new Error('no summary');
  fireEvent.click(summary);

  expect(perSet.open).toBe(true);
  const rows = [...perSet.querySelectorAll('.tl-row')].map((row) => row.textContent ?? '');
  expect(rows).toHaveLength(2);
  expect(rows[0]).toContain('Z Press');
  expect(rows[0]).toContain('2 RIR');
  expect(rows[1]).toContain(copy.sessionSkipped);
  // the force section is still collapsed: a section opens its own table only
  expect(force.open).toBe(false);
  expect(force.textContent).toContain('est. 36→46.1 lbf');
});

it('states an absence in the summary line instead of opening onto emptiness', () => {
  h.view = query(
    todayView({
      work: work({
        setsWithBands: 0,
        workJ: null,
        forceLoN: null,
        forceHiN: null,
        meanForceN: null,
        loadIndex: null,
        sets: [todaySet({ bands: [], orientation: null, attachmentSummary: null, spacers: null })],
      }),
    }),
  );

  const container = renderToday();
  const summaries = foldSummaries(container);
  // "no band sets" is a fact with no number in it, and that is the honest line
  expect(summaries[1]).toBe(`${copy.todayForceHeading}${copy.todayNoBands}`);
  expect(screen.getByText(copy.todayBandWorkRow).closest('.tl-row')?.textContent).toContain(
    copy.todayNoBands,
  );
});

it('quotes a note, and says when there is none', () => {
  const container = renderToday();
  expect(foldSummaries(container)[3]).toContain('"left shoulder tight, kept it light"');

  cleanup();
  h.view = query(todayView({ work: work({ notes: null }) }));
  const without = renderToday();
  expect(foldSummaries(without)[3]).toBe(`${copy.todayNoteHeading}${copy.todayNoNote}`);
});

// ── what the owner ordered deleted ────────────────────────────────────────

it('draws no if–then row and no Change control', () => {
  const container = renderToday();

  // no condition, no arrow sentence, no gate on the page
  expect(container.textContent).not.toMatch(/If \w+ morning/);
  expect(container.textContent).not.toMatch(/If .+→/);
  expect(screen.queryByRole('link', { name: /change/i })).toBeNull();
  expect(container.querySelector('a[href="/plans"]')).toBeNull();
});

it('draws no "Start here" heading', () => {
  const container = renderToday();
  expect(container.textContent).not.toContain('Start here');
  expect(screen.queryByRole('heading', { name: /start here/i })).toBeNull();
  expect(container.textContent).toContain(copy.todayNextHeading);
});

// ── the rows the owner kept ───────────────────────────────────────────────

it('carries a count and one more fact on the History and Equipment rows', () => {
  renderToday();

  const history = screen.getByRole('link', { name: /history/i });
  expect(history.getAttribute('href')).toBe('/workouts/history');
  expect(history.textContent).toContain('12 sessions');
  expect(history.textContent).toContain('last Wed 9 Dec');

  const equipment = screen.getByRole('link', { name: /equipment/i });
  expect(equipment.getAttribute('href')).toBe('/workouts/equipment');
  expect(equipment.textContent).toContain('5 bands · 3 plates · 3 used');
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
  expect(row?.tagName).toBe('A');
  expect(row?.getAttribute('href')).toBe('/workouts/session/6f1c0b7e');
  expect(row?.textContent).toContain('22 min in');
  // the *next* set is the one that is due, not the last one logged
  expect(row?.textContent).toContain('set 3 of 18');
});

it('states paused on the resume row, and the row opens that session', () => {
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
  // a paused session is still the session to open; the word is the state
  expect(row?.tagName).toBe('A');
  expect(row?.getAttribute('href')).toBe('/workouts/session/6f1c0b7e');
  expect(row?.textContent).toContain(copy.todayPaused);
  // an elapsed clock that was never recorded is omitted, not printed as 0
  expect(row?.textContent).not.toContain('min in');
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

it('offers one set when there is no plan yet, and no section to open', () => {
  h.view = query(
    todayView({
      empty: true,
      plan: null,
      doors: [door('one-set', 'One set')],
      work: null,
      sessionCount: 0,
      lastSessionDate: null,
    }),
  );

  renderToday();
  expect(screen.getByText(copy.todayNoPlan)).toBeTruthy();
  const links = doors();
  expect(links).toHaveLength(1);
  expect(links[0]?.textContent).toContain('One set');
  // nothing logged yet: no fold may open onto emptiness
  expect(foldSummaries(document.body)).toHaveLength(0);
});

it('keeps every row readable offline and states the read time', () => {
  h.view = { ...query(todayView()), isError: true };

  const container = renderToday();
  expect(container.textContent).toContain('sets stay here');
  expect(container.textContent).toContain('18:04');
  // the shape is unchanged: doors, week, values and both footer rows are there
  expect(doors()).toHaveLength(3);
  expect(container.querySelectorAll('.tl-week-cell')).toHaveLength(7);
  expect(screen.getByRole('link', { name: /history/i })).toBeTruthy();
  expect(foldSummaries(container)).toHaveLength(4);
});

it('records one door_chosen per press, and one per door', () => {
  renderToday();
  const cancel = (): void => {
    fireEvent.click(screen.getByRole('button', { name: copy.todayPickCancel }));
  };

  const [oneSet, planned] = doors();
  if (oneSet === undefined || planned === undefined) throw new Error('three doors expected');
  // the one-set door records the choice, then asks which movement
  fireEvent.click(oneSet);
  cancel();
  // pressed again on the same day: still the one event the ledger already holds
  fireEvent.click(doors()[0] as HTMLElement);
  cancel();
  fireEvent.click(doors()[1] as HTMLElement);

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

it('asks the one-set door which movement, then opens a free session for it', () => {
  h.library = library([
    { id: 7, name: 'Z Press', families: ['shoulders', 'triceps'] },
    { id: 9, name: 'Band Row', families: ['back'] },
  ]);
  const { container } = renderWithRouter(<Today />, { path: '/workouts' });
  const [oneSet] = doors();
  if (oneSet === undefined) throw new Error('one-set door expected');
  // the door is a button, not an address: the old logger it linked to is gone
  expect(oneSet.tagName).toBe('BUTTON');
  expect(h.open).not.toHaveBeenCalled();

  fireEvent.click(oneSet);
  // the picker reads the library, in the door's place
  const rows = [...container.querySelectorAll('.tl-door')];
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringContaining('Z Press'),
    expect.stringContaining('Band Row'),
  ]);
  expect(container.textContent).toContain(copy.todayPickHeading);

  h.open.mockImplementation((input, options) => {
    options?.onSuccess?.({ ref: input.ref });
  });
  fireEvent.click(rows[1] as HTMLElement);

  expect(h.open).toHaveBeenCalledOnce();
  const [input] = h.open.mock.calls[0] as [Record<string, unknown>];
  // a free session: no plan slot, one exercise, one set, the title §8.2 names
  expect(input).toMatchObject({
    date: '2026-12-13',
    title: 'One set',
    exercises: [{ position: 0, name: 'Band Row', exerciseId: 9, targetSets: 1 }],
  });
  expect(input.plan).toBeUndefined();
  expect(String(input.ref)).toMatch(/^[a-z0-9]{32}$/);
});

it('names each week cell in words, not only in colour', () => {
  const container = renderToday();

  const cells = [...container.querySelectorAll('.tl-week-cell')];
  expect(cells[0]?.getAttribute('aria-label')).toBe('Mon 2026-12-07 · recorded · Upper A');
  expect(cells[2]?.getAttribute('aria-label')).toBe('Wed 2026-12-09 · nothing · Upper B');
  expect(cells[5]?.getAttribute('aria-label')).toBe('Sat 2026-12-12 · today');
});

it('labels the week strip as this week', () => {
  renderToday();
  const strip = screen.getByRole('list', { name: copy.todayWeekLabel });
  expect(within(strip).getAllByRole('listitem')).toHaveLength(7);
});

// @vitest-environment jsdom

import type {
  ActiveWorkoutView,
  BandLadderView,
  LadderStepView,
  LoggedExercise,
  UnitsDisplay,
  WorkoutSessionView,
} from '@healthforge/shared/schemas';
import { ownerLadder } from '@healthforge/shared/utils';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../lib/testRouter';
import { Route } from './workouts_.log';

const h = vi.hoisted(() => ({
  active: vi.fn<() => ActiveWorkoutView>(),
  display: vi.fn<() => UnitsDisplay | undefined>(),
  ladder: vi.fn<() => BandLadderView | undefined>(),
  save: vi.fn(),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({}),
    settings: { getUnitsDisplay: { useQuery: () => ({ data: h.display() }) } },
    workouts: {
      active: { useQuery: () => ({ data: h.active() }) },
      logs: { useQuery: () => ({ data: h.active().sessions.map((session) => session.log) }) },
      lastExercise: { useQuery: () => ({ data: null }) },
      exerciseHistory: { useQuery: () => ({ data: undefined }) },
      log: { useMutation: () => ({ mutate: h.save }) },
    },
    equipment: {
      list: { useQuery: () => ({ data: [] }) },
      ladder: { useQuery: () => ({ data: h.ladder(), isLoading: false }) },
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
): void {
  const session: WorkoutSessionView = {
    title: 'Pull day',
    date: '2026-08-11',
    weekIndex: 0,
    sessionIndex: 0,
    due: true,
    isToday: false,
    done: true,
    exercises,
    log: {
      id: 6,
      date: '2026-08-12',
      planId: 1,
      weekIndex: 0,
      sessionIndex: 0,
      sessionTitle: 'Actual pull day',
      exercises: actuals,
      durationMin: 42,
      notes: 'Afternoon',
      createdAt: 0,
    },
  };
  h.active.mockReturnValue({
    today: '2026-08-13',
    completion: { weekIndex: 0, planned: 1, done: 1, pct: 100 },
    sessions: [session],
    plan: {
      id: 1,
      name: 'Strength',
      status: 'active',
      startDate: '2026-08-11',
      weeks: [{ sessions: [{ title: session.title, dayOffset: 0, exercises }] }],
      rationale: 'Build strength',
      pushedBy: 'manual',
      createdAt: 0,
      completedAt: null,
    },
  });
  renderWithRouter(<WorkoutsPage />);
}

function setInputs(name: string): HTMLInputElement[] {
  return screen.getAllByRole('spinbutton', { name }) as HTMLInputElement[];
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.removeItem('healthforge:rom:row');
});

/** The guided log's own session button — Today's doors carry the same title. */
function sessionCardButton(): HTMLElement {
  const region = document.getElementById('session');
  if (region === null) throw new Error('Missing #session region');
  return within(region).getByRole('button', { name: /pull day/i });
}

it('keeps indexed holes, mixed loads, and saved zero reps when replacing a log', () => {
  const equipment = { romMm: 250, stack: [{ equipmentId: 1, doubled: false }] };
  renderWorkout(
    [
      { name: 'Pulldown', sets: 1, repTarget: '12', rpeTarget: 8 },
      { name: 'Row', sets: 4, repTarget: '12', rpeTarget: 8 },
    ],
    [
      {
        name: 'Row',
        exerciseIndex: 1,
        sets: [
          { setIndex: 1, reps: 19, kg: 0, rpe: 7, equipment, volumeJ: 81 },
          { setIndex: 2, reps: 16, kg: 0 },
          { setIndex: 3, reps: 0, kg: 0 },
        ],
      },
    ],
  );
  fireEvent.click(sessionCardButton());

  expect(screen.getByRole('heading', { name: 'Effort — felt, estimate, device' })).toBeTruthy();

  const reps = setInputs('reps');
  expect(reps.map((input) => input.value)).toEqual(['', '', '19', '16', '0']);
  expect(setInputs('rpe').map((input) => input.value)).toEqual(['', '', '7', '', '']);
  // the History region's receipt keeps the saved sets, holes and all
  const history = screen.getByText('Actual pull day').closest('details');
  expect(history?.textContent).toContain('Row');
  expect(history?.textContent).toContain('19 · 16 · 0');
  expect(history?.textContent).toContain('81 J');

  const corrected = reps[3];
  if (corrected === undefined) throw new Error('Missing set 3 reps input');
  fireEvent.change(corrected, { target: { value: '17' } });
  fireEvent.click(screen.getByRole('button', { name: 'replace this log' }));

  expect(h.save).toHaveBeenCalledExactlyOnceWith({
    date: '2026-08-12',
    planId: 1,
    weekIndex: 0,
    sessionIndex: 0,
    sessionTitle: 'Actual pull day',
    durationMin: 42,
    notes: 'Afternoon',
    exercises: [
      {
        exerciseIndex: 1,
        exerciseId: null,
        name: 'Row',
        sets: [
          { setIndex: 1, reps: 19, kg: 0, rpe: 7, equipment },
          { setIndex: 2, reps: 17, kg: 0, rpe: null },
          { setIndex: 3, reps: 0, kg: 0, rpe: null },
        ],
      },
    ],
  });
});

it('reserves indexed slots before matching legacy exercise duplicates in order', () => {
  renderWorkout(
    [
      { name: 'Pulldown', sets: 1, repTarget: '12' },
      { name: 'Row', exerciseId: 4, sets: 3, repTarget: '12' },
      { name: 'Row', exerciseId: 4, sets: 1, repTarget: '12' },
      { name: 'Row', sets: 1, repTarget: '12' },
    ],
    [
      {
        name: 'rows',
        exerciseId: 4,
        sets: [
          { reps: 8, kg: 25 },
          { setIndex: 2, reps: 6, kg: 25 },
        ],
      },
      { name: 'row', sets: [{ reps: 9, kg: 30 }] },
      { name: 'Row', exerciseIndex: 2, sets: [{ setIndex: 0, reps: 5, kg: 35 }] },
    ],
  );
  fireEvent.click(sessionCardButton());

  expect(setInputs('reps').map((input) => input.value)).toEqual(['', '8', '', '6', '5', '9']);
});

it.each(['us', 'metric'] as const)('renders and saves set loads in %s', (display) => {
  const imperial = display === 'us';
  const unit = imperial ? 'lb' : 'kg';
  const load = imperial ? '8×55.1 lb' : '8×25 kg';
  const force = imperial ? 'mean 22 lbf' : 'mean 10 kgf';
  h.display.mockReturnValue(display);
  renderWorkout(
    [
      {
        name: 'Row',
        sets: 4,
        repTarget: '12',
        rpeTarget: 7,
        loadScheme: '20–25 kg per hand',
        notes: 'Band 5 kgf (estimate); warm up with 45 lb for 12 reps.',
      },
    ],
    [
      {
        name: 'Row',
        sets: [
          { setIndex: 0, reps: 8, kg: 25 },
          {
            setIndex: 2,
            reps: 16,
            kg: 0,
            equipment: { romMm: 250, stack: [{ equipmentId: 1, doubled: false }] },
            volumeJ: 81,
            meanForceN: 98.0665,
          },
          { setIndex: 3, reps: 19, kg: 0 },
        ],
      },
    ],
  );

  const summary = `Row set 1: ${load} / set 3: 16 reps (81 J, ${force} — estimate, from band specs) / set 4: 19 reps`;
  // the completed session card keeps its compact summary
  expect(screen.getByText(`${summary} · 42 min`)).toBeTruthy();
  // the History receipt reads the same sets back with its own columns
  const receipt = screen.getByText('Actual pull day').closest('details');
  expect(receipt?.textContent).toContain('8 · 16 · 19');
  // History reads imperial whatever the display setting: lb/lbf/in are the only
  // primary units on the Helios surfaces (plan §2), while the session card keeps
  // whatever unit the owner selected.
  expect(receipt?.textContent).toContain('22 lbf');

  fireEvent.click(sessionCardButton());
  const target = imperial ? '44.09–55.12 lb' : '20–25 kg';
  expect(screen.getByText(`4 × 12 · ${target} per hand · RPE 7`)).toBeTruthy();
  expect(
    screen.getByText(
      imperial
        ? 'Band 11.02 lbf (estimate); warm up with 45 lb for 12 reps.'
        : 'Band 5 kgf (estimate); warm up with 20.41 kg for 12 reps.',
    ),
  ).toBeTruthy();
  // the approved Today surface draws neither the per-family tonnage chart nor the
  // per-exercise rep-max history (helios-web/today.html + pages.md); they move to
  // Progress as their own card, so /workouts must not quietly grow them back
  expect(screen.queryByText('Volume by family')).toBeNull();
  expect(screen.queryByText('Rep-max history')).toBeNull();
  expect(screen.queryByRole('spinbutton', { name: imperial ? 'kg' : 'lb' })).toBeNull();
  // per-set load kinds: set 3 is the saved band row, and the unlogged set 2
  // is its own empty weight row — the weight inputs are sets 1, 2 and 4
  const [savedLoad, emptyLoad, phoneLoad] = setInputs(unit);
  expect(savedLoad?.value).toBe(imperial ? '55.12' : '25');
  expect(emptyLoad?.value).toBe('');
  expect(phoneLoad?.value).toBe('0');
  if (phoneLoad === undefined) throw new Error('Missing load input for phone-logged set');
  fireEvent.change(phoneLoad, { target: { value: imperial ? '45' : '20.5' } });
  fireEvent.click(screen.getByRole('button', { name: 'replace this log' }));

  const sets = h.save.mock.calls[0]?.[0].exercises[0].sets as LoggedExercise['sets'];
  expect(sets.map((set) => [set.setIndex, set.reps])).toEqual([
    [0, 8],
    [2, 16],
    [3, 19],
  ]);
  expect(sets[0]?.kg).toBe(25);
  expect(sets[1]?.equipment).toEqual({ romMm: 250, stack: [{ equipmentId: 1, doubled: false }] });
  expect(sets[2]?.kg).toBeCloseTo(imperial ? 20.41165665 : 20.5, 8);
});

it('lists the owner ladder with the current rung, the next step and no unowned rung', () => {
  const steps: LadderStepView[] = ownerLadder([
    'orange',
    'yellow',
    'white',
    'light-green',
    'heavy-green',
  ]).map(({ rung }) => ({
    id: rung.id,
    label: rung.label,
    bands: [...rung.bands],
    lbfSingled: [rung.lbfSingled[0], rung.lbfSingled[1]],
    lbfDoubled: [rung.lbfDoubled[0], rung.lbfDoubled[1]],
    current: rung.label === 'White + Yellow',
  }));
  const currentIndex = steps.findIndex((step) => step.current);
  const current = steps[currentIndex];
  if (current === undefined) throw new Error('missing current rung');
  h.ladder.mockReturnValue({
    steps,
    current,
    next: steps[currentIndex + 1] ?? null,
    previous: steps[currentIndex - 1] ?? null,
    subSteps: {
      spacerShortensLoopIn: 0.5,
      spacersPerSet: 4,
      ropeLengthsIn: [5, 6, 12.5, 29],
      spacerEffect: 'a spacer = more force',
      ropeEffect: 'longer rope = less force',
    },
    excludedRungs: 96,
    unmatchedBands: [],
  });

  renderWorkout([{ name: 'Band row', sets: 1, repTarget: '10' }], []);

  const list = screen.getByRole('list', { name: 'band ladder' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(31);
  expect(screen.getByText(/next step:/).textContent).toContain('White + Yellow + Orange');
  expect(screen.getByText(/current:/).textContent).toContain('White + Yellow');
  expect(list.textContent).toContain('5–10 lbf single · 10–20 doubled');
  expect(list.textContent).not.toContain('Black');
  expect(list.textContent).not.toContain('Blue Kong');

  // the setup line states lengths and direction only, never a force
  const setup = screen.getByText(/spacers per set/);
  expect(setup.textContent).toContain('4 spacers per set');
  expect(setup.textContent).toContain('1/2 in shorter loop');
  expect(setup.textContent).toContain('12 1/2 / 29 in');
  expect(setup.textContent).not.toMatch(/lbf|kgf|newton/i);
});

it('shows a plan row’s rung label beside its prescription', () => {
  const steps: LadderStepView[] = ownerLadder([
    'orange',
    'yellow',
    'white',
    'light-green',
    'heavy-green',
  ]).map(({ rung }) => ({
    id: rung.id,
    label: rung.label,
    bands: [...rung.bands],
    lbfSingled: [rung.lbfSingled[0], rung.lbfSingled[1]],
    lbfDoubled: [rung.lbfDoubled[0], rung.lbfDoubled[1]],
    current: false,
  }));
  const whiteYellow = steps.find((step) => step.label === 'White + Yellow');
  if (whiteYellow === undefined) throw new Error('missing rung');
  h.ladder.mockReturnValue({
    steps,
    current: null,
    next: null,
    previous: null,
    subSteps: {
      spacerShortensLoopIn: 0.5,
      spacersPerSet: 4,
      ropeLengthsIn: [5, 6, 12.5, 29],
      spacerEffect: 'a spacer = more force',
      ropeEffect: 'longer rope = less force',
    },
    excludedRungs: 96,
    unmatchedBands: [],
  });

  renderWorkout([{ name: 'Band row', sets: 1, repTarget: '10', ladderStepId: whiteYellow.id }], []);
  // the page shows the session twice (the Today window and the week's card), so
  // open the week's card explicitly rather than hoping for one match
  const region = screen.getByRole('region', { name: /this week/i });
  fireEvent.click(within(region).getByRole('button', { name: /pull day/i }));

  expect(screen.getByText('1 × 10 · White + Yellow')).toBeTruthy();
});

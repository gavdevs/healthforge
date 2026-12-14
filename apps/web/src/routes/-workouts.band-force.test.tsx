// @vitest-environment jsdom

// The band force v2 logger half: a band set row shows the model's mean force
// and the set's work in in·lbf beside P18's joule estimate without merging the
// two, and the picker offers a band that has only the derived model (P18 alone
// hid the entire seeded inventory behind `bandSpec != null`).
//
// The equipment card's own model line lives with that surface:
// `-workouts.equipment.test.tsx`.

import type {
  ActiveWorkoutView,
  EquipmentForceView,
  EquipmentView,
  LoggedExercise,
  UnitsDisplay,
  WorkoutSessionView,
} from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../lib/testRouter';
import { Route } from './workouts_.log';

// The seeded White 38 in band, exactly as the migration backfills it:
// C = 40 / f(3.0) = 13.8462, λ_hi 3.0, λ_lo = the ratio-derived 1.7653.
const WHITE: EquipmentView = {
  id: 9,
  label: 'White 38 in band',
  kind: 'band',
  bandSpec: null,
  lengthIn: 38,
  widthIn: 0.5,
  thicknessIn: 0.25,
  ratedLbfMin: 20,
  ratedLbfMax: 40,
  stiffnessLbf: 13.846153846153847,
  lambdaHi: 3,
  lambdaLo: 1.7653289317514997,
  lambdaLoBasis: 'ratio_half_force',
  forceModel: 'neo_hookean_v1',
  workingLoadLbf: null,
  routing: null,
  handling: null,
  notes:
    '25 latex layers; model estimate from the published 20–40 lbf rating (no manufacturer force curve exists); stretch caps at 3× = 114 in',
  createdAt: 0,
  updatedAt: 0,
};

/** A hand-typed band: no published rating, so no model and no range. */
const HAND_TYPED: EquipmentView = {
  ...WHITE,
  id: 11,
  label: 'Mystery band',
  lengthIn: null,
  widthIn: null,
  thicknessIn: null,
  ratedLbfMin: null,
  ratedLbfMax: null,
  stiffnessLbf: null,
  lambdaHi: null,
  lambdaLo: null,
  lambdaLoBasis: null,
  forceModel: null,
  notes: null,
};

const h = vi.hoisted(() => ({
  active: vi.fn<() => ActiveWorkoutView>(),
  display: vi.fn<() => UnitsDisplay | undefined>(),
  save: vi.fn(),
  equipment: [] as EquipmentView[],
  forces: [] as EquipmentForceView[],
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({}),
    settings: { getUnitsDisplay: { useQuery: () => ({ data: h.display() }) } },
    workouts: {
      active: { useQuery: () => ({ data: h.active() }) },
      stats: { useQuery: () => ({}) },
      logs: { useQuery: () => ({ data: [] }) },
      lastExercise: { useQuery: () => ({ data: null }) },
      exerciseHistory: { useQuery: () => ({ data: undefined }) },
      log: { useMutation: () => ({ mutate: h.save }) },
    },
    equipment: {
      list: { useQuery: () => ({ data: h.equipment }) },
      ladder: { useQuery: () => ({ data: undefined, isLoading: false }) },
      forceList: { useQuery: () => ({ data: h.forces }) },
      usage: { useQuery: () => ({ data: [] }) },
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
      notes: null,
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

/** The seeded White, model-only: no P18 spec, so joule volume stays unavailable. */
const DOUBLED_WHITE_SET = {
  setIndex: 0,
  reps: 10,
  kg: 0,
  equipment: { romMm: 508, stack: [{ equipmentId: 9, doubled: true }] },
  volumeJ: null,
  meanForceN: null,
};

/** The logged set, with its stack resolved to the seeded White it names. */
const LOGGED_WHITE: LoggedExercise = { name: 'Row', sets: [DOUBLED_WHITE_SET] };

beforeEach(() => {
  h.equipment = [WHITE, HAND_TYPED];
  h.forces = [
    {
      equipmentId: 9,
      label: 'White 38 in band',
      forceRangeLbf: { minLbf: 20, maxLbf: 40 },
      stiffnessLbf: 13.846153846153847,
      lambdaHi: 3,
      lambdaLo: 1.7653289317514997,
      lambdaLoBasis: 'ratio_half_force',
      forceModel: 'neo_hookean_v1',
      notes: WHITE.notes,
    },
    {
      equipmentId: 11,
      label: 'Mystery band',
      forceRangeLbf: null,
      stiffnessLbf: null,
      lambdaHi: null,
      lambdaLo: null,
      lambdaLoBasis: null,
      forceModel: null,
      notes: null,
    },
  ];
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});

it('shows the model mean force and the set work in in·lbf beside the P18 estimate', () => {
  renderWorkout([{ name: 'Row', sets: 1, repTarget: '10' }], [LOGGED_WHITE]);
  fireEvent.click(screen.getByRole('button', { name: /pull day/i }));

  // doubled White, 20 in stroke, 10 reps: mean 72.06 lbf, 14,411.58 in·lbf —
  // the worked example in docs/band-equipment.md § "The doubled-White worked example"
  const estimate = screen.getByText(
    'est. mean 72.1 lbf · 14,412 in·lbf this set — v2 derived curve, not the P18 spec',
  );
  expect(estimate).toBeTruthy();
  // the honesty sentence rides on the same line, not on a separate screen
  expect(estimate.getAttribute('title')).toContain('P18 owner-entered spec');
  expect(estimate.getAttribute('title')).toContain('no manufacturer force curve exists');
  // and P18's own readout is still there, still refusing to guess: the seeded
  // band carries no measured spec, so its joule figure has no basis
  expect(screen.getByText('force spec missing')).toBeTruthy();
});

it.each(['us', 'metric'] as const)('keeps every band-force number imperial in %s mode', (mode) => {
  h.display.mockReturnValue(mode);
  renderWorkout([{ name: 'Row', sets: 1, repTarget: '10' }], [LOGGED_WHITE]);
  fireEvent.click(screen.getByRole('button', { name: /pull day/i }));

  const estimate = screen.getByText(/est\. mean .* in·lbf this set/);
  expect(estimate.textContent).toContain('72.1 lbf');
  expect(estimate.textContent).toContain('14,412 in·lbf');
  expect(estimate.textContent).not.toMatch(/\bkg\b/);
  expect(estimate.textContent).not.toMatch(/\bmm\b/);
  expect(estimate.textContent).not.toMatch(/\bJ\b/);
});

it('lets a model-only band be picked in the logger, which P18 alone could not', () => {
  renderWorkout([{ name: 'Row', sets: 1, repTarget: '10' }], []);
  fireEvent.click(screen.getByRole('button', { name: /pull day/i }));
  fireEvent.click(screen.getByRole('button', { name: 'set 1 setup' }));
  // a fresh row starts as a weight row; bands is where the picker lives
  fireEvent.change(screen.getByRole('combobox', { name: 'set 1 load kind' }), {
    target: { value: 'bands' },
  });

  // the seeded White has no P18 spec but does have the v2 curve, so it is
  // selectable and its picker line carries the modelled range
  const white = screen.getByRole('checkbox', { name: /White 38 in band/ });
  expect(white.closest('label')?.textContent).toContain('est. 20–40 lbf');
  fireEvent.click(white);
  // the hand-typed band has neither basis, so it is not offered
  expect(screen.queryByRole('checkbox', { name: /Mystery band/ })).toBeNull();
});

it('offers no estimate until a stroke length exists', () => {
  renderWorkout(
    [{ name: 'Row', sets: 1, repTarget: '12' }],
    [
      {
        name: 'Row',
        sets: [
          {
            setIndex: 0,
            reps: 12,
            kg: 0,
            equipment: { romMm: null, stack: [{ equipmentId: 9, doubled: false }] },
          },
        ],
      },
    ],
  );
  fireEvent.click(screen.getByRole('button', { name: /pull day/i }));

  expect(screen.queryByText(/in·lbf this set/)).toBeNull();
});

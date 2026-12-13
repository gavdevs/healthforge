// @vitest-environment jsdom

import type {
  EquipmentForceView,
  EquipmentUsageView,
  EquipmentView,
  WorkoutLogView,
} from '@healthforge/shared/schemas';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { EquipmentPanel } from '../components/workouts/EquipmentPanel';

const h = vi.hoisted(() => ({
  equipment: vi.fn<() => EquipmentView[]>(),
  logs: vi.fn<() => WorkoutLogView[]>(),
  forces: vi.fn<() => EquipmentForceView[]>(),
  usage: vi.fn<() => EquipmentUsageView[]>(),
  create: vi.fn(),
  update: vi.fn(),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      equipment: { list: { invalidate: () => Promise.resolve() } },
    }),
    equipment: {
      list: { useQuery: () => ({ data: h.equipment() }) },
      ladder: { useQuery: () => ({ data: undefined, isLoading: false }) },
      forceList: { useQuery: () => ({ data: h.forces() }) },
      usage: { useQuery: () => ({ data: h.usage() }) },
      create: { useMutation: () => ({ mutate: h.create }) },
      update: { useMutation: () => ({ mutate: h.update }) },
    },
    workouts: { logs: { useQuery: () => ({ data: h.logs() }) } },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function band(overrides: Partial<EquipmentView> = {}): EquipmentView {
  return {
    id: 1,
    label: 'White 38 in band',
    kind: 'band',
    bandSpec: null,
    stiffnessLbf: null,
    lambdaHi: null,
    lambdaLo: null,
    lambdaLoBasis: null,
    forceModel: null,
    lengthIn: 38,
    widthIn: 0.5,
    thicknessIn: 0.25,
    ratedLbfMin: 20,
    ratedLbfMax: 40,
    workingLoadLbf: null,
    routing: null,
    handling: null,
    notes: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function platform(): EquipmentView {
  return {
    id: 9,
    label: 'CyberPlate',
    kind: 'platform',
    bandSpec: null,
    stiffnessLbf: null,
    lambdaHi: null,
    lambdaLo: null,
    lambdaLoBasis: null,
    forceModel: null,
    lengthIn: null,
    widthIn: null,
    thicknessIn: null,
    ratedLbfMin: null,
    ratedLbfMax: null,
    workingLoadLbf: 1_000,
    routing: '12 rollers',
    handling: 'UHMWPE bearing surfaces',
    notes: null,
    createdAt: 0,
    updatedAt: 0,
  };
}

function log(): WorkoutLogView {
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
        sets: [
          {
            reps: 12,
            kg: 0,
            equipment: {
              romMm: 304.8,
              stack: [{ equipmentId: 1, doubled: false, spacers: 2 }],
            },
          },
        ],
      },
    ],
    durationMin: 48,
    notes: null,
    createdAt: 0,
  };
}

it('lists one row per band with the printed lbf rating and imperial lengths', () => {
  h.equipment.mockReturnValue([band()]);
  h.logs.mockReturnValue([log()]);
  h.usage.mockReturnValue([{ equipmentId: 1, sets: 1 }]);

  const { container } = render(<EquipmentPanel />);

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Equipment');
  const row = container.querySelector('.dtable--bands .dtable__row');
  expect(row?.textContent).toContain('White 38 in band');
  expect(row?.textContent).toContain('20–40 lbf'); // the vendor's printed rating
  expect(row?.textContent).toContain('1 sets'); // used-by count
  // no primary field reads in kg or mm while imperial is on
  const text = container.textContent ?? '';
  expect(text).not.toMatch(/\d\s?kg\b/);
  expect(text).not.toMatch(/\d+\s?mm\b(?! stored)/);
});

it('marks a band with no force spec entered rather than inventing numbers', () => {
  h.equipment.mockReturnValue([band({ ratedLbfMin: null, ratedLbfMax: null })]);
  h.logs.mockReturnValue([]);

  const { container } = render(<EquipmentPanel />);

  const row = container.querySelector('.dtable--bands .dtable__row');
  expect(row?.textContent).toContain('not rated');
  expect(row?.textContent).toContain('— not entered');
});

it('does not repeat the printed rating when the entered spec is the same range', () => {
  h.equipment.mockReturnValue([
    band({
      bandSpec: {
        minForceN: 88.96,
        maxForceN: 177.93,
        restLengthMm: 965.2,
        maxElongationMm: 2_895.6,
      },
    }),
  ]);
  h.logs.mockReturnValue([]);

  const { container } = render(<EquipmentPanel />);

  const row = container.querySelector('.dtable--bands .dtable__row');
  expect(row?.textContent).toContain('20–40 lbf');
  expect(row?.textContent).not.toContain('entered:');
});

it('flags an entered spec that differs from the printed rating', () => {
  h.equipment.mockReturnValue([
    band({
      bandSpec: {
        minForceN: 133.4,
        maxForceN: 266.9,
        restLengthMm: 965.2,
        maxElongationMm: 2_895.6,
      },
    }),
  ]);
  h.logs.mockReturnValue([]);

  const { container } = render(<EquipmentPanel />);

  const row = container.querySelector('.dtable--bands .dtable__row');
  expect(row?.textContent).toContain('entered: 30–60 lbf');
});

it('validates in lbf and inches, and saves nothing while a field is wrong', () => {
  h.equipment.mockReturnValue([band()]);
  h.logs.mockReturnValue([]);

  render(<EquipmentPanel />);

  fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Blue' } });
  fireEvent.change(screen.getByLabelText('Min force, lbf'), { target: { value: '40' } });
  fireEvent.change(screen.getByLabelText('Max force, lbf'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Rest length, in'), { target: { value: '38' } });
  fireEvent.change(screen.getByLabelText('Max stretch, in'), { target: { value: '34' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save band' }));

  expect(screen.getByText(/Max force must be above min force/)).toBeTruthy();
  expect(screen.getByText(/Max stretch must be above rest length/)).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('Nothing has been saved yet');
  expect(h.create).not.toHaveBeenCalled();
});

it('converts inches and lbf to the stored units on save', () => {
  h.equipment.mockReturnValue([band()]);
  h.logs.mockReturnValue([]);

  render(<EquipmentPanel />);

  fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Blue' } });
  fireEvent.change(screen.getByLabelText('Min force, lbf'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Max force, lbf'), { target: { value: '40' } });
  fireEvent.change(screen.getByLabelText('Rest length, in'), { target: { value: '38' } });
  fireEvent.change(screen.getByLabelText('Max stretch, in'), { target: { value: '114' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save band' }));

  expect(h.create).toHaveBeenCalledTimes(1);
  const payload = h.create.mock.calls[0]?.[0] as {
    label: string;
    kind: string;
    bandSpec: {
      minForceN: number;
      maxForceN: number;
      restLengthMm: number;
      maxElongationMm: number;
    };
  };
  expect(payload.label).toBe('Blue');
  expect(payload.kind).toBe('band');
  expect(payload.bandSpec.minForceN).toBeCloseTo(88.96, 2); // 20 lbf
  expect(payload.bandSpec.maxForceN).toBeCloseTo(177.93, 2); // 40 lbf
  expect(payload.bandSpec.restLengthMm).toBeCloseTo(965.2, 2); // 38 in
  expect(payload.bandSpec.maxElongationMm).toBeCloseTo(2_895.6, 2); // 114 in
});

it('loads a band’s stored spec back into imperial fields for a correction', () => {
  h.equipment.mockReturnValue([
    band({
      bandSpec: {
        minForceN: 88.96,
        maxForceN: 177.93,
        restLengthMm: 965.2,
        maxElongationMm: 2_895.6,
      },
    }),
  ]);
  h.logs.mockReturnValue([]);

  render(<EquipmentPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'edit' }));

  expect((screen.getByLabelText('Min force, lbf') as HTMLInputElement).value).toBe('20');
  expect((screen.getByLabelText('Max force, lbf') as HTMLInputElement).value).toBe('40');
  expect((screen.getByLabelText('Rest length, in') as HTMLInputElement).value).toBe('38');
  expect((screen.getByLabelText('Max stretch, in') as HTMLInputElement).value).toBe('114');
  expect(screen.getByRole('heading', { name: 'Correct a band' })).toBeTruthy();
});

it('shows the platforms and states the ruler is not measured, not guessed', () => {
  h.equipment.mockReturnValue([band(), platform()]);
  h.logs.mockReturnValue([]);

  const { container } = render(<EquipmentPanel />);

  const row = container.querySelector('.dtable--four .dtable__row');
  expect(row?.textContent).toContain('CyberPlate');
  expect(row?.textContent).toContain('1,000 lb');
  expect(row?.textContent).toContain('height — not measured');
});

it('says there are no rope rows instead of inventing loop lengths', () => {
  h.equipment.mockReturnValue([band()]);
  h.logs.mockReturnValue([log()]);

  render(<EquipmentPanel />);

  expect(screen.getByText(/No rope rows are stored yet/)).toBeTruthy();
  expect(screen.getByText(/recorded with at least one spacer/).textContent).toContain('1 sets');
  expect(screen.getByText(/No calibration claim/)).toBeTruthy();
});

// ---- the model's own numbers, and the used-by count that reads history ----

/** The seeded White's force-model read, as `equipment.forceList` serves it. */
function force(overrides: Partial<EquipmentForceView> = {}): EquipmentForceView {
  return {
    equipmentId: 1,
    label: 'White 38 in band',
    forceRangeLbf: { minLbf: 20, maxLbf: 40 },
    stiffnessLbf: 13.846153846153847,
    lambdaHi: 3,
    lambdaLo: 1.7653289317514997,
    lambdaLoBasis: 'ratio_half_force',
    forceModel: 'neo_hookean_v1',
    notes: null,
    ...overrides,
  };
}

it('shows the model’s own range on the row, under the rating, with the honesty note', () => {
  h.equipment.mockReturnValue([band()]);
  h.forces.mockReturnValue([force()]);
  h.usage.mockReturnValue([]);
  h.logs.mockReturnValue([]);

  const { container } = render(<EquipmentPanel />);

  const row = container.querySelector('.dtable--bands .dtable__row');
  // the rating is what the label says; the est. line is what we compute from it
  expect(row?.textContent).toContain('20–40 lbf');
  expect(row?.textContent).toContain(
    'est. 20–40 lbf · C 13.85 lbf · λ 1.765–3.0 · λ_lo ratio-derived, not rig-measured',
  );
  // the one-line honesty note, once, and imperial throughout
  const note = screen.getByText(/est\. is the model’s own range/);
  expect(note.textContent).toContain('no manufacturer force curve');
  expect(note.textContent).toContain('not rig-measured');
  expect(row?.textContent).not.toMatch(/\bkg\b/);
  expect(row?.textContent).not.toMatch(/\bmm\b/);
});

it('reports a band with no published rating as having no force model', () => {
  h.equipment.mockReturnValue([
    band({
      ratedLbfMin: null,
      ratedLbfMax: null,
      stiffnessLbf: null,
      lambdaHi: null,
      lambdaLo: null,
      lambdaLoBasis: null,
      forceModel: null,
    }),
  ]);
  h.forces.mockReturnValue([
    force({
      forceRangeLbf: null,
      stiffnessLbf: null,
      lambdaHi: null,
      lambdaLo: null,
      lambdaLoBasis: null,
    }),
  ]);
  h.usage.mockReturnValue([]);
  h.logs.mockReturnValue([]);

  const { container } = render(<EquipmentPanel />);

  const row = container.querySelector('.dtable--bands .dtable__row');
  expect(row?.textContent).toContain('not rated');
  expect(row?.textContent).toContain('no published rating — no force model');
});

it('counts two logs that used the same band as 2 sets, from the server’s usage read', () => {
  h.equipment.mockReturnValue([band()]);
  // the history read is a page (limit 100) and may be clipped; the used-by
  // column must not be a second, quietly shorter copy of it
  h.logs.mockReturnValue([log()]);
  h.usage.mockReturnValue([{ equipmentId: 1, sets: 2 }]);

  const { container } = render(<EquipmentPanel />);

  const row = container.querySelector('.dtable--bands .dtable__row');
  expect(row?.textContent).toContain('2 sets');
  expect(row?.textContent).not.toContain('0 sets');
  // and the footer says where that number came from
  expect(screen.getByText(/2 logged sets carry a band/)).toBeTruthy();
});

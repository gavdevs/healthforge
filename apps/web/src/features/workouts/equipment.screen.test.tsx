// @vitest-environment jsdom

import type { EquipmentForceView, EquipmentView } from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { renderWithRouter } from '../../lib/testRouter';
import { copy } from './copy';
import { EquipmentScreen } from './EquipmentScreen';
import { equipmentForce, equipmentItem } from './fixtures';

/**
 * The Equipment screen: one row per owned item, and a form that writes in the
 * owner's units.
 *
 * The payload test is the important one — the form takes pounds-force and
 * inches, the schema stores newtons and millimetres, and this screen is the only
 * place in the app that does that conversion on entry. A test that only checked
 * "mutate was called" would pass with the numbers unconverted.
 */

interface QueryState<T> {
  data: T | undefined;
  isPending: boolean;
  isError: boolean;
  dataUpdatedAt: number;
  refetch?: () => void;
}

const h = vi.hoisted(() => ({
  list: vi.fn<() => QueryState<EquipmentView[]>>(),
  forces: vi.fn<() => QueryState<EquipmentForceView[]>>(),
  create: vi.fn(),
  update: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    equipment: {
      list: { useQuery: () => ({ ...h.list(), refetch: h.refetch }) },
      forceList: { useQuery: () => ({ ...h.forces(), refetch: h.refetch }) },
      create: { useMutation: () => ({ mutate: h.create }) },
      update: { useMutation: () => ({ mutate: h.update }) },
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

/** Fill the form's four band fields, in the owner's units. */
function fillBand(values: { label?: string; rest?: string; stretched?: string } = {}): void {
  fireEvent.change(screen.getByLabelText(copy.equipmentFieldLabel), {
    target: { value: values.label ?? 'Red' },
  });
  fireEvent.change(screen.getByLabelText(copy.equipmentFieldForceRest), {
    target: { value: '20' },
  });
  fireEvent.change(screen.getByLabelText(copy.equipmentFieldForceStretched), {
    target: { value: '40' },
  });
  fireEvent.change(screen.getByLabelText(copy.equipmentFieldRestLength), {
    target: { value: values.rest ?? '38' },
  });
  fireEvent.change(screen.getByLabelText(copy.equipmentFieldStretchedLength), {
    target: { value: values.stretched ?? '114' },
  });
}

function submit(container: HTMLElement): void {
  const form = container.querySelector('form');
  if (form === null) throw new Error('no form');
  fireEvent.submit(form);
}

it('lists one row per item with its modelled range in pounds-force', () => {
  h.list.mockReturnValue(ok([equipmentItem()]));
  h.forces.mockReturnValue(ok([equipmentForce()]));
  renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });

  expect(screen.getByText('White')).toBeDefined();
  expect(screen.getByText('38 in · 0.05 in thick')).toBeDefined();
  expect(screen.getByText('est. 21–36 lbf')).toBeDefined();
});

it('says not rated for a band the model has not calibrated', () => {
  h.list.mockReturnValue(ok([equipmentItem()]));
  h.forces.mockReturnValue(ok([equipmentForce({ forceRangeLbf: null, forceModel: null })]));
  const { container } = renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });
  expect(container.textContent).toContain(copy.equipmentNotRated);
  expect(container.textContent).not.toMatch(/est\. \d+–\d+ lbf/);
});

it('shows the empty statement with the one action §6 asks for', () => {
  h.list.mockReturnValue(ok([]));
  h.forces.mockReturnValue(ok([]));
  renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });
  expect(screen.getByText(copy.equipmentEmpty)).toBeDefined();
  // `No equipment yet` + `Add a band`, and the action puts the caret in the form
  fireEvent.click(screen.getByRole('button', { name: copy.equipmentAddBand }));
  expect(document.activeElement).toBe(screen.getByLabelText(copy.equipmentFieldLabel));
});

it('shows three skeleton rows while loading — never a spinner', () => {
  h.list.mockReturnValue({ data: undefined, isPending: true, isError: false, dataUpdatedAt: 0 });
  h.forces.mockReturnValue({ data: undefined, isPending: true, isError: false, dataUpdatedAt: 0 });
  const { container } = renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });
  expect(container.querySelectorAll('.tl-skeleton')).toHaveLength(3);
  expect(container.textContent).not.toMatch(/spinner|loading/i);
});

it('fails as a row that names its retry, and the row re-reads both lists', () => {
  h.list.mockReturnValue({ data: undefined, isPending: false, isError: true, dataUpdatedAt: 0 });
  h.forces.mockReturnValue(ok([]));
  renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });

  const failure = screen.getByRole('alert');
  expect(failure.textContent).toBe(copy.equipmentLoadError);
  fireEvent.click(screen.getByRole('button', { name: copy.equipmentLoadError }));
  expect(h.refetch).toHaveBeenCalled();
});

it('refuses a label-less item inline, and writes nothing', () => {
  h.list.mockReturnValue(ok([equipmentItem()]));
  h.forces.mockReturnValue(ok([equipmentForce()]));
  const { container } = renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });

  submit(container);
  expect(screen.getByText(copy.equipmentLabelRequired)).toBeDefined();
  expect(h.create).not.toHaveBeenCalled();
  expect(h.update).not.toHaveBeenCalled();
});

it('refuses a band with no force numbers inline, field by field', () => {
  h.list.mockReturnValue(ok([]));
  h.forces.mockReturnValue(ok([]));
  const { container } = renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });

  fireEvent.change(screen.getByLabelText(copy.equipmentFieldLabel), { target: { value: 'Red' } });
  submit(container);

  expect(screen.getAllByText(copy.equipmentNumberRequired)).toHaveLength(4);
  expect(h.create).not.toHaveBeenCalled();
});

it('writes the band’s force spec in newtons and millimetres, not in lbf and inches', () => {
  h.list.mockReturnValue(ok([]));
  h.forces.mockReturnValue(ok([]));
  const { container } = renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });

  fillBand();
  submit(container);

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
  expect(payload.label).toBe('Red');
  expect(payload.kind).toBe('band');
  expect(payload.bandSpec.minForceN).toBeCloseTo(88.96, 2);
  expect(payload.bandSpec.maxForceN).toBeCloseTo(177.93, 2);
  expect(payload.bandSpec.restLengthMm).toBeCloseTo(965.2, 1);
  expect(payload.bandSpec.maxElongationMm).toBeCloseTo(2895.6, 1);
  // and no id: this is an insert, not an update
  expect('id' in payload).toBe(false);
});

it('opens a row into the form for a correction, in the owner’s units', () => {
  h.list.mockReturnValue(ok([equipmentItem()]));
  h.forces.mockReturnValue(ok([equipmentForce()]));
  const { container } = renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });

  fireEvent.click(screen.getByRole('button', { pressed: false }));

  const label = screen.getByLabelText(copy.equipmentFieldLabel) as HTMLInputElement;
  expect(label.value).toBe('White');
  expect((screen.getByLabelText(copy.equipmentFieldForceRest) as HTMLInputElement).value).toBe(
    '20',
  );
  expect(
    (screen.getByLabelText(copy.equipmentFieldStretchedLength) as HTMLInputElement).value,
  ).toBe('114');

  fireEvent.change(label, { target: { value: 'White band' } });
  submit(container);

  expect(h.update).toHaveBeenCalledTimes(1);
  const payload = h.update.mock.calls[0]?.[0] as { id: number; label: string };
  expect(payload.id).toBe(1);
  expect(payload.label).toBe('White band');
  expect(h.create).not.toHaveBeenCalled();
});

it('drops the force fields on a kind that is not a band, and stores no spec', () => {
  h.list.mockReturnValue(ok([]));
  h.forces.mockReturnValue(ok([]));
  const { container } = renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });

  fireEvent.change(screen.getByLabelText(copy.equipmentFieldKind), {
    target: { value: 'platform' },
  });
  expect(screen.queryByLabelText(copy.equipmentFieldForceRest)).toBeNull();

  fireEvent.change(screen.getByLabelText(copy.equipmentFieldLabel), { target: { value: 'Plate' } });
  submit(container);

  expect(h.create).toHaveBeenCalledTimes(1);
  const payload = h.create.mock.calls[0]?.[0] as { kind: string; bandSpec: unknown };
  expect(payload.kind).toBe('platform');
  expect(payload.bandSpec).toBeNull();
});

it('cancels a correction back to a blank band without writing anything', () => {
  h.list.mockReturnValue(ok([equipmentItem()]));
  h.forces.mockReturnValue(ok([equipmentForce()]));
  renderWithRouter(<EquipmentScreen />, { path: '/workouts/equipment' });

  fireEvent.click(screen.getByRole('button', { pressed: false }));
  fireEvent.click(screen.getByRole('button', { name: copy.equipmentCancel }));

  expect((screen.getByLabelText(copy.equipmentFieldLabel) as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText(copy.equipmentFieldForceRest) as HTMLInputElement).value).toBe('');
  expect(h.update).not.toHaveBeenCalled();
});

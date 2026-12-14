// @vitest-environment jsdom

import type { EquipmentView, WorkoutLogView } from '@healthforge/shared/schemas';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { HistoryRegion } from '../components/workouts/HistoryRegion';
import { renderWithRouter } from '../lib/testRouter';

const h = vi.hoisted(() => ({
  logs: vi.fn<() => WorkoutLogView[]>(),
  equipment: vi.fn<() => EquipmentView[]>(),
}));

vi.mock('../lib/trpc', () => ({
  trpc: {
    workouts: { logs: { useQuery: () => ({ data: h.logs() }) } },
    equipment: { list: { useQuery: () => ({ data: h.equipment() }) } },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const band = {
  id: 1,
  label: 'White',
  kind: 'band' as const,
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
};

function equipment(): EquipmentView[] {
  return [band];
}

function log(overrides: Partial<WorkoutLogView> = {}): WorkoutLogView {
  return {
    id: 7,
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
          {
            reps: 12,
            kg: 0,
            rir: 1,
            rpe: 7,
            equipment: {
              romMm: 304.8,
              stack: [
                {
                  equipmentId: 1,
                  doubled: false,
                  orientation: 'longways',
                  attachment: 'bar',
                  spacers: 2,
                },
              ],
            },
            meanForceN: 96,
            volumeJ: 351,
          },
        ],
      },
      {
        name: 'Face Pull',
        exerciseId: 20,
        sets: [
          {
            reps: 14,
            kg: 0,
            rir: 3,
            equipment: { romMm: null, stack: [{ equipmentId: 1, doubled: false }] },
          },
        ],
      },
      { name: 'K Bar Press', exerciseId: 30, sets: [{ reps: 8, kg: 25, rir: 2 }] },
    ],
    durationMin: 52,
    notes: null,
    createdAt: 0,
    ...overrides,
  };
}

it('shows the sessions newest first with a receipt that keeps every set', () => {
  h.logs.mockReturnValue([
    log(),
    log({ id: 8, date: '2026-11-30', sessionTitle: 'Lower A', durationMin: 51 }),
  ]);
  h.equipment.mockReturnValue(equipment());

  const { container } = renderWithRouter(<HistoryRegion />);

  const rows = [...container.querySelectorAll('details.hist')];
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain('Upper A');
  expect(rows[1]?.textContent).toContain('Lower A');
  // the receipt reads the saved sets back, with work kept by kind
  const receipt = rows[0]?.textContent ?? '';
  expect(receipt).toContain('12');
  expect(receipt).toContain('351 J');
  expect(receipt).toContain('White · single · longways · bar · 2 sp · 12 in');
  expect(receipt).toContain('estimate unavailable — setup recorded');
  expect(receipt).toContain('mass set — see the mass chart');
});

it('filters by session type and counts what it filters', () => {
  h.logs.mockReturnValue([
    log(),
    log({ id: 8, date: '2026-11-30', sessionTitle: 'Lower A' }),
    log({ id: 9, date: '2026-11-27', sessionTitle: 'Upper A' }),
  ]);
  h.equipment.mockReturnValue(equipment());

  const { container } = renderWithRouter(<HistoryRegion />);

  expect(screen.getByRole('button', { name: 'All · 3' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Lower A · 1' }));
  expect([...container.querySelectorAll('details.hist')]).toHaveLength(1);
  expect(container.querySelector('details.hist')?.textContent).toContain('Lower A');
});

it('keeps the effort columns apart and prints a dash where an input does not exist', () => {
  h.logs.mockReturnValue([log()]);
  h.equipment.mockReturnValue(equipment());

  renderWithRouter(<HistoryRegion />);

  expect(screen.getByText('Effort — three numbers, kept apart')).toBeTruthy();
  // felt is the session's mean RPE; HR, strain, strength and Δ have no input yet
  const table = screen.getByRole('table', { name: 'Effort comparison' });
  expect(table.textContent).toContain('7');
  expect(table.textContent).toContain('—');
  expect(screen.getAllByText(/never filled with a zero/).length).toBeGreaterThan(0);
  expect(screen.getByText(/Δ is calibration, not a grade/)).toBeTruthy();
});

it('counts per completed week and never counts the week in progress', () => {
  const now = new Date();
  const thisWeek = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  h.logs.mockReturnValue([
    log({ id: 1, date: '2026-11-17' }),
    log({ id: 2, date: '2026-11-19' }),
    log({ id: 3, date: thisWeek }),
  ]);
  h.equipment.mockReturnValue(equipment());

  renderWithRouter(<HistoryRegion />);

  const plot = screen.getByRole('img', { name: /Sessions per completed week/ });
  expect(plot.getAttribute('aria-label')).toContain('2 in the week of 16 Nov');
  expect(screen.getByText(/This week is not counted until it ends/)).toBeTruthy();
});

it('states the adherence rules and carries no streak, record board or deletion', () => {
  h.logs.mockReturnValue([log()]);
  h.equipment.mockReturnValue(equipment());

  const { container } = renderWithRouter(<HistoryRegion />);
  const text = (container.textContent ?? '').toLowerCase();

  expect(text).not.toContain('streak');
  expect(text).not.toContain('personal best');
  expect(text).not.toContain('days since last trained');
  expect(screen.getByText(/No consecutive-day counter/)).toBeTruthy();
  expect(screen.getByText(/No deletion on this page/)).toBeTruthy();
});

it('offers an honest empty state instead of a placeholder row', () => {
  h.logs.mockReturnValue([]);
  h.equipment.mockReturnValue([]);

  renderWithRouter(<HistoryRegion />);

  expect(screen.getByRole('heading', { name: 'No sessions yet' })).toBeTruthy();
  expect(
    screen.getByText(/records with no plan attached and appears here as a real row/),
  ).toBeTruthy();
  expect(screen.getByText(/not a prompt to train harder/)).toBeTruthy();
});

it('links a logged movement to its how-to card when the row carries an id', () => {
  h.logs.mockReturnValue([log()]);
  h.equipment.mockReturnValue(equipment());

  renderWithRouter(<HistoryRegion />);

  expect(screen.getByRole('link', { name: 'Z Press' }).getAttribute('href')).toBe(
    '/workouts/exercise/12',
  );
});

// @vitest-environment jsdom

import type {
  WorkoutLastPerformanceView,
  WorkoutSessionTreeView,
} from '@healthforge/shared/schemas';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../lib/testRouter';
import {
  EQUIPMENT_FIXTURE,
  exerciseView,
  sessionTree,
  setView,
  UNSPECCED_BAND,
  WHITE_BAND,
  YELLOW_BAND,
} from './__fixtures__/session';
import { copy } from './copy';
import { deviceRomKey, readDeviceRom, readRigRom, writeRigRom } from './rememberedRom';
import { readRest, restKey } from './restTimer';
import { SetScreen } from './SetScreen';
import { readKept } from './sessionDrafts';

const h = vi.hoisted(() => ({
  session: vi.fn<() => WorkoutSessionTreeView | null>(),
  last: vi.fn<() => WorkoutLastPerformanceView | null>(),
  equipment: vi.fn(),
  upsert: vi.fn<(input: unknown) => Promise<unknown>>(),
  refetch: vi.fn<() => Promise<unknown>>(),
  pending: false,
  loading: false,
}));

vi.mock('../../lib/trpc', () => ({
  trpc: {
    workoutSessions: {
      session: {
        useQuery: () => ({
          data: h.session(),
          isLoading: h.loading,
          isError: false,
          refetch: h.refetch,
        }),
      },
      lastPerformance: { useQuery: () => ({ data: h.last() }) },
    },
    equipment: { list: { useQuery: () => ({ data: h.equipment(), isLoading: false }) } },
    workouts: {
      sets: { upsert: { useMutation: () => ({ mutateAsync: h.upsert, isPending: h.pending }) } },
    },
  },
}));

const NOW = new Date(2026, 11, 14, 9, 30, 0).getTime();

/** The session the set screen is one row of: Z Press, set 3 still pending. */
function upperA(overrides: Partial<WorkoutSessionTreeView> = {}): WorkoutSessionTreeView {
  return sessionTree({
    startedAt: NOW - 22 * 60_000,
    next: { exercisePosition: 0, setPosition: 2 },
    exercises: [
      exerciseView({
        position: 0,
        name: 'Z Press',
        sets: [
          setView({ position: 0, reps: 8, rir: 2 }),
          setView({ position: 1, reps: 8, rir: 1 }),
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
    ],
    ...overrides,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  h.session.mockReturnValue(upperA());
  // the owner's own record: the last White single was 8 reps at 2 RIR, 11.8 in
  h.last.mockReturnValue({
    date: '2026-12-07',
    sessionRef: 'past',
    title: 'Upper A',
    exercisePosition: 0,
    setPosition: 2,
    reps: 8,
    rir: 2,
    rpe: null,
    kg: null,
    bandSummary: 'White single',
    romMm: 300,
    force: null,
    forceBasis: null,
  });
  h.equipment.mockReturnValue(EQUIPMENT_FIXTURE);
  h.upsert.mockResolvedValue({});
  h.refetch.mockResolvedValue(undefined);
  h.pending = false;
  h.loading = false;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

function render(position = 2): ReturnType<typeof renderWithRouter> {
  return renderWithRouter(<SetScreen sessionRef="ref-upper-a" position={position} />, {
    path: '/workouts/session/$ref/set/$position',
  });
}

function controls(container: HTMLElement): number {
  return container.querySelectorAll('button, select, input').length;
}

it('opens with the last-used values and one Stack setup block above the band rows', () => {
  render();

  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Z Press');
  expect(screen.getByText('target 8')).toBeTruthy();
  // load kind first, and it is a choice between two, never both
  expect(screen.getByRole('button', { name: 'Bands' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Mass' }).getAttribute('aria-pressed')).toBe('false');
  // the setup is entered once, for the whole set (§13)
  expect(screen.getByRole('heading', { name: 'Stack setup' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'single' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'longways' })).toBeTruthy();
  expect(screen.getByText('spacers')).toBeTruthy();
  // the reps come from the prescription; the reserve from the set before it,
  // and the row says what zero means
  expect(screen.getByText(copy.setRepsHeading)).toBeTruthy();
  expect(screen.getByText(copy.setReserveHeading)).toBeTruthy();
  expect(screen.getByText(copy.setReserveNote)).toBeTruthy();
});

it('asks for neither ROM nor cadence — the sweep is a remembered fact, not an input', () => {
  const { container } = render();

  // no number field on a band set: the only number input in this screen belongs to
  // the mass branch, and neither a stroke nor a tempo is ever typed (§12)
  expect(container.querySelector('input[type="number"]')).toBeNull();
  expect(container.querySelector('[aria-label*="stroke" i]')).toBeNull();
  expect(screen.queryByText(/tempo/i)).toBeNull();
  expect(screen.queryByText(/cadence/i)).toBeNull();
  // the previous logged set of this slot recorded 300 mm, so the sweep is shown as
  // text, in inches, with the stored millimetres named as its basis
  expect(screen.getByText('11.8 in')).toBeTruthy();
  expect(screen.getByText('300 mm remembered')).toBeTruthy();
});

it('falls to the model default, and says so, when nothing is remembered anywhere', () => {
  h.last.mockReturnValue(null);
  h.session.mockReturnValue(
    upperA({
      exercises: [
        exerciseView({
          position: 0,
          name: 'Z Press',
          sets: [
            setView({
              position: 0,
              state: 'pending',
              reps: null,
              rir: null,
              romMm: null,
            }),
          ],
        }),
      ],
      next: { exercisePosition: 0, setPosition: 0 },
    }),
  );

  render(0);

  expect(screen.getByText('11.8 in')).toBeTruthy();
  expect(screen.queryByText(/mm remembered/)).toBeNull();
  // the estimate line names the default rather than printing a bare number
  expect(screen.getByText('per 11.8 in stroke — model default')).toBeTruthy();
});

it('remembers the sweep per rig, so a second setup does not inherit the first', () => {
  h.last.mockReturnValue(null);
  // the two sets before this one record no sweep, so the rig's memory is what answers
  h.session.mockReturnValue(
    upperA({
      exercises: [
        exerciseView({
          position: 0,
          name: 'Z Press',
          sets: [
            setView({ position: 0, romMm: null }),
            setView({ position: 1, romMm: null }),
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
      ],
    }),
  );
  // 260 mm single, 340 mm doubled — the same movement, two rigs
  writeRigRom('Z Press', [WHITE_BAND.id], false, 260);
  writeRigRom('Z Press', [WHITE_BAND.id], true, 340);

  render();

  expect(screen.getByText('10.2 in')).toBeTruthy();
  expect(screen.getByText('260 mm remembered')).toBeTruthy();

  // doubling the band is a different rig, so it reads its own remembered stroke
  fireEvent.click(screen.getByRole('button', { name: copy.setDoubled }));

  expect(screen.getByText('13.4 in')).toBeTruthy();
  expect(screen.getByText('340 mm remembered')).toBeTruthy();
});

it('keeps a logged set’s own sweep when it is re-opened, and sends it back unchanged', async () => {
  // the movement's last set was at 300 mm, but *this* log recorded 260: re-opening
  // a log is not an occasion to rewrite it with a later memory (§12)
  h.session.mockReturnValue(
    upperA({
      exercises: [
        exerciseView({
          position: 0,
          name: 'Z Press',
          sets: [
            setView({ position: 0 }),
            setView({ position: 1 }),
            setView({ position: 2, romMm: 260 }),
          ],
        }),
      ],
    }),
  );

  render(2);

  expect(screen.getByText('10.2 in')).toBeTruthy();
  expect(screen.getByText('260 mm as logged')).toBeTruthy();
  // and the estimate says where its stroke came from, in the same words
  expect(screen.getByText('per 10.2 in stroke — as logged')).toBeTruthy();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Save set/ }));
  });

  expect(h.upsert.mock.calls[0]?.[0]).toMatchObject({ romMm: 260 });
});

it('carries a saved set that never recorded a sweep as none, and estimates nothing', () => {
  h.session.mockReturnValue(
    upperA({
      exercises: [
        exerciseView({
          position: 0,
          name: 'Z Press',
          sets: [
            setView({ position: 0 }),
            setView({ position: 1 }),
            setView({ position: 2, romMm: null }),
          ],
        }),
      ],
    }),
  );

  render(2);

  // a gap is stated, not filled in with the movement's last sweep
  const rangeRow = screen.getByText(copy.setRangeHeading).closest('.tl-row');
  expect(rangeRow?.textContent).toContain('—');
  expect(rangeRow?.textContent).not.toMatch(/remembered|as logged/);
  expect(screen.queryByText(/mm remembered/)).toBeNull();
  expect(screen.queryByText(copy.setEstimateHeading)).toBeNull();
});

it('says "remembered" only when a sweep was remembered', () => {
  render();
  // the last performance for this movement recorded 300 mm, so the chain's first
  // link answers and the note says so beside the inches
  expect(screen.getByText('300 mm remembered')).toBeTruthy();
});

it('labels the estimate with the stroke it used, and the three states it can print', () => {
  render();

  expect(screen.getByText(/^est\. \d+–\d+ lbf · \d+ J$/)).toBeTruthy();
  // §12: the stroke is named, so the number is never silently invented
  expect(screen.getByText('per 11.8 in stroke — remembered')).toBeTruthy();
});

it('says band spec missing when a band on the stack has no calibrated curve', () => {
  h.session.mockReturnValue(
    upperA({
      exercises: [
        exerciseView({
          position: 0,
          sets: [
            setView({
              position: 0,
              bands: [{ equipmentId: UNSPECCED_BAND.id, label: 'Green', position: 0 }],
            }),
            setView({
              position: 1,
              bands: [{ equipmentId: UNSPECCED_BAND.id, label: 'Green', position: 0 }],
            }),
          ],
        }),
      ],
      next: { exercisePosition: 0, setPosition: 0 },
    }),
  );

  render(0);

  expect(screen.getByText('no estimate — band spec missing')).toBeTruthy();
  expect(screen.queryByText(/stroke — remembered/)).toBeNull();
});

it('adds a second band without adding a single setup control', () => {
  const { container } = render();

  const setupBefore = container.querySelectorAll('[aria-pressed]').length;
  const stepsBefore = container.querySelectorAll('.tl-step').length;
  const controlsBefore = controls(container);

  fireEvent.click(screen.getByRole('button', { name: 'Add band' }));
  fireEvent.click(screen.getByRole('button', { name: YELLOW_BAND.label }));

  // the band appeared as a row…
  expect(screen.getByRole('button', { name: `Remove ${YELLOW_BAND.label}` })).toBeTruthy();
  // …and the setup did not grow: same choices, same steppers
  expect(container.querySelectorAll('[aria-pressed]').length).toBe(setupBefore);
  expect(container.querySelectorAll('.tl-step').length).toBe(stepsBefore);
  // the only new controls are the new row's own remove/move
  expect(controls(container)).toBe(controlsBefore + 2);
});

it('keeps the attachments plural and ordered, and reads them as words', () => {
  const { container } = render();

  fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }));
  fireEvent.click(screen.getByRole('button', { name: 'bar' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }));
  fireEvent.click(screen.getByRole('button', { name: 'door anchor' }));

  expect(screen.getByText('bar')).toBeTruthy();
  expect(screen.getByText('door anchor')).toBeTruthy();
  // two rows, in reading order — never one row that says "bar+anchor"
  const rows = [...container.querySelectorAll('.tl-label')].map((row) => row.textContent);
  expect(rows.indexOf('bar')).toBeLessThan(rows.indexOf('door anchor'));
});

it('sends the whole row — the stack once over, the remembered sweep, and the reserve', async () => {
  const { currentPath } = render();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Save set/ }));
  });

  expect(h.upsert).toHaveBeenCalledTimes(1);
  expect(h.upsert.mock.calls[0]?.[0]).toMatchObject({
    ref: 'ref-upper-a',
    position: 2,
    state: 'logged',
    reps: 8,
    kg: null,
    // the reserve the form opened with is the one the set before it recorded
    rir: 1,
    rpe: null,
    // the sweep is sent explicitly: the stored snapshot is the one the line printed
    romMm: 300,
    setup: { doubled: false, orientation: 'longways', spacers: 0, platformId: null, ropeLoops: 0 },
    bands: [{ equipmentId: WHITE_BAND.id }],
    attachments: [],
  });
  // the movement is carried on the write, so a phone can resume in one call
  expect(h.upsert.mock.calls[0]?.[0]).toMatchObject({
    exercise: { position: 0, name: 'Z Press', exerciseId: 7, targetReps: '8' },
  });

  // the browser remembers the sweep only after the server has the set — under the
  // rig it was recorded in as well as the movement (§12) — and the rest runs from
  // the row after this one
  expect(readDeviceRom('Z Press')).toBe(300);
  expect(readRigRom('Z Press', [WHITE_BAND.id], false)).toBe(300);
  expect(readRigRom('Z Press', [WHITE_BAND.id], true)).toBeNull();
  expect(readRest('ref-upper-a')?.next).toBe(3);
  await vi.waitFor(() => expect(currentPath()).toBe('/workouts/session/ref-upper-a'));
});

it('never marks a set saved, or remembers its sweep, when the write does not land', async () => {
  h.upsert.mockRejectedValue(new Error('offline'));
  render();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Save set/ }));
  });

  // `unsent` on the button, the body held in this browser, no rest, no memory
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: /Save set/ }).textContent).toBe(copy.setUnsent),
  );
  expect(readKept('ref-upper-a')).toHaveLength(1);
  expect(readKept('ref-upper-a')[0]?.payload).toMatchObject({ reps: 8, romMm: 300 });
  expect(localStorage.getItem(restKey('ref-upper-a'))).toBeNull();
  expect(localStorage.getItem(deviceRomKey('Z Press'))).toBeNull();
});

it('blocks Save while the load is incomplete, with a line instead of an error', () => {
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
              romMm: null,
              bands: [],
              bandSummary: null,
            }),
          ],
        }),
      ],
      next: { exercisePosition: 0, setPosition: 0 },
    }),
  );

  render(0);

  expect(screen.getByText(copy.setBlockedNoBand)).toBeTruthy();
  expect(screen.getByRole('button', { name: /Save set/ }).hasAttribute('disabled')).toBe(true);
});

it('takes a mass as pounds, and an empty mass as bodyweight', async () => {
  render();

  fireEvent.click(screen.getByRole('button', { name: 'Mass' }));
  expect(screen.getByText(copy.setMassBodyweightNote)).toBeTruthy();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Save set/ }));
  });

  // empty is bodyweight: kg 0, never a made-up load, and no band stack
  expect(h.upsert.mock.calls[0]?.[0]).toMatchObject({ kg: 0, bands: [] });

  cleanup();
  h.upsert.mockClear();
  render();
  fireEvent.click(screen.getByRole('button', { name: 'Mass' }));
  fireEvent.change(screen.getByLabelText('Mass in lb'), { target: { value: '100' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Save set/ }));
  });
  // 100 lb is 45.36 kg stored
  const [sent] = h.upsert.mock.calls[0] ?? [];
  expect((sent as { kg: number }).kg).toBeCloseTo(45.359, 2);
});

it('asks for the words when an attachment is "other"', async () => {
  render();

  fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }));
  fireEvent.click(screen.getByRole('button', { name: 'other' }));

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Save set/ }));
  });

  expect(h.upsert).not.toHaveBeenCalled();
  expect(screen.getByText(copy.setAttachmentOtherHint)).toBeTruthy();
});

it('shows one retry row, never a toast, when the session cannot be read', () => {
  h.session.mockReturnValue(null);
  render();

  expect(screen.getByText(copy.sessionError)).toBeTruthy();
});

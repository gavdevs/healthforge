import type { EquipmentView, WorkoutLogView } from '@healthforge/shared/schemas';
import { expect, it } from 'vitest';

import {
  effortRows,
  filterLogs,
  historyTotals,
  labelLookup,
  receiptRows,
  sessionSets,
  sessionTypeChips,
  setupWords,
  weeklyCounts,
} from './workoutHistory';

const equipment: EquipmentView[] = [
  {
    id: 1,
    label: 'White',
    kind: 'band',
    bandSpec: { minForceN: 177.9, maxForceN: 355.8, restLengthMm: 965.2, maxElongationMm: 2_895.6 },
    stiffnessLbf: 13.84,
    lambdaHi: 3,
    lambdaLo: 1.766,
    lambdaLoBasis: 'ratio_half_force',
    forceModel: 'neo_hookean_v1',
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
  },
  {
    id: 2,
    label: 'Light Green',
    kind: 'band',
    bandSpec: null,
    stiffnessLbf: null,
    lambdaHi: null,
    lambdaLo: null,
    lambdaLoBasis: null,
    forceModel: null,
    lengthIn: 38,
    widthIn: 1.25,
    thicknessIn: 0.1,
    ratedLbfMin: 40,
    ratedLbfMax: 80,
    workingLoadLbf: null,
    routing: null,
    handling: null,
    notes: null,
    createdAt: 0,
    updatedAt: 0,
  },
];

const label = labelLookup(equipment);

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
            meanForceN: 96.1,
            volumeJ: 351,
          },
          {
            reps: 11,
            kg: 0,
            rir: 2,
            rpe: 8,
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
            meanForceN: 96.1,
            volumeJ: 322,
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
            equipment: { romMm: null, stack: [{ equipmentId: 2, doubled: false }] },
            meanForceN: null,
            volumeJ: null,
          },
        ],
      },
      { name: 'K Bar Press', exerciseId: 30, sets: [{ reps: 8, kg: 25, rir: 2 }] },
    ],
    durationMin: 52,
    notes: 'partial',
    createdAt: 0,
    ...overrides,
  };
}

it('writes a band setup in the owner’s words, every recorded field included', () => {
  expect(
    setupWords(
      {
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
      label,
    ),
  ).toBe('White · single · longways · bar · 2 sp · 12 in');
});

it('labels a missing range rather than inventing a number', () => {
  expect(setupWords({ romMm: null, stack: [{ equipmentId: 2, doubled: false }] }, label)).toBe(
    'Light Green · single · range not recorded',
  );
});

it('builds receipt rows with the work columns kept apart by kind', () => {
  const rows = receiptRows(log(), label);
  expect(rows).toHaveLength(3);
  expect(rows[0]?.reps).toBe('12 · 11');
  expect(rows[0]?.rir).toBe('1 · 2');
  expect(rows[0]?.work).toBe('351 J · 322 J');
  expect(rows[0]?.workKind).toBe('joules');
  // the basis exists (a setup was recorded) but the force figure does not
  expect(rows[1]?.work).toBe('estimate unavailable — setup recorded');
  expect(rows[1]?.workKind).toBe('missing');
  expect(rows[1]?.rir).toBe('—');
  expect(rows[2]?.work).toBe('mass set — see the mass chart');
  expect(rows[2]?.workKind).toBe('mass');
  expect(rows[2]?.setup).toBe('free weight · 55.1 lb');
});

it('chips the stored session titles with their counts, All first', () => {
  const chips = sessionTypeChips([
    log({ id: 1 }),
    log({ id: 2, sessionTitle: 'Lower A' }),
    log({ id: 3 }),
  ]);
  expect(chips[0]).toEqual({ title: null, label: 'All · 3', count: 3 });
  expect(chips.map((chip) => chip.label)).toEqual(['All · 3', 'Lower A · 1', 'Upper A · 2']);
  expect(
    filterLogs([log({ id: 1 }), log({ id: 2, sessionTitle: 'Lower A' })], 'Lower A'),
  ).toHaveLength(1);
  expect(filterLogs([log({ id: 1 })], null)).toHaveLength(1);
});

it('counts sessions per completed week and never counts the week in progress', () => {
  const counts = weeklyCounts(
    [
      log({ id: 1, date: '2026-11-17' }),
      log({ id: 2, date: '2026-11-19' }),
      log({ id: 3, date: '2026-11-24' }),
      log({ id: 4, date: '2026-12-08' }), // the week of 7 Dec, in progress
    ],
    '2026-12-11',
  );
  expect(counts.map((week) => [week.weekStart, week.sessions])).toEqual([
    ['2026-11-16', 2],
    ['2026-11-23', 1],
  ]);
});

it('keeps felt effort, and leaves the unmeasured columns null with no delta', () => {
  const rows = effortRows([log()]);
  expect(rows[0]?.felt).toBe(7.5); // mean of RPE 7 and 8
  expect(rows[0]?.strength).toBeNull();
  expect(rows[0]?.heartRate).toBeNull();
  expect(rows[0]?.strain).toBeNull();
  expect(rows[0]?.delta).toBeNull();
});

it('counts sets and reports the page’s own totals — counts, not scores', () => {
  expect(sessionSets(log())).toBe(4); // 2 + 1 + 1 sets across three exercises
  const totals = historyTotals([log(), log({ id: 8, date: '2026-11-27', notes: null })]);
  expect(totals.sessions).toBe(2);
  expect(totals.bandOnly).toBe(0); // the mass set means it is not a band-only session
  expect(totals.partial).toBe(1);
  expect(totals.withEffort).toBe(2);
});

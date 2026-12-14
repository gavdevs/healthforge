import type {
  ActiveWorkoutView,
  EquipmentView,
  ExerciseHistoryView,
  WorkoutLogView,
} from '@healthforge/shared/schemas';
import { expect, it } from 'vitest';

import {
  chapterSeries,
  hasRangeRecorded,
  involvesPlate,
  lastPerformances,
  repsBySetup,
  setupHistory,
  usedIn,
} from './exerciseDetail';
import { labelLookup } from './workoutHistory';

const equipment: EquipmentView[] = [
  {
    id: 1,
    label: 'White',
    kind: 'band',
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
  },
];
const label = labelLookup(equipment);

const Z_PRESS = { exerciseId: 12, name: 'Z Press' };

function bandsSet(reps: number, spacers: number, romMm: number | null = 304.8) {
  return {
    reps,
    kg: 0,
    rir: 1,
    equipment: {
      romMm,
      stack: [
        {
          equipmentId: 1,
          doubled: false,
          orientation: 'longways' as const,
          attachment: 'bar' as const,
          spacers,
        },
      ],
    },
    meanForceN: 96.1,
    volumeJ: 351,
  };
}

function log(overrides: Partial<WorkoutLogView> = {}): WorkoutLogView {
  return {
    id: 1,
    date: '2026-12-02',
    planId: 2,
    weekIndex: 1,
    sessionIndex: 0,
    sessionTitle: 'Upper A',
    exercises: [{ name: 'Z Press', exerciseId: 12, sets: [bandsSet(12, 2), bandsSet(11, 2)] }],
    durationMin: 48,
    notes: null,
    createdAt: 0,
    ...overrides,
  };
}

it('groups setups, and a change of one spacer makes a new signature', () => {
  const groups = setupHistory(
    [
      log(),
      log({
        id: 2,
        date: '2026-11-27',
        exercises: [{ name: 'Z Press', exerciseId: 12, sets: [bandsSet(12, 2), bandsSet(10, 0)] }],
      }),
    ],
    Z_PRESS,
    label,
  );
  expect(groups.map((group) => [group.words, group.sets])).toEqual([
    ['White · single · longways · bar · 2 sp · 12 in', 3],
    ['White · single · longways · bar · 0 sp · 12 in', 1],
  ]);
});

it('reads the last five performances newest first, one top set each', () => {
  const rows = lastPerformances(
    [
      log(),
      log({
        id: 2,
        date: '2026-11-27',
        exercises: [{ name: 'Z Press', exerciseId: 12, sets: [bandsSet(13, 2)] }],
      }),
    ],
    Z_PRESS,
    label,
  );
  expect(rows.map((row) => [row.dateLabel, row.reps])).toEqual([
    ['2 Dec', 12],
    ['27 Nov', 13],
  ]);
  expect(rows[0]?.meanLbf).toBe('21.6 lbf');
  expect(rows[0]?.work).toBe('351 J');
  expect(rows[0]?.rir).toBe('1');
});

it('matches a legacy log by name when it carries no library id', () => {
  const rows = lastPerformances(
    [log({ exercises: [{ name: 'z press ', sets: [bandsSet(9, 2)] }] })],
    Z_PRESS,
    label,
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]?.reps).toBe(9);
});

it('plots reps only inside one setup signature', () => {
  const series = repsBySetup(
    [
      log(),
      log({
        id: 2,
        date: '2026-11-27',
        exercises: [{ name: 'Z Press', exerciseId: 12, sets: [bandsSet(13, 2)] }],
      }),
      log({
        id: 3,
        date: '2026-11-20',
        exercises: [{ name: 'Z Press', exerciseId: 12, sets: [bandsSet(20, 4)] }],
      }),
    ],
    Z_PRESS,
    label,
  );
  expect(series.setupWords).toBe('White · single · longways · bar · 2 sp · 12 in');
  expect(series.points.map((point) => point.reps)).toEqual([13, 12]);
});

it('keeps mass in pounds and band work in joules, never on one axis', () => {
  const history: ExerciseHistoryView = {
    exercise: { exerciseId: 12, name: 'Z Press' },
    points: [],
    series: {
      mass: [{ date: '2026-12-02', kind: 'mass', value: 25, unit: 'kg' }],
      band: [{ date: '2026-12-02', kind: 'band', value: 966.4, unit: 'J' }],
    },
  };
  const series = chapterSeries(history);
  expect(series.mass[0]?.lbf).toBe(55.1);
  expect(series.band[0]?.joules).toBe(966);
  expect(chapterSeries(undefined)).toEqual({ mass: [], band: [] });
});

it('names the planned sessions that use the movement', () => {
  const view: ActiveWorkoutView = {
    plan: null,
    today: '2026-12-11',
    completion: { weekIndex: 0, planned: 1, done: 0, pct: 0 },
    sessions: [
      {
        weekIndex: 0,
        sessionIndex: 0,
        date: '2026-12-11',
        title: 'Upper A',
        exercises: [
          { name: 'Z Press', exerciseId: 12, sets: 3, repTarget: '12' },
          { name: 'Band Row', exerciseId: 13, sets: 3, repTarget: '12' },
        ],
        done: false,
        isToday: true,
        due: true,
        log: null,
      },
    ],
  };
  expect(usedIn(view, Z_PRESS)).toEqual([
    { title: 'Upper A', sets: 3, minutesLabel: '≈ 17 min', sessionKey: '0:0', planned: 1 },
  ]);
  expect(usedIn(view, { exerciseId: 99, name: 'Ghost' })).toEqual([]);
});

it('says whether any range and any plate were recorded', () => {
  expect(hasRangeRecorded([log()], Z_PRESS)).toBe(true);
  expect(
    hasRangeRecorded(
      [log({ exercises: [{ name: 'Z Press', exerciseId: 12, sets: [bandsSet(12, 2, null)] }] })],
      Z_PRESS,
    ),
  ).toBe(false);
  expect(involvesPlate([log()], Z_PRESS)).toBe(false);
  expect(
    involvesPlate(
      [
        log({
          exercises: [
            {
              name: 'Z Press',
              exerciseId: 12,
              sets: [
                {
                  reps: 10,
                  kg: 0,
                  equipment: {
                    romMm: 300,
                    stack: [{ equipmentId: 1, doubled: false, attachment: 'plate' }],
                  },
                },
              ],
            },
          ],
        }),
      ],
      Z_PRESS,
    ),
  ).toBe(true);
});

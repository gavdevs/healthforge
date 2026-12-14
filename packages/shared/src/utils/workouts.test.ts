import { describe, expect, it } from 'vitest';

import type { WorkoutPlanView } from '../schemas/workouts';
import type { SetupBandRef } from './workouts';
import {
  bestSetByEpley,
  completionPct,
  epley1RM,
  estimatedDurationMin,
  flattenWeek,
  MEASURED_DURATION_MIN_SESSIONS,
  medianDurationMin,
  planSessionDate,
  planWeekIndex,
  sessionKey,
  setsComparable,
  setupDifferences,
  setupSignature,
  tonnage,
  weekCompletion,
} from './workouts';

// The hand-checked arithmetic the P3 fixtures and browser verification use
// (card AC3): the seed logs three weeks at 10×60/8×40/… and the numbers below
// are derived by hand in scripts/seed-synthetic-workouts.ts's expectation
// table — these tests re-derive them independently.

describe('plan week grid', () => {
  it('computes session dates from the start anchor + offsets', () => {
    // week 1 starts Monday 2026-11-09; Friday of week 3 = +20 days
    expect(planSessionDate('2026-11-09', 0, 0)).toBe('2026-11-09');
    expect(planSessionDate('2026-11-09', 0, 4)).toBe('2026-11-13');
    expect(planSessionDate('2026-11-09', 2, 4)).toBe('2026-11-27');
    expect(planSessionDate('2026-11-09', 1, 5)).toBe('2026-11-21');
  });

  it('finds the plan week containing today, null outside the plan span', () => {
    expect(planWeekIndex('2026-11-09', 3, '2026-11-09')).toBe(0);
    expect(planWeekIndex('2026-11-09', 3, '2026-11-15')).toBe(0);
    expect(planWeekIndex('2026-11-09', 3, '2026-11-16')).toBe(1);
    expect(planWeekIndex('2026-11-09', 3, '2026-11-29')).toBe(2);
    // before the first week / after the last
    expect(planWeekIndex('2026-11-09', 3, '2026-11-08')).toBeNull();
    expect(planWeekIndex('2026-11-09', 3, '2026-12-01')).toBeNull();
  });
});

describe('volume and rep-max math', () => {
  it('tonnage sums reps × kg per set', () => {
    // bench session 4 × 10 @ 60 kg → 2,400 kg
    expect(
      tonnage([
        { reps: 10, kg: 60 },
        { reps: 10, kg: 60 },
        { reps: 10, kg: 60 },
        { reps: 10, kg: 60 },
      ]),
    ).toBe(2_400);
    // bodyweight (kg 0) contributes zero, not NaN
    expect(tonnage([{ reps: 8, kg: 0 }])).toBe(0);
  });

  it('Epley e1RM matches the hand-check table', () => {
    // 60 × (1 + 10/30) = 80 exactly
    expect(epley1RM(60, 10)).toBe(80);
    // 62.5 × (1 + 10/30) = 83.333…
    expect(epley1RM(62.5, 10)).toBeCloseTo(83.3333, 3);
    // 65 × (1 + 10/30) = 86.666… → the web rounds the display to 86.7
    expect(epley1RM(65, 10)).toBeCloseTo(86.6667, 3);
    // deadlift 3 × 5: 140 → 163.33, 145 → 169.17, 150 → 175
    expect(epley1RM(140, 5)).toBeCloseTo(163.3333, 3);
    expect(epley1RM(145, 5)).toBeCloseTo(169.1667, 3);
    expect(epley1RM(150, 5)).toBe(175);
  });

  it('picks the best set by e1RM, skipping bodyweight sets', () => {
    const best = bestSetByEpley([
      { reps: 10, kg: 60 },
      { reps: 8, kg: 62.5 },
      { reps: 6, kg: 65 },
      { reps: 8, kg: 0 }, // pull-up volume — no e1RM point
    ]);
    // hand-check: 60→80.0, 62.5→79.17, 65→78.0 — the 60×10 set wins
    expect(best).toEqual({ reps: 10, kg: 60 });
    expect(bestSetByEpley([{ reps: 8, kg: 0 }])).toBeNull();
  });

  it('ties in e1RM keep the heavier set', () => {
    // 100 × 1 → 103.33 vs 33.333 × 10 → 44.4? no — craft an exact tie:
    // 30 × 5 → 35 and 35 × 1 → 35 tie; the heavier 35 kg set wins
    expect(
      bestSetByEpley([
        { reps: 5, kg: 30 },
        { reps: 1, kg: 35 },
      ]),
    ).toEqual({ reps: 1, kg: 35 });
  });
});

describe('completion math', () => {
  const plan: WorkoutPlanView = {
    id: 7,
    name: 'P3 verify block',
    status: 'active',
    startDate: '2026-11-09',
    weeks: [
      {
        label: 'Week 1',
        sessions: [
          {
            title: 'Push day',
            dayOffset: 0,
            exercises: [
              {
                name: 'Barbell Bench Press',
                exerciseId: null,
                sets: 4,
                repTarget: '8-10',
                loadScheme: null,
                rpeTarget: 8,
                notes: null,
              },
            ],
          },
          {
            title: 'Leg day',
            dayOffset: 4,
            exercises: [
              {
                name: 'Barbell Back Squat',
                exerciseId: null,
                sets: 4,
                repTarget: '8-10',
                loadScheme: null,
                rpeTarget: 8,
                notes: null,
              },
            ],
          },
        ],
      },
    ],
    rationale: 'test',
    pushedBy: 'coach',
    createdAt: 0,
    completedAt: null,
  };

  it('rounds the percentage and returns null when nothing is planned', () => {
    expect(completionPct(2, 4)).toBe(50);
    expect(completionPct(1, 3)).toBe(33);
    expect(completionPct(2, 3)).toBe(67);
    expect(completionPct(0, 0)).toBeNull();
  });

  it('flattenWeek dates, flags due/today, and attaches done logs', () => {
    const today = '2026-11-13'; // the Friday of week 1
    const doneKeys = new Set([sessionKey(7, 0, 0)]);
    const logById = new Map([
      [
        sessionKey(7, 0, 0),
        {
          id: 1,
          date: '2026-11-09',
          planId: 7,
          weekIndex: 0,
          sessionIndex: 0,
          sessionTitle: 'Push day',
          exercises: [
            { name: 'Barbell Bench Press', exerciseId: null, sets: [{ reps: 10, kg: 60, rpe: 8 }] },
          ],
          durationMin: 55,
          notes: null,
          createdAt: 0,
        },
      ],
    ]);

    const sessions = flattenWeek(plan, 0, today, doneKeys, logById);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({
      date: '2026-11-09',
      title: 'Push day',
      done: true,
      isToday: false,
      due: true,
    });
    expect(sessions[0]?.log?.exercises[0]?.sets[0]?.kg).toBe(60);
    expect(sessions[1]).toMatchObject({
      date: '2026-11-13',
      title: 'Leg day',
      done: false,
      isToday: true,
      due: true,
    });
  });

  it('a future session is planned but not yet counted as done-eligible', () => {
    // reviewing on the Monday: the Friday session is planned, not yet due
    const sessions = flattenWeek(plan, 0, '2026-11-09', new Set(), new Map());
    expect(sessions[1]?.due).toBe(false);
    expect(weekCompletion(sessions)).toEqual({ planned: 1, done: 0, pct: 0 });
  });

  it('weekCompletion counts only due sessions: the 2-of-4 → 50% hand-check', () => {
    const sessions = flattenWeek(plan, 0, '2026-11-13', new Set([sessionKey(7, 0, 0)]), new Map());
    expect(weekCompletion(sessions)).toEqual({ planned: 2, done: 1, pct: 50 });
  });
});

describe('per-set setup signature (comparable sets)', () => {
  const white = { equipmentId: 1, doubled: false };
  const yellow = { equipmentId: 2, doubled: true };
  const floorPress = (setIndex: number, stack: SetupBandRef[], romMm?: number | null) => ({
    exerciseId: 42,
    name: 'Floor Press',
    setIndex,
    equipment: { romMm: romMm ?? null, stack },
  });

  it('is equal for any band ordering', () => {
    const a = floorPress(1, [white, yellow]);
    const b = floorPress(1, [yellow, white]);
    expect(setupSignature(a.equipment)).toBe(setupSignature(b.equipment));
    expect(setsComparable(a, b)).toBe(true);
  });

  it('distinguishes doubled from single', () => {
    const single = floorPress(1, [white]);
    const doubled = floorPress(1, [{ ...white, doubled: true }]);
    expect(setsComparable(single, doubled)).toBe(false);
    expect(setupDifferences(single.equipment, doubled.equipment)).toContain('doubled');
  });

  it('distinguishes orientation, attachment, spacers and ROM', () => {
    const base = floorPress(
      1,
      [{ ...white, orientation: 'longways', attachment: 'bar', spacers: 0 }],
      300,
    );
    const cases = [
      [
        'orientation',
        floorPress(1, [{ ...white, orientation: 'shortways', attachment: 'bar', spacers: 0 }], 300),
      ],
      [
        'attachment',
        floorPress(
          1,
          [{ ...white, orientation: 'longways', attachment: 'handle', spacers: 0 }],
          300,
        ),
      ],
      [
        'spacers',
        floorPress(1, [{ ...white, orientation: 'longways', attachment: 'bar', spacers: 2 }], 300),
      ],
      [
        'romMm',
        floorPress(1, [{ ...white, orientation: 'longways', attachment: 'bar', spacers: 0 }], 350),
      ],
    ] as const;
    for (const [field, other] of cases) {
      expect(setsComparable(base, other)).toBe(false);
      expect(setupDifferences(base.equipment, other.equipment)).toContain(field);
    }
  });

  it('never matches a weight set against a band set', () => {
    const weight = { exerciseId: 42, name: 'Floor Press', setIndex: 0, equipment: null };
    const band = floorPress(0, [white]);
    expect(setsComparable(weight, band)).toBe(false);
    expect(setupDifferences(weight.equipment, band.equipment)).toEqual(['loadKind']);
    expect(setsComparable(weight, { ...weight })).toBe(true);
  });

  it('matches legacy {equipmentId,doubled}-only items with each other, not an explicit orientation', () => {
    const legacyA = floorPress(1, [{ equipmentId: 1, doubled: false, orientation: null }]);
    const legacyB = floorPress(1, [{ equipmentId: 1, doubled: false }]);
    expect(setsComparable(legacyA, legacyB)).toBe(true);

    const routed = floorPress(1, [{ equipmentId: 1, doubled: false, orientation: 'longways' }]);
    expect(setsComparable(legacyA, routed)).toBe(false);

    // null orientation normalises to `unknown` for matching only
    const unknown = floorPress(1, [{ equipmentId: 1, doubled: false, orientation: 'unknown' }]);
    expect(setsComparable(legacyA, unknown)).toBe(true);
  });

  it('never compares an absent setIndex, a different index, or exercise', () => {
    const withIndex = floorPress(1, [white]);
    // absent, not explicitly undefined: the type refuses the latter on purpose
    const { setIndex: _absent, ...withoutIndex } = withIndex;
    expect(setsComparable(withoutIndex, withIndex)).toBe(false);
    expect(setsComparable(withIndex, floorPress(2, [white]))).toBe(false);
    expect(setsComparable(withIndex, { ...withIndex, exerciseId: 7, name: 'Floor Press' })).toBe(
      false,
    );
  });

  it('falls back to the trimmed case-folded name only when an id is missing', () => {
    const a = { name: '  floor PRESS ', setIndex: 1, equipment: { romMm: null, stack: [white] } };
    const b = { name: 'Floor Press', setIndex: 1, equipment: { romMm: null, stack: [white] } };
    expect(setsComparable(a, b)).toBe(true);
    // a name is never a fallback when the ids both exist and differ
    expect(
      setsComparable(
        {
          exerciseId: 1,
          name: 'Floor Press',
          setIndex: 1,
          equipment: { romMm: null, stack: [white] },
        },
        {
          exerciseId: 2,
          name: 'Floor Press',
          setIndex: 1,
          equipment: { romMm: null, stack: [white] },
        },
      ),
    ).toBe(false);
  });

  it('ignores reps, RIR, RPE, cadence and date', () => {
    const a = {
      ...floorPress(1, [white]),
      reps: 20,
      rir: 2,
      rpe: 8,
      cadence: { downS: 3, pauseS: null, upS: 1 },
      date: '2026-12-01',
    };
    const b = {
      ...floorPress(1, [white]),
      reps: 17,
      rir: null,
      rpe: null,
      cadence: null,
      date: '2026-12-08',
    };
    expect(setsComparable(a, b)).toBe(true);
  });

  it('never compares band sets by a derived lbf — identity, stack, doubled and ROM decide', () => {
    // v2 gives every band set a modelled mean force and work in in·lbf. Those
    // are estimates that different setups can land on together, so they are not
    // comparison inputs: the setup is (spec §"Required honesty").
    const doubledWhite = floorPress(1, [{ equipmentId: 1, doubled: true }], 300);
    const singleYellow = floorPress(1, [{ equipmentId: 2, doubled: false }], 300);
    expect(setsComparable(doubledWhite, singleYellow)).toBe(false);
    expect(setupDifferences(doubledWhite.equipment, singleYellow.equipment)).toContain('stack');

    // the same stack at a different doubling or ROM is not comparable either,
    // even when the derived force happens to be close
    expect(
      setsComparable(
        floorPress(1, [{ equipmentId: 1, doubled: true }], 300),
        floorPress(1, [{ equipmentId: 1, doubled: true }], 250),
      ),
    ).toBe(false);
    expect(
      setsComparable(
        floorPress(1, [{ equipmentId: 1, doubled: true }], 300),
        floorPress(1, [{ equipmentId: 1, doubled: false }], 300),
      ),
    ).toBe(false);

    // and a force figure smuggled onto the refs is not an input: only the
    // setup signature is compared
    const withForce = { ...doubledWhite, meanForceLbf: 72.06, workTotalInLbf: 14_411.58 };
    const withOtherForce = { ...doubledWhite, meanForceLbf: 1, workTotalInLbf: 2 };
    expect(setsComparable(withForce, withOtherForce)).toBe(true);
    expect(setupSignature(withForce.equipment)).toBe(setupSignature(withOtherForce.equipment));
  });
});
// The honest-duration rule (rebuild §5.4): a printed duration is measured only
// with enough sessions to make a median, estimated from the prescription
// otherwise, and absent when there is nothing to defend. Zero is never one of
// the three answers.
describe('honest durations', () => {
  it('needs three sessions before it will call a duration measured', () => {
    expect(MEASURED_DURATION_MIN_SESSIONS).toBe(3);
    expect(medianDurationMin([])).toBeNull();
    expect(medianDurationMin([42])).toBeNull();
    expect(medianDurationMin([40, 44])).toBeNull();
  });

  it('takes the median of an odd and an even window, in whole minutes', () => {
    expect(medianDurationMin([40, 42, 44])).toBe(42);
    expect(medianDurationMin([40, 41, 43, 44])).toBe(42); // (41 + 43) / 2
    // unsorted input is not an assumption the caller has to keep
    expect(medianDurationMin([44, 40, 42])).toBe(42);
  });

  it('estimates the prescription at 2.5 min a set, rounded to five, floored at five', () => {
    expect(estimatedDurationMin(1)).toBe(5);
    expect(estimatedDurationMin(2)).toBe(5);
    expect(estimatedDurationMin(4)).toBe(10);
    expect(estimatedDurationMin(6)).toBe(15);
    expect(estimatedDurationMin(18)).toBe(45);
  });

  it('returns null — never 0 — when there is no prescription to estimate from', () => {
    expect(estimatedDurationMin(0)).toBeNull();
    expect(estimatedDurationMin(null)).toBeNull();
    expect(estimatedDurationMin(Number.NaN)).toBeNull();
  });
});

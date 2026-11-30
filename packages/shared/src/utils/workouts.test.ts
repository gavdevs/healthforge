import { describe, expect, it } from 'vitest';

import type { WorkoutPlanView } from '../schemas/workouts';
import {
  bestSetByEpley,
  completionPct,
  epley1RM,
  flattenWeek,
  planSessionDate,
  planWeekIndex,
  sessionKey,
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

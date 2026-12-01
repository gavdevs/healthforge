import { describe, expect, it } from 'vitest';

import { LogWorkoutSessionSchema, PlannedSessionSchema, PushWorkoutPlanSchema } from './workouts';

const WEEK = {
  label: 'Week 1 — accumulation',
  sessions: [
    {
      title: 'Push day',
      dayOffset: 0,
      exercises: [
        {
          name: 'Barbell Bench Press',
          exerciseId: 1,
          sets: 4,
          repTarget: '8-10',
          rpeTarget: 8,
          notes: 'add 2.5 kg when all sets hit 10',
        },
        { name: 'Overhead Press', sets: 3, repTarget: '8-10', loadScheme: 'RIR 2' },
      ],
    },
    {
      title: 'Leg day',
      dayOffset: 4,
      exercises: [{ name: 'Barbell Back Squat', sets: 4, repTarget: '8-10', rpeTarget: 8 }],
    },
  ],
};

describe('PushWorkoutPlanSchema', () => {
  it('accepts the two-week block the coach pushes', () => {
    const parsed = PushWorkoutPlanSchema.parse({
      name: 'P3 verify block',
      startDate: '2026-11-09',
      weeks: [WEEK, { sessions: WEEK.sessions }],
      rationale: 'Three-week accumulation, four sessions a week.',
    });
    expect(parsed.weeks).toHaveLength(2);
    expect(parsed.weeks[0]?.sessions[0]?.exercises[1]?.loadScheme).toBe('RIR 2');
    // nullish fields stay undefined at the schema; services normalize ?? null
    expect(parsed.weeks[0]?.sessions[0]?.exercises[1]?.rpeTarget).toBeUndefined();
  });

  it('refuses a dayOffset outside the week and a bad start date', () => {
    expect(
      PushWorkoutPlanSchema.safeParse({
        startDate: '2026-11-09',
        weeks: [
          {
            sessions: [
              { title: 'X', dayOffset: 7, exercises: [{ name: 'Y', sets: 1, repTarget: '5' }] },
            ],
          },
        ],
        rationale: 'bad offset',
      }).success,
    ).toBe(false);

    expect(
      PushWorkoutPlanSchema.safeParse({
        startDate: '2026-13-01',
        weeks: [WEEK],
        rationale: 'bad date',
      }).success,
    ).toBe(false);
  });

  it('bounds the grid: weeks, sessions, exercises, sets, rpe', () => {
    const over = {
      startDate: '2026-11-09',
      weeks: Array.from({ length: 13 }, () => ({ sessions: WEEK.sessions })),
      rationale: 'too many weeks',
    };
    expect(PushWorkoutPlanSchema.safeParse(over).success).toBe(false);

    const hotRpe = {
      startDate: '2026-11-09',
      weeks: [
        {
          sessions: [
            {
              title: 'X',
              dayOffset: 0,
              exercises: [{ name: 'Y', sets: 1, repTarget: '5', rpeTarget: 11 }],
            },
          ],
        },
      ],
      rationale: 'rpe out of range',
    };
    expect(PushWorkoutPlanSchema.safeParse(hotRpe).success).toBe(false);
  });
});

describe('LogWorkoutSessionSchema', () => {
  it('accepts a full guided-log save against a planned session', () => {
    const parsed = LogWorkoutSessionSchema.parse({
      date: '2026-11-09',
      planId: 7,
      weekIndex: 0,
      sessionIndex: 0,
      sessionTitle: 'Push day',
      exercises: [
        {
          name: 'Barbell Bench Press',
          exerciseId: 1,
          sets: [
            { reps: 10, kg: 60, rpe: 8 },
            { reps: 10, kg: 60, rpe: 8.5 },
          ],
        },
        { name: 'Overhead Press', sets: [{ reps: 8, kg: 40 }] },
      ],
      durationMin: 55,
      notes: 'felt strong',
    });
    expect(parsed.exercises[0]?.sets[1]?.rpe).toBeCloseTo(8.5, 5);
    expect(parsed.durationMin).toBe(55);
  });

  it('refuses a half-specified planned-session reference', () => {
    const res = LogWorkoutSessionSchema.safeParse({
      date: '2026-11-09',
      planId: 7,
      sessionTitle: 'Push day',
      exercises: [{ name: 'Bench', sets: [{ reps: 10, kg: 60 }] }],
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0]?.message).toContain('all three or none');
    }
  });

  it('accepts a free session with no plan reference and allows bodyweight kg 0', () => {
    const parsed = LogWorkoutSessionSchema.parse({
      date: '2026-11-09',
      sessionTitle: 'Hotel workout',
      exercises: [{ name: 'Pull-Up', sets: [{ reps: 8, kg: 0, rpe: 9 }] }],
    });
    expect(parsed.planId).toBeUndefined(); // nullish at the schema; services normalize ?? null
    expect(parsed.exercises[0]?.sets[0]?.kg).toBe(0);
  });
});

describe('LogWorkoutSessionSchema — band sets (P18)', () => {
  const weightLog = {
    date: '2026-11-09',
    sessionTitle: 'Push day',
    exercises: [{ name: 'Barbell Bench Press', sets: [{ reps: 10, kg: 60 }] }],
  };

  it('pre-P18 logs parse as equipment-less sets (additive)', () => {
    const parsed = LogWorkoutSessionSchema.parse(weightLog);
    expect(parsed.exercises[0]?.sets[0]?.equipment).toBeUndefined();
    expect(parsed.exercises[0]?.sets[0]?.volumeJ).toBeUndefined();
  });

  it('accepts a band set and refuses the same set with a weight', () => {
    const bandSet = {
      reps: 10,
      kg: 0,
      equipment: { romMm: 300, stack: [{ equipmentId: 1, doubled: true }] },
    };
    const ok = LogWorkoutSessionSchema.parse({
      ...weightLog,
      exercises: [{ name: 'Band Pushdown', sets: [bandSet] }],
    });
    expect(ok.exercises[0]?.sets[0]?.equipment?.romMm).toBe(300);

    const res = LogWorkoutSessionSchema.safeParse({
      ...weightLog,
      exercises: [{ name: 'Band Pushdown', sets: [{ ...bandSet, kg: 20 }] }],
    });
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((i) => i.message.includes('one kind of load'))).toBe(true);
    }

    // rpe alone is fine on a band set — effort is not a load
    const withRpe = LogWorkoutSessionSchema.safeParse({
      ...weightLog,
      exercises: [{ name: 'Band Pushdown', sets: [{ ...bandSet, rpe: 8 }] }],
    });
    expect(withRpe.success).toBe(true);
  });
});

describe('PlannedSessionSchema bounds', () => {
  it('requires at least one exercise and caps the list', () => {
    expect(
      PlannedSessionSchema.safeParse({ title: 'X', dayOffset: 0, exercises: [] }).success,
    ).toBe(false);
    const thirteen = Array.from({ length: 13 }, (_, i) => ({
      name: `E${i}`,
      sets: 1,
      repTarget: '5',
    }));
    expect(
      PlannedSessionSchema.safeParse({ title: 'X', dayOffset: 0, exercises: thirteen }).success,
    ).toBe(false);
  });
});

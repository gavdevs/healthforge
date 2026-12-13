// Per-set band capture (tRPC + service tier): each set records its own stack,
// ROM is optional (setup-only sets store null estimates), RIR/cadence are
// stored without touching the reps patch, and comparable history is exact.

import type { ComparableSetsView, LoggedSet, WorkoutLogView } from '@healthforge/shared/schemas';
import { addDays, NEWTONS_PER_KG, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { workoutLogs } from './db/schema';
import { createEquipment } from './features/equipment/service';
import { logWorkoutReps, logWorkoutSession, pushWorkoutPlan } from './features/workouts/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const TODAY = todayKey();

async function trpcQuery<T>(app: Hono, path: string, input?: unknown): Promise<T> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.request(`/trpc/${path}${qs}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: { data: T } };
  return body.result.data;
}

const WHITE = {
  label: 'White',
  kind: 'band' as const,
  bandSpec: {
    minForceN: 2.5 * NEWTONS_PER_KG,
    maxForceN: 8 * NEWTONS_PER_KG,
    restLengthMm: 1_200,
    maxElongationMm: 3_010,
  },
};
const YELLOW = {
  label: 'Yellow',
  kind: 'band' as const,
  bandSpec: {
    minForceN: 4 * NEWTONS_PER_KG,
    maxForceN: 12 * NEWTONS_PER_KG,
    restLengthMm: 1_200,
    maxElongationMm: 3_010,
  },
};

describe('per-set band capture (tRPC + service)', () => {
  let db: Db;
  let app: Hono;
  let white: { id: number };
  let yellow: { id: number };

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db);
    white = createEquipment(db, WHITE);
    yellow = createEquipment(db, YELLOW);
  });

  const set1Equipment = () => ({
    stack: [{ equipmentId: white.id, doubled: false }],
  });
  const set2Equipment = () => ({
    stack: [
      {
        equipmentId: white.id,
        doubled: true,
        orientation: 'longways' as const,
        attachment: 'door_anchor' as const,
        spacers: 2,
      },
      {
        equipmentId: yellow.id,
        doubled: true,
        orientation: 'longways' as const,
        attachment: 'door_anchor' as const,
        spacers: 2,
      },
    ],
  });

  const floorPressLog = (date: string, sets: LoggedSet[]) => ({
    date,
    sessionTitle: 'Floor Press day',
    exercises: [{ name: 'Floor Press', exerciseIndex: 0, sets }],
    durationMin: null,
    notes: null,
  });

  it('round-trips the two-set Floor Press fixture with null estimates', () => {
    const log = logWorkoutSession(
      db,
      floorPressLog(TODAY, [
        { setIndex: 0, reps: 20, kg: 0, equipment: set1Equipment() },
        { setIndex: 1, reps: 17, kg: 0, equipment: set2Equipment() },
      ]),
    );

    const sets = log.exercises[0]?.sets ?? [];
    expect(sets).toHaveLength(2);
    expect(sets[0]).toMatchObject({
      setIndex: 0,
      reps: 20,
      kg: 0,
      meanForceN: null,
      volumeJ: null,
      equipment: { stack: [{ equipmentId: white.id, doubled: false }] },
    });
    expect(sets[1]).toMatchObject({
      setIndex: 1,
      reps: 17,
      kg: 0,
      meanForceN: null,
      volumeJ: null,
    });
    // neither band inherits the other's configuration
    expect(sets[1]?.equipment?.stack).toEqual([
      {
        equipmentId: white.id,
        doubled: true,
        orientation: 'longways',
        attachment: 'door_anchor',
        spacers: 2,
      },
      {
        equipmentId: yellow.id,
        doubled: true,
        orientation: 'longways',
        attachment: 'door_anchor',
        spacers: 2,
      },
    ]);
    expect(sets[0]?.cadence).toBeNull();
  });

  it('compares set 2 only against an identical set 2, never set 1 or loose history', async () => {
    // only set 1 exists today — set 2 has not been logged yet
    logWorkoutSession(
      db,
      floorPressLog(TODAY, [{ setIndex: 0, reps: 20, kg: 0, equipment: set1Equipment() }]),
    );

    // set 1's stored setup, asked for as set 2's stack, is a mismatch — and
    // the report names the fields that differ
    const againstSet1 = await trpcQuery<ComparableSetsView>(app, 'workouts.comparable', {
      name: 'Floor Press',
      setIndex: 0,
      equipment: set2Equipment(),
    });
    expect(againstSet1.matches).toEqual([]);
    expect(againstSet1.none?.differingFields).toEqual(expect.arrayContaining(['stack', 'doubled']));
    expect(againstSet1.none?.candidate?.date).toBe(TODAY);

    // no earlier set 2 yet: a setIndex 1 read is empty, never set 1
    const beforeEarlier = await trpcQuery<ComparableSetsView>(app, 'workouts.comparable', {
      name: 'Floor Press',
      setIndex: 1,
      equipment: { ...set2Equipment(), romMm: 250 },
    });
    expect(beforeEarlier.matches).toEqual([]);
    expect(beforeEarlier.none?.candidate).toBeNull();

    // an earlier identical set 2 on another date is comparable
    const earlierDate = addDays(TODAY, -7);
    const earlier = logWorkoutSession(
      db,
      floorPressLog(earlierDate, [
        { setIndex: 1, reps: 17, kg: 0, equipment: { ...set2Equipment(), romMm: 250 } },
      ]),
    );
    const matched = await trpcQuery<ComparableSetsView>(app, 'workouts.comparable', {
      name: 'Floor Press',
      setIndex: 1,
      equipment: { ...set2Equipment(), romMm: 250 },
    });
    expect(matched.none).toBeNull();
    expect(matched.matches).toEqual([
      {
        date: earlierDate,
        reps: 17,
        rir: null,
        rpe: null,
        logId: earlier.id,
        setIndex: 1,
        equipment: { ...set2Equipment(), romMm: 250 },
      },
    ]);
  });

  it('excludes the log just written from its own comparable history', async () => {
    // a cold DB with two logs of the same set-2 setup: one 7 days back, one
    // today. Today's own set is not history — the writer names its own log.
    const setup = { ...set2Equipment(), romMm: 250 };
    const olderDate = addDays(TODAY, -7);
    const older = logWorkoutSession(
      db,
      floorPressLog(olderDate, [{ setIndex: 1, reps: 17, kg: 0, equipment: setup }]),
    );
    const newer = logWorkoutSession(
      db,
      floorPressLog(TODAY, [
        { setIndex: 0, reps: 20, kg: 0, equipment: set1Equipment() },
        { setIndex: 1, reps: 16, kg: 0, equipment: setup },
      ]),
    );

    // documented behaviour without the exclusion: every stored log answers,
    // newest first, so the set just written is the first "match"
    const both = await trpcQuery<ComparableSetsView>(app, 'workouts.comparable', {
      name: 'Floor Press',
      setIndex: 1,
      equipment: setup,
    });
    expect(both.matches.map((match) => match.logId)).toEqual([newer.id, older.id]);
    expect(both.matches[0]?.date).toBe(TODAY);
    expect(both.matches[1]?.date).toBe(olderDate);

    // with excludeLogId the same read is history only
    const history = await trpcQuery<ComparableSetsView>(app, 'workouts.comparable', {
      name: 'Floor Press',
      setIndex: 1,
      equipment: setup,
      excludeLogId: newer.id,
    });
    expect(history.none).toBeNull();
    expect(history.matches).toEqual([
      {
        date: olderDate,
        reps: 17,
        rir: null,
        rpe: null,
        logId: older.id,
        setIndex: 1,
        equipment: setup,
      },
    ]);

    // the excluded log is not even a mismatch candidate: set index 0 exists
    // only in today's log, so a different setup asked for it names nothing
    const otherSetup = { ...set2Equipment(), romMm: 300 };
    const withoutExclusion = await trpcQuery<ComparableSetsView>(app, 'workouts.comparable', {
      name: 'Floor Press',
      setIndex: 0,
      equipment: otherSetup,
    });
    expect(withoutExclusion.none?.candidate?.logId).toBe(newer.id);
    const excludingCandidate = await trpcQuery<ComparableSetsView>(app, 'workouts.comparable', {
      name: 'Floor Press',
      setIndex: 0,
      equipment: otherSetup,
      excludeLogId: newer.id,
    });
    expect(excludingCandidate.matches).toEqual([]);
    expect(excludingCandidate.none?.candidate).toBeNull();
    expect(excludingCandidate.none?.message).toContain('nothing to compare');
  });

  it('reads old P18/v1 payloads unchanged and keeps their estimate', async () => {
    // a live P18 row: the item carries only {equipmentId,doubled}, ROM is
    // present, and the snapshot was computed at log time
    const stored: LoggedSet = {
      setIndex: 0,
      reps: 10,
      kg: 0,
      equipment: { romMm: 300, stack: [{ equipmentId: white.id, doubled: true }] },
      meanForceN: 123.45,
      volumeJ: 370.35,
    };
    db.insert(workoutLogs)
      .values({
        date: TODAY,
        sessionTitle: 'Legacy P18 day',
        exercises: [{ name: 'Floor Press', exerciseId: null, sets: [stored] }],
      })
      .run();

    const logs = await trpcQuery<WorkoutLogView[]>(app, 'workouts.logs', { limit: 5 });
    expect(logs[0]?.exercises[0]?.sets[0]).toMatchObject({
      equipment: { romMm: 300, stack: [{ equipmentId: white.id, doubled: true }] },
      meanForceN: 123.45,
      volumeJ: 370.35,
    });

    const stats = await trpcQuery<{
      bandVolume: Array<{
        exercise: string;
        points: Array<{ date: string; volumeJ: number | null }>;
      }>;
    }>(app, 'workouts.stats', { days: 90 });
    expect(stats.bandVolume[0]?.points).toEqual([{ date: TODAY, volumeJ: 370.35 }]);
  });

  it('a reps-only edit preserves the stack, ROM, RIR, cadence and work-per-rep math', () => {
    const plan = pushWorkoutPlan(
      db,
      {
        name: 'Per-set block',
        startDate: TODAY,
        weeks: [
          {
            sessions: [
              {
                title: 'Floor Press day',
                dayOffset: 0,
                exercises: [{ name: 'Floor Press', sets: 1, repTarget: '15-20' }],
              },
            ],
          },
        ],
        rationale: 'synthetic reps-edit fixture',
      },
      'coach',
    ).plan;

    const logged = logWorkoutSession(db, {
      date: TODAY,
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 0,
      sessionTitle: 'Floor Press day',
      exercises: [
        {
          name: 'Floor Press',
          exerciseIndex: 0,
          sets: [
            {
              setIndex: 0,
              reps: 20,
              kg: 0,
              rir: 2,
              cadence: { downS: 3, pauseS: null, upS: 1 },
              equipment: { romMm: 300, stack: [{ equipmentId: white.id, doubled: true }] },
            },
          ],
        },
      ],
    });
    const before = logged.exercises[0]?.sets[0];
    expect(before?.rir).toBe(2);
    expect(before?.cadence).toEqual({ downS: 3, pauseS: null, upS: 1 });
    expect(before?.volumeJ).not.toBeNull();

    const edited = logWorkoutReps(db, {
      date: TODAY,
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 0,
      repsEdits: [{ exerciseIndex: 0, setIndex: 0, reps: 22, expectedReps: 20 }],
    });
    const after = edited.exercises[0]?.sets[0];
    expect(after?.equipment).toEqual(before?.equipment);
    expect(after?.rir).toBe(2);
    expect(after?.cadence).toEqual({ downS: 3, pauseS: null, upS: 1 });
    expect(after?.reps).toBe(22);
    expect(after?.volumeJ).toBeCloseTo((before?.meanForceN as number) * 0.3 * 22, 6);
  });
});

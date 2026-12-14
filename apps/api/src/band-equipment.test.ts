// P18 band-equipment integration tests (tRPC tier): the equipment CRUD
// with picker order, the worked example (doubled 15–35 kg band, 300 mm ROM,
// 10 reps hand-checked against the linear model + Simpson), the snapshot
// rule (a spec edit never rewrites logged volume), the honest fences
// (band sets out of the PR math, their own volume series in), the
// underspecified refusal (no volume stored), and the one-kind-of-load
// validation.

import { LoggedSetSchema } from '@healthforge/shared/schemas';
import { addDays, NEWTONS_PER_KG, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { workoutLogs } from './db/schema';
import { logWorkoutSession } from './features/workouts/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

interface TrpcEnvelope<T> {
  result: { data: T };
}

const TODAY = todayKey();

async function trpcQuery<T>(app: Hono, path: string, input?: unknown): Promise<T> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.request(`/trpc/${path}${qs}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

async function trpcMutate<T>(app: Hono, path: string, input: unknown): Promise<T> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(await res.text());
  }
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

async function expectTrpcError(app: Hono, path: string, input: unknown): Promise<string> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(res.ok).toBe(false);
  const body = (await res.json()) as { error?: { message?: string } };
  return body.error?.message ?? '';
}

// the research example: a band printed "15–35 kg", 1000 mm at rest,
// 2500 mm at max elongation
const HEAVY_BAND = {
  label: 'heavy band',
  kind: 'band',
  bandSpec: {
    minForceN: 15 * NEWTONS_PER_KG,
    maxForceN: 35 * NEWTONS_PER_KG,
    restLengthMm: 1_000,
    maxElongationMm: 2_500,
  },
};
const LIGHT_BAND = {
  label: 'light band',
  kind: 'band',
  bandSpec: {
    minForceN: 2.5 * NEWTONS_PER_KG,
    maxForceN: 8 * NEWTONS_PER_KG,
    restLengthMm: 1_200,
    maxElongationMm: 3_010,
  },
};

/** A minimal active plan whose week-0 session-0 the re-save tests can log against. */
async function trpcPushPlan(app: Hono): Promise<{ plan: { id: number } }> {
  return trpcMutate<{ plan: { id: number } }>(app, 'workouts.push', {
    name: 'band verify block',
    startDate: TODAY,
    weeks: [
      {
        label: 'Week 1',
        sessions: [
          {
            title: 'Push day',
            dayOffset: 0,
            exercises: [{ name: 'Band Pushdown', sets: 1, repTarget: '10' }],
          },
        ],
      },
    ],
    rationale: 'band snapshot re-save verify',
  });
}

describe('P18 band equipment (tRPC)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db);
  });

  it('equipment CRUD: bands list first, sorted by minimum force then label', async () => {
    const heavy = await trpcMutate<{ id: number; label: string }>(
      app,
      'equipment.create',
      HEAVY_BAND,
    );
    const light = await trpcMutate<{ id: number }>(app, 'equipment.create', LIGHT_BAND);
    const rack = await trpcMutate<{ id: number }>(app, 'equipment.create', {
      label: 'squat rack',
      kind: 'free_weight',
    });

    const list = await trpcQuery<Array<{ id: number; label: string }>>(app, 'equipment.list');
    // the spec's scenario: the light band lists before the heavy one. The
    // seeded inventory rows are present too, so compare the rows this test
    // created (spec'd bands first, then non-bands).
    const created = list.filter((entry) => [light.id, heavy.id, rack.id].includes(entry.id));
    expect(created.map((e) => e.id)).toEqual([light.id, heavy.id, rack.id]);
    expect(list[0]?.label).toBe('light band');

    // update, snapshot-safe by design (log-time values never recomputed)
    const updated = await trpcMutate<{ label: string }>(app, 'equipment.update', {
      id: heavy.id,
      bandSpec: { ...HEAVY_BAND.bandSpec, maxForceN: 36 * NEWTONS_PER_KG },
    });
    expect(updated.label).toBe('heavy band');

    // a band cannot lose its spec; a non-band cannot gain one
    const noClear = await expectTrpcError(app, 'equipment.update', {
      id: heavy.id,
      bandSpec: null,
    });
    expect(noClear).toContain('keeps a force spec');
    const noKindSpec = await expectTrpcError(app, 'equipment.update', {
      id: rack.id,
      bandSpec: HEAVY_BAND.bandSpec,
    });
    expect(noKindSpec).toContain('only bands carry');

    const gone = await trpcMutate<{ deletedId: number }>(app, 'equipment.delete', {
      id: rack.id,
    });
    expect(gone.deletedId).toBe(rack.id);
  });

  it('worked example: doubled 15–35 kg band, 300 mm ROM, 10 reps — snapshot hand-check', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);

    const log = await logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Band day',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 10,
              kg: 0,
              equipment: {
                romMm: 300,
                stack: [{ equipmentId: heavy.id, doubled: true }],
              },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });

    // F(e) = 147.09975 + 196.133·e/1500 N over the first 300 mm;
    // mean F = (F(0)+F(300))/2 = 166.71305 N, doubled = 333.4261 N.
    // volume/reps = 333.4261 × 0.3 m = 100.02783 J; ×10 reps = 1000.2783 J
    const set = log.exercises[0]?.sets[0];
    expect(set?.meanForceN).toBeCloseTo(333.4261, 3);
    expect(set?.volumeJ).toBeCloseTo(1_000.278_3, 3);
  });

  it('snapshot rule: editing the band spec leaves logged volume untouched', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);
    const first = await logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Band day',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 10,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });
    const before = first.exercises[0]?.sets[0]?.volumeJ;
    expect(before).toBeCloseTo(1_000.278_3, 3);

    // the owner corrects the spec after logging
    await trpcMutate(app, 'equipment.update', {
      id: heavy.id,
      bandSpec: { ...HEAVY_BAND.bandSpec, maxForceN: 45 * NEWTONS_PER_KG },
    });

    // the stored snapshot is unchanged — only future sets use the new spec
    const reread = await trpcQuery<
      Array<{ exercises: Array<{ sets: Array<{ volumeJ: number | null }> }> }>
    >(app, 'workouts.logs', { limit: 10 });
    expect(reread[0]?.exercises[0]?.sets[0]?.volumeJ).toBeCloseTo(before as number, 9);

    // and the next log with the same stack uses the corrected spec
    const second = await logWorkoutSession(db, {
      date: addDays(TODAY, 1),
      sessionTitle: 'Band day 2',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 10,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });
    const after = second.exercises[0]?.sets[0]?.volumeJ;
    expect(after).toBeGreaterThan(before as number);
  });

  it('snapshot rule on re-save: posting the identical session after a spec edit never rewrites volume', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);
    // a planned session — the replace path the web's re-save always takes
    const { plan } = await trpcPushPlan(app);
    const payload = {
      date: TODAY,
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 0,
      sessionTitle: 'Push day',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 10,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    } as unknown as Parameters<typeof logWorkoutSession>[1];

    const first = await logWorkoutSession(db, payload);
    const before = first.exercises[0]?.sets[0]?.volumeJ;
    expect(before).toBeCloseTo(1_000.278_3, 3);

    // the owner corrects the spec, then the web re-posts the same session
    // (a note fix re-sends the whole payload)
    await trpcMutate(app, 'equipment.update', {
      id: heavy.id,
      bandSpec: { ...HEAVY_BAND.bandSpec, maxForceN: 45 * NEWTONS_PER_KG },
    });
    const resaved = await logWorkoutSession(db, { ...payload, notes: 'typo fix' });

    // unchanged stack + ROM + reps → the stored snapshot is byte-identical
    expect(resaved.exercises[0]?.sets[0]?.volumeJ).toBeCloseTo(before as number, 9);
    expect(resaved.exercises[0]?.sets[0]?.meanForceN).toBeCloseTo(
      first.exercises[0]?.sets[0]?.meanForceN as number,
      9,
    );
    expect(db.$client.prepare('SELECT COUNT(*) AS c FROM workout_logs').get()).toMatchObject({
      c: 1,
    });

    // but a *changed* set on the same re-save re-snapshots against the new spec
    const changed = {
      ...payload,
      notes: 'rep correction',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
          ],
        },
      ],
    } as unknown as Parameters<typeof logWorkoutSession>[1];
    const corrected = await logWorkoutSession(db, changed);
    expect(corrected.exercises[0]?.sets[0]?.volumeJ).toBeGreaterThan(before as number);
  });

  it('honest fences: band sets stay out of the weight leaderboard, get their own series', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);
    // push a plan so the log needs a real session — or a free log works too
    await logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Mixed day',
      exercises: [
        {
          name: 'Barbell Bench Press',
          exerciseId: 1,
          sets: [{ reps: 10, kg: 60, rpe: 8 }],
        },
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 10,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: false }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });

    const stats = await trpcQuery<{
      volumeByMuscleGroup: Array<{
        group: string;
        family: string;
        volumeKg: number;
        setCount: number;
      }>;
      volumeByFamily: Array<{ family: string; volumeKg: number; setCount: number }>;
      repMaxes: Array<{
        exercise: string;
        bestE1rm: number | null;
        bestKg: number | null;
        points: Array<{ date: string; e1rm: number | null; kg: number; reps: number }>;
      }>;
      bandVolume: Array<{
        exercise: string;
        points: Array<{ date: string; volumeJ: number | null }>;
      }>;
    }>(app, 'workouts.stats', { days: 90 });

    // the bench set is the only weight work: 10×60 = 600 kg chest tonnage
    const chest = stats.volumeByMuscleGroup.find((v) => v.group === 'chest');
    expect(chest?.volumeKg).toBe(600);
    expect(chest?.setCount).toBe(1);
    expect(chest?.family).toBe('chest');
    expect(stats.volumeByFamily.find((v) => v.family === 'chest')?.volumeKg).toBe(600);

    // no band exercise in the PR series at all
    expect(stats.repMaxes.find((s) => s.exercise === 'Band Pushdown')).toBeUndefined();

    // the band series carries both sets' volume, one point per date:
    // doubled set 10 reps = 1000.2783 J; single-set 12 reps = 600.1669 J;
    // one date point: Σ = 1600.4452 J
    const band = stats.bandVolume.find((s) => s.exercise === 'Band Pushdown');
    expect(band?.points).toHaveLength(1);
    expect(band?.points[0]?.volumeJ).toBeCloseTo(1_600.445_2, 3);
  });

  it('underspecified stack: no volume stored (null, not zero)', async () => {
    await trpcMutate(app, 'equipment.create', {
      label: 'spec-less band',
      kind: 'free_weight', // not a band: no force spec by kind
    });
    const badRef = 99; // no such row
    const log = await logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Band day',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 10,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: badRef, doubled: false }] },
            },
            {
              reps: 10,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: 1, doubled: false }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });
    // both sets stored no volume — the basis is missing, not zero
    const sets = log.exercises[0]?.sets ?? [];
    expect(sets[0]?.volumeJ).toBeNull();
    expect(sets[0]?.meanForceN).toBeNull();
    expect(sets[1]?.volumeJ).toBeNull();

    // and the stats report the day's band volume as basis-missing (null)
    const stats = await trpcQuery<{
      bandVolume: Array<{
        exercise: string;
        points: Array<{ date: string; volumeJ: number | null }>;
      }>;
    }>(app, 'workouts.stats', { days: 90 });
    const band = stats.bandVolume.find((s) => s.exercise === 'Band Pushdown');
    expect(band?.points[0]?.volumeJ).toBeNull();
  });

  it('a set is one kind of load: weight + band stack refused at the boundary', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);
    const err = await expectTrpcError(app, 'workouts.log', {
      date: TODAY,
      sessionTitle: 'Ambiguous day',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 10,
              kg: 20,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });
    expect(err).toContain('one kind of load');
  });

  it('a 0-rep band set stores honest zero volume and the row re-validates (F4)', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);
    const log = await logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Missed band day',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 0,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });
    // the basis exists and the set was a miss: zero work, mean force real
    const set = log.exercises[0]?.sets[0];
    expect(set?.volumeJ).toBe(0);
    expect(set?.meanForceN).toBeCloseTo(333.4261, 3);
    // the stored row parses through the schema the reader uses (F4's point)
    expect(LoggedSetSchema.safeParse(set).success).toBe(true);
  });

  it('weight sets strip client-sent snapshot fields (F7)', async () => {
    const log = await logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Sneaky day',
      exercises: [
        {
          name: 'Barbell Bench Press',
          exerciseId: 1,
          sets: [
            // a client cannot smuggle snapshot fields onto a weight set
            { reps: 10, kg: 60, rpe: 8, volumeJ: 9_999, meanForceN: 123 },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });
    const set = log.exercises[0]?.sets[0];
    expect(set?.volumeJ).toBeUndefined();
    expect(set?.meanForceN).toBeUndefined();
  });

  // ---- the equipment card's USED BY column ----
  //
  // The card rendered "0 sets" for every band on production data while the
  // logs named those bands 10 and 18 times: a count that reads prescription
  // (or a clipped window) is the wrong question. These pin the answer that
  // the page shows: logged set entries carrying the row, once per set, across
  // every log.

  it('counts a band’s logged sets across logs: two logs read 2, not 3 and not 0', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);
    const never = await trpcMutate<{ id: number }>(app, 'equipment.create', LIGHT_BAND);
    // a plan is open, and its prescription carries no equipment stack at all —
    // usage is history, so the plan's existence must not move the count
    const { plan } = await trpcPushPlan(app);

    await logWorkoutSession(db, {
      date: TODAY,
      planId: plan.id,
      weekIndex: 0,
      sessionIndex: 0,
      sessionTitle: 'Push day',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 10,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: false }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });
    // a second, free-standing log on the same day (no plan ref, so it appends)
    // with the band DOUBLED — two copies of the band, still one set of history
    await logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Push day, evening',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 8,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: heavy.id, doubled: true }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });

    const usage = await trpcQuery<Array<{ equipmentId: number; sets: number }>>(
      app,
      'equipment.usage',
    );
    expect(usage.find((row) => row.equipmentId === heavy.id)?.sets).toBe(2);
    // a row nobody logged has no usage row at all — not a zero pretending to be a fact
    expect(usage.find((row) => row.equipmentId === never.id)).toBeUndefined();
  });

  it('counts a set once even when its stored stack names the same row twice', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);
    // Write the log row directly: the schema refuses a repeated equipmentId on
    // one stack, and the count must not lean on that fence to stay right.
    db.insert(workoutLogs)
      .values({
        date: TODAY,
        sessionTitle: 'Hand-written log',
        exercises: [
          {
            name: 'Band Pushdown',
            sets: [
              {
                reps: 10,
                kg: 0,
                equipment: {
                  romMm: 300,
                  stack: [
                    { equipmentId: heavy.id, doubled: false },
                    { equipmentId: heavy.id, doubled: true },
                  ],
                },
              },
            ],
          },
        ],
      })
      .run();

    const usage = await trpcQuery<Array<{ equipmentId: number; sets: number }>>(
      app,
      'equipment.usage',
    );
    expect(usage.find((row) => row.equipmentId === heavy.id)?.sets).toBe(1);
  });
});

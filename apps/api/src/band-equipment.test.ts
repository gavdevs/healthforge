// P18 band-equipment integration tests (tRPC tier): the equipment CRUD with
// picker order, a logged band set's stored force interval surviving a later
// equipment edit, and the equipment card's USED BY count.
//
// W12 retired the archive's write path (`workouts.log` / `logWorkoutSession`) and
// the P18 `meanForceN`/`volumeJ` snapshot with it: a band set's load is the v2
// model's interval on the session tree now (`workouts.sets.upsert` → force_lo_n /
// force_hi_n / work_j), and `equipment.bandForce` is the live read of the same
// model. The snapshot rule is unchanged, so it is pinned here on the live path.

import { addDays, NEWTONS_PER_KG, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { insertArchiveLog } from './db/archive-fixture';
import { createDb, type Db, migrateDb } from './db/client';
import { closeSession, openSession, sessionView, upsertSet } from './features/workouts/sessions';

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

/** A minimal active plan whose week-0 session-0 a log can fulfil. */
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

/** One calibrated seeded band — the model needs C, λ and a rest length. */
function seededBand(db: Db): { id: number; label: string } {
  const rows = db.$client
    .prepare(
      `SELECT id, label FROM equipment
       WHERE kind = 'band' AND stiffness_lbf IS NOT NULL AND lambda_hi IS NOT NULL
         AND lambda_lo IS NOT NULL AND length_in IS NOT NULL
       ORDER BY id LIMIT 1`,
    )
    .all() as Array<{ id: number; label: string }>;
  const band = rows[0];
  if (band === undefined) throw new Error('no calibrated seeded band');
  return band;
}

interface StoredInterval {
  loN: number | null;
  hiN: number | null;
  workJ: number | null;
  method: string | null;
  basis: string | null;
}

/** The stored interval of one set, read back through the tree's own view. */
function storedInterval(db: Db, ref: string): StoredInterval {
  const view = sessionView(db, ref);
  const force = view?.exercises[0]?.sets[0]?.force;
  if (force === undefined || force === null) throw new Error('the set stored no force view');
  return force;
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

  it('a logged band set keeps its stored interval when the equipment is edited afterwards', async () => {
    const band = seededBand(db);
    const ref = 'bandsnapshot0000000000000000000aa';
    openSession(db, {
      ref,
      date: TODAY,
      title: 'Band day',
      exercises: [{ position: 0, name: 'Band Pushdown', targetSets: 1 }],
    });
    const written = upsertSet(db, {
      ref,
      exercise: { position: 0, name: 'Band Pushdown' },
      position: 0,
      state: 'logged',
      reps: 10,
      romMm: 300,
      setup: { doubled: true },
      bands: [{ equipmentId: band.id }],
    });
    const stored = storedInterval(db, ref);
    // the model ran: a real interval with its basis, and the set's work is the
    // whole set (reps included), never a per-rep number the caller multiplies
    expect(stored.basis).toBe('complete');
    expect(stored.method).toBe('neo_hookean_v1');
    expect(stored.loN).toBeGreaterThan(0);
    expect(stored.hiN).toBeGreaterThan(stored.loN as number);
    expect(stored.workJ).toBeGreaterThan(0);
    await closeSession(db, { ref, version: written.version, feltRpe: 7 });

    // the owner corrects the band's spec afterwards — history is a snapshot
    await trpcMutate(app, 'equipment.update', {
      id: band.id,
      bandSpec: { ...HEAVY_BAND.bandSpec, maxForceN: 45 * NEWTONS_PER_KG },
    });
    expect(storedInterval(db, ref)).toEqual(stored);

    // the live model read still answers for the same stack (the spec edit is not
    // a calibration edit, so the v2 curve is unchanged — and the read is its own
    // surface, never a rewrite of the set)
    const read = await trpcQuery<{ stackForceTopLbf: number | null }>(app, 'equipment.bandForce', {
      stack: [{ equipmentId: band.id, doubled: true }],
      romIn: 11.8,
    });
    expect(read.stackForceTopLbf).toBeGreaterThan(0);
  });

  // ---- the equipment card's USED BY column ----
  //
  // The card rendered "0 sets" for every band on production data while the
  // logs named those bands 10 and 18 times: a count that reads prescription
  // (or a clipped window) is the wrong question. These pin the answer that
  // the page shows: logged set entries carrying the row, once per set, across
  // every log — tree and archive, a migrated row counted once.

  it('counts a band’s logged sets across logs: two logs read 2, not 3 and not 0', async () => {
    const heavy = await trpcMutate<{ id: number }>(app, 'equipment.create', HEAVY_BAND);
    const never = await trpcMutate<{ id: number }>(app, 'equipment.create', LIGHT_BAND);
    // a plan is open, and its prescription carries no equipment stack at all —
    // usage is history, so the plan's existence must not move the count
    const { plan } = await trpcPushPlan(app);

    insertArchiveLog(db, {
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
    insertArchiveLog(db, {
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
    // Write the row directly: the schema refuses a repeated equipmentId on one
    // stack, and the count must not lean on that fence to stay right.
    insertArchiveLog(db, {
      date: addDays(TODAY, -1),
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
      durationMin: null,
      notes: null,
    });

    const usage = await trpcQuery<Array<{ equipmentId: number; sets: number }>>(
      app,
      'equipment.usage',
    );
    expect(usage.find((row) => row.equipmentId === heavy.id)?.sets).toBe(1);
  });
});

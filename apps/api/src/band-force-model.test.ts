// Band force model v2 (docs/research/band-force-model.md) at the data and API
// tiers: migration 0016 calibrates the five seeded bands from their published
// ratings, `equipment.list`/`forceList` carry the model, and `equipment.bandForce`
// returns force at a range of motion — imperial, estimated, and refusing to
// extrapolate past the manual's 3× limit.
//
// The maths itself (all 127 published ladder rows, additivity, doubling,
// monotonicity) is pinned in packages/shared/src/utils/bandForce.test.ts; this
// file pins what the database and the wire do with it.

import type { BandForceRead, EquipmentForceView, EquipmentView } from '@healthforge/shared/schemas';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { logWorkoutSession } from './features/workouts/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

interface TrpcEnvelope<T> {
  result: { data: T };
}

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
  if (!res.ok) throw new Error(await res.text());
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

/** A refused *query*: tRPC keeps reads on GET, so the error arrives there. */
async function expectTrpcQueryError(app: Hono, path: string, input: unknown): Promise<string> {
  const res = await app.request(`/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`);
  expect(res.ok).toBe(false);
  const body = (await res.json()) as { error?: { message?: string } };
  return body.error?.message ?? '';
}

interface SeededBandRow {
  id: number;
  label: string;
  rated_lbf_min: number | null;
  rated_lbf_max: number | null;
  stiffness_lbf: number | null;
  lambda_hi: number | null;
  lambda_lo: number | null;
  lambda_lo_basis: string | null;
  force_model: string | null;
  notes: string | null;
}

function seededBands(db: Db): SeededBandRow[] {
  return db.$client
    .prepare('SELECT * FROM equipment WHERE kind = ? ORDER BY id')
    .all('band') as SeededBandRow[];
}

function bandRow(db: Db, label: string): SeededBandRow {
  const row = seededBands(db).find((candidate) => candidate.label === label);
  if (row === undefined) throw new Error(`no seeded band ${label}`);
  return row;
}

describe('band force model v2 — migration and reads', () => {
  let db: Db;
  let app: Hono;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db);
  });

  it('migration 0016 calibrates every published band from its rating', () => {
    const bands = seededBands(db);
    expect(bands).toHaveLength(5);

    for (const row of bands) {
      // C = rated max / f(3.0) = rated max / (3 − 1/9)
      const expected = (row.rated_lbf_max as number) / (3 - 1 / 9);
      expect(row.stiffness_lbf).toBeCloseTo(expected, 9);
      expect(row.lambda_hi).toBe(3);
      expect(row.lambda_lo).toBeCloseTo(1.765_328_9, 6);
      expect(row.lambda_lo_basis).toBe('ratio_half_force');
      expect(row.force_model).toBe('neo_hookean_v1');
      // the notes line the equipment card shows: the model replaces the stale
      // "volume stays unavailable" claim, and names the rating it came from
      expect(row.notes).toContain('model estimate from the published');
      expect(row.notes).toContain(`${row.rated_lbf_min}–${row.rated_lbf_max} lbf rating`);
      expect(row.notes).not.toContain('stays unavailable');
    }

    // the published ladder's own shape: every band's range is exactly 2:1
    for (const row of bands) {
      expect(row.rated_lbf_min).toBe((row.rated_lbf_max as number) / 2);
    }
    // White: 20–40 lbf → C = 13.846153…
    expect(bandRow(db, 'White 38 in band').stiffness_lbf).toBeCloseTo(13.846_153_8, 6);
    // Heavy Green: 80–160 lbf → C = 55.384615…
    expect(bandRow(db, 'Heavy Green 38 in band').stiffness_lbf).toBeCloseTo(55.384_615_4, 6);
  });

  it('leaves a band with no published rating unmodelled, not guessed', async () => {
    const hand = await trpcMutate<EquipmentView>(app, 'equipment.create', {
      label: 'hand-typed band',
      kind: 'band',
      bandSpec: {
        minForceN: 100,
        maxForceN: 200,
        restLengthMm: 1_000,
        maxElongationMm: 2_500,
      },
    });
    expect(hand.stiffnessLbf).toBeNull();
    expect(hand.lambdaHi).toBeNull();
    expect(hand.lambdaLo).toBeNull();
    expect(hand.forceModel).toBeNull();

    const list = await trpcQuery<EquipmentForceView[]>(app, 'equipment.forceList');
    const row = list.find((item) => item.equipmentId === hand.id);
    expect(row?.forceRangeLbf).toBeNull();
  });

  it('equipment.list carries the model fields; platforms carry none', async () => {
    const list = await trpcQuery<EquipmentView[]>(app, 'equipment.list');
    const white = list.find((row) => row.label === 'White 38 in band');
    expect(white).toMatchObject({
      kind: 'band',
      ratedLbfMin: 20,
      ratedLbfMax: 40,
      stiffnessLbf: expect.closeTo(13.846_153_8, 6),
      lambdaHi: 3,
      lambdaLo: expect.closeTo(1.765_328_9, 6),
      lambdaLoBasis: 'ratio_half_force',
      forceModel: 'neo_hookean_v1',
    });
    const plate = list.find((row) => row.label === 'CyberPlate');
    expect(plate?.stiffnessLbf).toBeNull();
    expect(plate?.forceModel).toBeNull();
  });

  it('forceList reports each band’s modelled range — the published row', async () => {
    const list = await trpcQuery<EquipmentForceView[]>(app, 'equipment.forceList');
    for (const row of list.filter((item) => item.forceRangeLbf !== null)) {
      const view = list.find((item) => item.equipmentId === row.equipmentId);
      const published = await trpcQuery<EquipmentView[]>(app, 'equipment.list');
      const source = published.find((item) => item.id === view?.equipmentId);
      const range = row.forceRangeLbf as { minLbf: number; maxLbf: number };
      const min = source?.ratedLbfMin as number;
      const max = source?.ratedLbfMax as number;
      expect(Math.abs(range.minLbf - min) / min).toBeLessThan(0.01);
      expect(Math.abs(range.maxLbf - max) / max).toBeLessThan(0.01);
    }
    const white = list.find((item) => item.label === 'White 38 in band');
    expect(white?.forceRangeLbf).toEqual({ minLbf: 20, maxLbf: 40 });
    expect(white?.notes).toContain('no manufacturer force curve exists');
  });

  it('bandForce: a doubled White over a 20 in rep, hand-checked', async () => {
    const white = bandRow(db, 'White 38 in band');
    const read = await trpcQuery<BandForceRead>(app, 'equipment.bandForce', {
      stack: [{ equipmentId: white.id, doubled: true }],
      romIn: 20,
      reps: 10,
    });

    // λ sweeps 20/38 = 0.5263 wide from the 3× ceiling: 2.4737 → 3.0.
    // F(3) = 40 lbf (the published max), F(2.4737) = 31.988 lbf; doubled: 80 / 63.98
    expect(read.bands[0]).toMatchObject({
      label: 'White 38 in band',
      doubled: true,
      forceTopLbf: 80,
      forceBottomLbf: 63.98,
      lambdaTop: 3,
      lambdaBottom: 2.4737,
      lambdaLoBasis: 'ratio_half_force',
    });
    expect(read.stackForceTopLbf).toBe(80);
    expect(read.stackForceBottomLbf).toBe(63.98);
    // work = C·L0·[λ²/2 + 1/λ] over the stroke, × 2 for the doubling:
    // 720.5789 in·lbf per rep → mean 72.06 lbf → 14,411.58 in·lbf for 10 reps
    expect(read.workPerSetInLbf).toBeCloseTo(1_441.16, 2);
    expect(read.workTotalInLbf).toBeCloseTo(14_411.58, 2);
    expect(read.meanForceLbf).toBeCloseTo(72.06, 2);
    expect(read.estimated).toBe(true);
    expect(read.forceModel).toBe('neo_hookean_v1');
  });

  it('bandForce: a stack adds up, and reads higher at a shorter ROM', async () => {
    const white = bandRow(db, 'White 38 in band');
    const yellow = bandRow(db, 'Yellow 38 in band');
    const stack = [
      { equipmentId: white.id, doubled: false },
      { equipmentId: yellow.id, doubled: false },
    ];
    const read = await trpcQuery<BandForceRead>(app, 'equipment.bandForce', { stack, romIn: 20 });
    // White 40 + Yellow 20 at the ceiling; 31.99 + 15.99 at the bottom
    expect(read.stackForceTopLbf).toBe(60);
    expect(read.stackForceBottomLbf).toBe(47.98);
    expect(read.meanForceLbf).toBeCloseTo(54.04, 2);
    expect(read.reps).toBe(1);

    const short = await trpcQuery<BandForceRead>(app, 'equipment.bandForce', { stack, romIn: 10 });
    expect(short.stackForceBottomLbf).toBeGreaterThan(read.stackForceBottomLbf);
    expect(short.stackForceTopLbf).toBe(read.stackForceTopLbf);
  });

  it('bandForce: refuses a stretch past 3× rest, quoting the manual', async () => {
    const white = bandRow(db, 'White 38 in band');
    const message = await expectTrpcQueryError(app, 'equipment.bandForce', {
      stack: [{ equipmentId: white.id, doubled: false }],
      romIn: 20,
      topLambda: 3.4,
    });
    expect(message).toContain('3.400');
    expect(message).toContain('Never stretch a band more than 3x its original length');
    expect(message).toContain('will not extrapolate');
  });

  it('bandForce: names the gap instead of inventing a number', async () => {
    const plate = db.$client
      .prepare("SELECT id FROM equipment WHERE kind = 'platform' LIMIT 1")
      .get() as { id: number };
    const wholeBody = await trpcMutate<EquipmentView>(app, 'equipment.create', {
      label: 'bodyweight',
      kind: 'bodyweight',
    });

    const notABand = await expectTrpcQueryError(app, 'equipment.bandForce', {
      stack: [{ equipmentId: plate.id, doubled: false }],
      romIn: 20,
    });
    expect(notABand).toContain('not a band');

    const unknown = await expectTrpcQueryError(app, 'equipment.bandForce', {
      stack: [{ equipmentId: 9_999, doubled: false }],
      romIn: 20,
    });
    expect(unknown).toContain('equipment 9999 not found');

    expect(wholeBody.kind).toBe('bodyweight');
  });

  it('the v2 model does not backfill P18 volume — logged history stays as logged', async () => {
    // The seeded bands are calibrated for the force model but still carry no
    // P18 `bandSpec`, so a set logged against one stores no volume: the v2 read
    // is a separate surface, and no past set is rewritten.
    const white = bandRow(db, 'White 38 in band');
    const log = await logWorkoutSession(db, {
      date: '2026-12-13',
      sessionTitle: 'Band day',
      exercises: [
        {
          name: 'Band Pushdown',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 500, stack: [{ equipmentId: white.id, doubled: true }] },
            },
          ],
        },
      ],
      durationMin: null,
      notes: null,
    });
    expect(log.exercises[0]?.sets[0]?.volumeJ).toBeNull();
    expect(log.exercises[0]?.sets[0]?.meanForceN).toBeNull();
    // and the force read still answers, because the model does not depend on it
    const read = await trpcQuery<BandForceRead>(app, 'equipment.bandForce', {
      stack: [{ equipmentId: white.id, doubled: true }],
      romIn: 20,
    });
    expect(read.stackForceTopLbf).toBe(80);
  });

  it('is imperial end to end: lbf and in·lbf, never kg, mm or joules', async () => {
    const white = bandRow(db, 'White 38 in band');
    const read = await trpcQuery<BandForceRead>(app, 'equipment.bandForce', {
      stack: [{ equipmentId: white.id, doubled: false }],
      romIn: 20,
      reps: 5,
    });
    const keys = JSON.stringify(read).toLowerCase();
    expect(keys).not.toMatch(/kg|mm|joule|newton/);
    expect(read.note).toContain('lbf');
    expect(read.note).toContain('in·lbf');
    expect(read.note).toContain('ESTIMATE');
    expect(read.note).toContain('half-force ratio');
  });
});

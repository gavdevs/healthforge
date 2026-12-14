// P19 band-ladder integration tests (tRPC + service tier): the 31-rung
// owner ladder ties out against stackForceCurve, the current rung comes from
// the newest logged band set, equipment.ladder returns the same payload, a
// push naming an unowned rung is refused, and a free-text plan stores and
// renders exactly as before this change.

import type {
  ActiveWorkoutView,
  BandLadderView,
  BandSpec,
  EquipmentView,
} from '@healthforge/shared/schemas';
import {
  bandIdForLabel,
  LADDER_BANDS,
  LADDER_RUNGS,
  type LadderBandId,
  type LadderStep,
  NEWTONS_PER_LBF,
  ownerLadder,
  stackForceCurve,
  todayKey,
} from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { bandLadder } from './features/equipment/ladder';
import {
  createEquipment,
  deleteEquipment,
  listEquipment,
  updateEquipment,
} from './features/equipment/service';
import { logWorkoutSession } from './features/workouts/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const TODAY = todayKey();

/** 38 in at rest; 114 in (3× the vendor's limit) at maximum elongation. */
const REST_MM = 38 * 25.4;
const MAX_MM = 114 * 25.4;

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

/**
 * Measured synthetic curves whose forces stay strictly inside each band's
 * published range (1.1 × the published minimum to 0.9 × the maximum). These
 * are test fixtures, not seeded specs: the published rating is compared
 * with the computed force only through NEWTONS_PER_LBF.
 */
function measuredSpec(bandId: LadderBandId): BandSpec {
  const band = LADDER_BANDS.find((candidate) => candidate.id === bandId);
  if (band === undefined) throw new Error(`unknown band ${bandId}`);
  return {
    minForceN: band.lbfSingled[0] * 1.1 * NEWTONS_PER_LBF,
    maxForceN: band.lbfSingled[1] * 0.9 * NEWTONS_PER_LBF,
    restLengthMm: REST_MM,
    maxElongationMm: MAX_MM,
  };
}

/**
 * Main's migrations already seed the owner's five 38 in bands (labelled
 * "Orange 38 in band" … with the published rating and the v2 force model, but
 * no P18 measured curve). The ladder test uses those rows — the real kit,
 * recognised by label — and gives each one a measured synthetic curve, because
 * a rung's modelled force is only comparable to the published range through a
 * measured spec.
 */
function seedOwnerBands(db: Db): Map<LadderBandId, EquipmentView> {
  const byId = new Map<LadderBandId, EquipmentView>();
  for (const item of listEquipment(db)) {
    const bandId = item.kind === 'band' ? bandIdForLabel(item.label) : null;
    if (bandId === null) continue;
    byId.set(bandId, updateEquipment(db, { id: item.id, bandSpec: measuredSpec(bandId) }));
  }
  return byId;
}

function planWith(exercises: unknown[]) {
  return {
    name: 'ladder check',
    startDate: TODAY,
    weeks: [
      {
        label: 'Week 1',
        sessions: [{ title: 'Pull day', dayOffset: 0, exercises }],
      },
    ],
    rationale: 'P19 ladder verification',
  };
}

describe('the band ladder (API)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db);
  });

  it('ties out all 31 owner rungs against stackForceCurve', () => {
    const equipment = seedOwnerBands(db);
    const steps = ownerLadder([...equipment.keys()]);
    expect(steps).toHaveLength(31);

    const reach = MAX_MM - REST_MM;
    const rows: string[] = ['label\tpublished singled\tsingled lbf\tdoubled lbf'];
    for (const step of steps) {
      const { rung } = step;
      const members = rung.bands.map((bandId) => {
        const item = equipment.get(bandId);
        const band = item?.bandSpec;
        if (band == null) throw new Error(`no spec for ${bandId}`);
        return band;
      });
      const singledStack = members.map((band) => ({ band, doubled: false }));
      const doubledStack = members.map((band) => ({ band, doubled: true }));

      // every elongation between rest and the vendor's 3× limit stays inside
      // the published range, because each measured endpoint does
      for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
        const elongationMm = fraction * reach;
        const forceN = stackForceCurve(singledStack, elongationMm);
        const doubledN = stackForceCurve(doubledStack, elongationMm);
        expect(doubledN, `${rung.label} doubled at ${fraction}`).toBeCloseTo(forceN * 2, 10);
        expect(forceN / NEWTONS_PER_LBF, `${rung.label} at ${fraction}`).toBeGreaterThanOrEqual(
          rung.lbfSingled[0],
        );
        expect(forceN / NEWTONS_PER_LBF, `${rung.label} at ${fraction}`).toBeLessThanOrEqual(
          rung.lbfSingled[1],
        );
        expect(
          doubledN / NEWTONS_PER_LBF,
          `${rung.label} doubled at ${fraction}`,
        ).toBeGreaterThanOrEqual(rung.lbfDoubled[0]);
        expect(
          doubledN / NEWTONS_PER_LBF,
          `${rung.label} doubled at ${fraction}`,
        ).toBeLessThanOrEqual(rung.lbfDoubled[1]);
      }

      const forceLbf = stackForceCurve(singledStack, 0.5 * reach) / NEWTONS_PER_LBF;
      const doubledLbf = stackForceCurve(doubledStack, 0.5 * reach) / NEWTONS_PER_LBF;
      rows.push(
        `${rung.label}\t${rung.lbfSingled[0]}–${rung.lbfSingled[1]}\t${forceLbf.toFixed(2)}\t${doubledLbf.toFixed(2)}`,
      );
    }
    console.log(rows.join('\n'));
  });

  it('steps by the published increment: the next rung is a real step, never a lateral move', () => {
    // "next" is the adjacent rung of the published ordering, and the owner's
    // measured curves must not dilute that. The published chart overlaps
    // itself — Yellow + Orange (15–30 lbf) and White (20–40) share 10 lbf on a
    // 5 lbf step, and every rung's range is 5–20 lbf tall against steps of
    // 5–10 — so a bound on the raw range overlap cannot hold for the chart,
    // let alone the model. What must hold is the step itself: measured from the
    // bottom of the stroke, the next rung pulls at least one published
    // increment more than the current one, its top is higher too, and both
    // modelled ranges stay inside their published ranges. A model that leaked
    // (a doubled band priced as singled, a member dropped) shows up here as a
    // "next" that is not a step, or as a range outside the chart.
    const equipment = seedOwnerBands(db);
    const steps = ownerLadder([...equipment.keys()]);
    const reach = MAX_MM - REST_MM;
    const modelRange = (step: LadderStep): { min: number; max: number } => {
      const stack = step.rung.bands.map((bandId) => {
        const spec = equipment.get(bandId)?.bandSpec;
        if (spec == null) throw new Error(`no spec for ${bandId}`);
        return { band: spec, doubled: false };
      });
      return {
        min: stackForceCurve(stack, 0) / NEWTONS_PER_LBF,
        max: stackForceCurve(stack, reach) / NEWTONS_PER_LBF,
      };
    };

    let checked = 0;
    for (const [index, next] of steps.entries()) {
      const current = steps[index - 1];
      if (current === undefined) continue;
      const where = `${current.rung.label} → ${next.rung.label}`;
      const publishedStep = next.rung.lbfSingled[0] - current.rung.lbfSingled[0];
      expect(publishedStep, where).toBeGreaterThan(0);

      const here = modelRange(current);
      const ahead = modelRange(next);
      for (const [range, rung] of [
        [here, current.rung],
        [ahead, next.rung],
      ] as const) {
        expect(range.min, `${where}: ${rung.label} modelled floor`).toBeGreaterThanOrEqual(
          rung.lbfSingled[0],
        );
        expect(range.max, `${where}: ${rung.label} modelled ceiling`).toBeLessThanOrEqual(
          rung.lbfSingled[1],
        );
      }
      expect(
        ahead.min,
        `${where}: no ${publishedStep} lbf step at the bottom`,
      ).toBeGreaterThanOrEqual(here.min + publishedStep - 1e-9);
      expect(ahead.max, `${where}: no step at the top`).toBeGreaterThan(here.max);
      checked += 1;
    }
    expect(checked).toBe(steps.length - 1);
  });

  it('marks the current rung from the newest logged band set and names the next', async () => {
    const equipment = seedOwnerBands(db);
    expect(bandLadder(db).current).toBeNull();
    const white = equipment.get('white');
    const yellow = equipment.get('yellow');
    if (white === undefined || yellow === undefined) throw new Error('missing seed');
    await logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Band day',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: {
                romMm: 300,
                stack: [
                  { equipmentId: white.id, doubled: false },
                  { equipmentId: yellow.id, doubled: false },
                ],
              },
            },
          ],
        },
      ],
    });

    const view = bandLadder(db);
    expect(view.steps).toHaveLength(31);
    expect(view.current?.label).toBe('White + Yellow');
    expect(view.next?.label).toBe('White + Yellow + Orange');
    expect(view.previous?.label).toBe('White + Orange');
    expect(view.excludedRungs).toBe(127 - 31);
    expect(view.unmatchedBands).toEqual([]);
    expect(view.steps.filter((step) => step.current)).toHaveLength(1);

    // an explicit anchor is the what-if; the top rung has no next step
    const top = view.steps.at(-1);
    if (top === undefined) throw new Error('no top rung');
    const anchored = bandLadder(db, top.id);
    expect(anchored.current?.id).toBe(top.id);
    expect(anchored.next).toBeNull();
    expect(anchored.previous).not.toBeNull();

    // the tRPC surface returns the identical payload
    expect(await trpcQuery<BandLadderView>(app, 'equipment.ladder')).toEqual(view);
    expect(
      await trpcQuery<BandLadderView>(app, 'equipment.ladder', { fromStepId: top.id }),
    ).toEqual(anchored);
  });

  it('refuses a push naming an unowned rung and keeps free text byte-identical', async () => {
    seedOwnerBands(db);
    const blueKong = LADDER_RUNGS.find((rung) => rung.bands.includes('blue-kong'));
    if (blueKong === undefined) throw new Error('no Blue Kong rung');
    const refused = await expectTrpcError(
      app,
      'workouts.push',
      planWith([{ name: 'Band row', sets: 3, repTarget: '10', ladderStepId: blueKong.id }]),
    );
    expect(refused).toContain('Blue Kong');
    expect(refused).toContain('does not own');

    // an owned rung round-trips
    const whiteYellow = LADDER_RUNGS.find((rung) => rung.label === 'White + Yellow');
    if (whiteYellow === undefined) throw new Error('no White + Yellow rung');
    const pushed = await trpcMutate<{ plan: { weeks: unknown } }>(
      app,
      'workouts.push',
      planWith([{ name: 'Band row', sets: 3, repTarget: '10', ladderStepId: whiteYellow.id }]),
    );
    expect(pushed.plan.weeks).toMatchObject([
      { sessions: [{ exercises: [{ ladderStepId: whiteYellow.id }] }] },
    ]);

    // the free-text path: no rung, no new key, the same stored view
    const freeTextWeeks = [
      {
        label: 'Week 1',
        sessions: [
          {
            title: 'Pull day',
            dayOffset: 0,
            exercises: [
              {
                name: 'Band row',
                sets: 4,
                repTarget: '8-10',
                loadScheme: '2 reps in reserve',
                notes: 'leave one in the tank',
              },
            ],
          },
        ],
      },
    ];
    const pushedFree = await trpcMutate<{ plan: { id: number; weeks: unknown } }>(
      app,
      'workouts.push',
      {
        name: 'free text plan',
        startDate: TODAY,
        weeks: freeTextWeeks,
        rationale: 'the prose path stays untouched',
      },
    );
    expect(pushedFree.plan.weeks).toEqual(freeTextWeeks);
    const raw = db.$client
      .prepare('SELECT weeks FROM workout_plans WHERE id = ?')
      .get(pushedFree.plan.id) as { weeks: string };
    expect(raw.weeks).not.toContain('ladderStepId');
    expect(JSON.parse(raw.weeks)).toEqual(freeTextWeeks);

    const active = await trpcQuery<ActiveWorkoutView>(app, 'workouts.active');
    expect(active.sessions[0]?.exercises).toEqual(freeTextWeeks[0]?.sessions[0]?.exercises);
  });

  it('never offers a rung for a band the owner lacks and reports unmatched labels', () => {
    seedOwnerBands(db);
    createEquipment(db, {
      label: 'Mystery band',
      kind: 'band',
      bandSpec: measuredSpec('orange'),
    });
    const view = bandLadder(db);
    expect(view.steps.some((step) => step.bands.includes('black'))).toBe(false);
    expect(view.steps.some((step) => step.bands.includes('blue-kong'))).toBe(false);
    expect(view.unmatchedBands).toEqual(['Mystery band']);
    // the seeded kit is untouched: a mystery label adds exactly one band row
    expect(listEquipment(db).filter((item) => item.kind === 'band')).toHaveLength(5 + 1);
  });

  it('owns a labelled band row even when it has no force spec', () => {
    // a spec-less row cannot produce a force comparison, but it still makes
    // the colour owned as far as the ladder list goes. The migrated db seeds
    // the owner's five bands, so start from one colour to keep the assertion
    // about ownership rather than about the seed.
    for (const item of listEquipment(db)) {
      if (item.kind !== 'band') continue;
      if (bandIdForLabel(item.label) !== 'orange') deleteEquipment(db, item.id);
    }
    createEquipment(db, { label: 'Orange band', kind: 'band' });
    const view = bandLadder(db);
    expect(view.steps.map((step) => step.label)).toEqual(['Orange']);
    expect(view.current).toBeNull();
    expect(view.excludedRungs).toBe(126);
  });
});

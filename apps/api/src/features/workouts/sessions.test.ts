// The session write path (§8.4, tasks 2.2/2.3/2.5). This file owns the card's
// acceptance line: "invariants §8.3 tested; a retried set write creates no second
// row; a paused session resumes by ref".
//
// Each block names the rule it keeps, because the point of these tests is not
// coverage — it is that nobody can later "simplify" the write path back into a
// whole-row replace without a red test:
//
//   • identity is the ref (§8.4)      — one session per ref, one live session per slot
//   • position is the key (§8.4)      — a retry writes NOTHING; an edit updates in place
//   • one kind of load (§8.3.1)       — kg or stack, never both; a stack has no mass
//   • logged means reps (§8.3.2)      — pending/skipped carry no actuals
//   • a missing basis is a null (§8.3.3) — never a zero, always with its reason
//   • names are denormalised (§8.3.5) — a library rename never rewrites history
//   • the version is the lock (§8.4)  — a stale write is refused WITH the stored session
//
// Fixtures are synthetic. Nothing here reads the owner's database.

import {
  type SessionView,
  SessionViewSchema,
  type SetUpsertInput,
} from '@healthforge/shared/schemas';
import {
  bandForceAt,
  NEWTONS_PER_LBF,
  setWork,
  strokeLambdas,
  todayKey,
} from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createDb, type Db, migrateDb } from '../../db/client';
import { exercises } from '../../db/schema';
import { createEquipment } from '../equipment/service';
import { pushWorkoutPlan } from './service';
import {
  abandonSession,
  closeSession,
  getSession,
  openSession,
  pauseSession,
  resumeSession,
  upsertSet,
} from './sessions';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;
const TODAY = todayKey();
/** in·lbf → J, the conversion the stored work crosses (the same one force.ts uses). */
const JOULES_PER_IN_LBF = 0.0254 * NEWTONS_PER_LBF;

/** The stored session a refusal carries — `TRPCError.cause` is typed `Error`. */
function carriedSession(error: TRPCError): SessionView {
  return (error.cause as unknown as { session: SessionView }).session;
}

/** The resume key a client mints once, when the session opens. */
const REF = '0f9b2b7e-6a3d-4a1f-9d1c-2b7f5c8e4a10';
const OTHER_REF = '7c1e5d42-9b8a-4f6e-8c3d-51a2b6e9f704';

/** Seeded band ids (migration 0012, calibrated by 0016): 1 Orange … 5 Heavy Green. */
const ORANGE = 1;
const YELLOW = 2;
const PLATFORM = 6;

/** Seeded library exercise (migration 0004): 1 = Barbell Bench Press. */
const BENCH = 1;

interface Fixture {
  db: Db;
  app: Hono;
  planId: number;
}

function seed(): Fixture {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  const app = buildApp(db);
  const { plan } = pushWorkoutPlan(
    db,
    {
      name: 'Upper A block',
      startDate: TODAY,
      weeks: [
        {
          label: 'Week 1',
          sessions: [
            {
              title: 'Upper A',
              dayOffset: 0,
              exercises: [
                {
                  name: 'Barbell Bench Press',
                  exerciseId: BENCH,
                  sets: 3,
                  repTarget: '8',
                  loadScheme: '80% 1RM',
                  rpeTarget: 8,
                  notes: null,
                },
              ],
            },
          ],
        },
      ],
      rationale: 'synthetic fixture',
    },
    'manual',
  );
  return { db, app, planId: plan.id };
}

/** The exercise slot the fixture's plan prescribes at position 0. */
const SLOT = {
  position: 0,
  name: 'Barbell Bench Press',
  exerciseId: BENCH,
  targetSets: 3,
  targetReps: '8',
  targetLoad: '80% 1RM',
  targetRpe: 8,
  notes: null,
};

function openPlanSession(fixture: Fixture, ref: string = REF, startedAt?: number): SessionView {
  return openSession(fixture.db, {
    ref,
    date: TODAY,
    title: 'Upper A',
    plan: { planId: fixture.planId, weekIndex: 0, sessionIndex: 0 },
    ...(startedAt === undefined ? {} : { startedAt }),
  });
}

function count(db: Db, table: string): number {
  const row = db.$client.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
  return row.n;
}

/** Run a write that must be refused, and hand back the error it threw. */
function refusal(fn: () => unknown): TRPCError {
  try {
    fn();
  } catch (error) {
    if (error instanceof TRPCError) return error;
    throw error;
  }
  throw new Error('expected the write to be refused, but it succeeded');
}

/** The seeded band, straight from the equipment table, for a hand check of the interval. */
function orangeBand(db: Db) {
  const row = db.$client
    .prepare('SELECT stiffness_lbf, lambda_hi, lambda_lo, length_in FROM equipment WHERE id = ?')
    .get(ORANGE) as {
    stiffness_lbf: number;
    lambda_hi: number;
    lambda_lo: number;
    length_in: number;
  };
  return {
    stiffnessLbf: row.stiffness_lbf,
    lambdaHi: row.lambda_hi,
    lambdaLo: row.lambda_lo,
    restLengthIn: row.length_in,
  };
}

// ---- the wire (the web and the phone both call this) ----

interface TrpcEnvelope<T> {
  result: { data: T };
}

interface TrpcErrorBody {
  error: {
    message: string;
    code: number;
    data: { code: string; httpStatus: number; session?: SessionView };
  };
}

async function trpcMutation(
  app: Hono,
  path: string,
  input: unknown,
): Promise<{ status: number; ok: boolean; body: unknown }> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  return { status: res.status, ok: res.ok, body: await res.json() };
}

describe('session write path — identity is the ref', () => {
  let fixture: Fixture;

  beforeEach(() => {
    fixture = seed();
  });

  it('opening the same ref twice is one session, and returns its sets', () => {
    const opened = openPlanSession(fixture);
    // the plan prescribed three sets: they exist as real `pending` rows (§8.3.2)
    expect(opened.exercises).toHaveLength(1);
    expect(opened.exercises[0]?.sets.map((set) => set.state)).toEqual([
      'pending',
      'pending',
      'pending',
    ]);

    upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 8,
      kg: 70,
    });

    // the retried open, after a lost response
    const again = openPlanSession(fixture);
    expect(again.id).toBe(opened.id);
    expect(count(fixture.db, 'workout_sessions')).toBe(1);
    expect(again.exercises[0]?.sets[0]?.reps).toBe(8);
  });

  it('seeds the slots from the caller when there is no plan', () => {
    const view = openSession(fixture.db, {
      ref: REF,
      date: TODAY,
      title: 'One set',
      exercises: [{ position: 0, name: 'Band pushdown', targetSets: 1 }],
    });
    expect(view.planId).toBeNull();
    expect(view.exercises[0]?.name).toBe('Band pushdown');
    expect(view.exercises[0]?.sets).toHaveLength(1);
  });

  it('refuses a second live session on the same slot, and carries the occupant', () => {
    const first = openPlanSession(fixture);
    const error = refusal(() => openPlanSession(fixture, OTHER_REF));
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toContain(`held by session ${REF}`);
    const carried = carriedSession(error);
    expect(carried.id).toBe(first.id);
    expect(count(fixture.db, 'workout_sessions')).toBe(1);
  });

  it('abandoning frees the slot and keeps every set it recorded', () => {
    const first = openPlanSession(fixture);
    upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 8,
      kg: 70,
    });

    const abandoned = abandonSession(fixture.db, {
      ref: REF,
      version: first.version,
      confirm: true,
    });
    expect(abandoned.status).toBe('abandoned');
    expect(abandoned.version).toBe(1);
    // history is never deleted (§11): the discarded session keeps its rows
    expect(abandoned.exercises[0]?.sets[0]?.reps).toBe(8);

    const second = openPlanSession(fixture, OTHER_REF);
    expect(second.id).not.toBe(first.id);
    const live = fixture.db.$client
      .prepare(
        "SELECT COUNT(*) AS n FROM workout_sessions WHERE plan_id = ? AND status <> 'abandoned'",
      )
      .get(fixture.planId) as { n: number };
    expect(live.n).toBe(1);
  });

  it('refuses to move an existing ref to a different slot', () => {
    openPlanSession(fixture);
    // a second plan (pushing one archives the first) holds a different, real slot
    const { plan: second } = pushWorkoutPlan(
      fixture.db,
      {
        name: 'Lower block',
        startDate: TODAY,
        weeks: [
          {
            label: null,
            sessions: [
              {
                title: 'Lower A',
                dayOffset: 0,
                exercises: [{ name: 'Back Squat', exerciseId: 2, sets: 2, repTarget: '5' }],
              },
            ],
          },
        ],
        rationale: 'second slot for the slot-fixed test',
      },
      'manual',
    );
    const error = refusal(() =>
      openSession(fixture.db, {
        ref: REF,
        date: TODAY,
        title: 'Lower A',
        plan: { planId: second.id, weekIndex: 0, sessionIndex: 0 },
      }),
    );
    expect(error.code).toBe('BAD_REQUEST');
    expect(error.message).toContain("a ref's slot is fixed at open");
    expect(count(fixture.db, 'workout_sessions')).toBe(1);
  });
});

describe('session write path — position is the key (no duplicate rows)', () => {
  let fixture: Fixture;

  beforeEach(() => {
    fixture = seed();
    openPlanSession(fixture);
  });

  it('a set write retried three times writes one row, and the retry changes nothing', () => {
    const write: SetUpsertInput = {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 8,
      kg: 70,
    };
    const first = upsertSet(fixture.db, write);
    const firstSet = first.exercises[0]?.sets[0];

    const second = upsertSet(fixture.db, write);
    const third = upsertSet(fixture.db, write);
    const thirdSet = third.exercises[0]?.sets[0];

    // the plan seeded three pending rows; the write filled position 0 and added none
    expect(count(fixture.db, 'workout_sets')).toBe(3);
    expect(thirdSet?.id).toBe(firstSet?.id);
    // a retry is indistinguishable from "it never happened": not even updated_at moves
    expect(thirdSet?.updatedAt).toBe(firstSet?.updatedAt);
    expect(second.exercises[0]?.sets[0]?.id).toBe(firstSet?.id);
    expect(thirdSet?.reps).toBe(8);
  });

  it('a retried band write writes one band row and one attachment row', () => {
    const write: SetUpsertInput = {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 5,
      bands: [{ equipmentId: ORANGE }, { equipmentId: YELLOW }],
      setup: { doubled: false, orientation: 'longways', spacers: 2, platformId: PLATFORM },
      attachments: [{ attachment: 'bar', equipmentId: null }, { attachment: 'door_anchor' }],
      romMm: 609.6,
    };

    const first = upsertSet(fixture.db, write);
    const firstSet = first.exercises[0]?.sets[0];
    upsertSet(fixture.db, write);
    const third = upsertSet(fixture.db, write);
    const thirdSet = third.exercises[0]?.sets[0];

    expect(count(fixture.db, 'workout_set_bands')).toBe(2);
    expect(count(fixture.db, 'workout_set_attachments')).toBe(2);
    expect(thirdSet?.id).toBe(firstSet?.id);
    expect(thirdSet?.updatedAt).toBe(firstSet?.updatedAt);
    // the ordered list reads in order: "bar + door anchor"
    expect(thirdSet?.attachments.map((attachment) => attachment.attachment)).toEqual([
      'bar',
      'door_anchor',
    ]);
    expect(thirdSet?.bands.map((band) => band.position)).toEqual([0, 1]);
  });

  it('an edit updates the same row instead of adding one', () => {
    const base: SetUpsertInput = {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 8,
      kg: 70,
    };
    const before = upsertSet(fixture.db, base).exercises[0]?.sets[0];
    const after = upsertSet(fixture.db, { ...base, reps: 6, kg: 72.5, rir: 2 }).exercises[0]
      ?.sets[0];

    expect(after?.id).toBe(before?.id);
    expect(count(fixture.db, 'workout_sets')).toBe(3);
    expect(after?.reps).toBe(6);
    expect(after?.kg).toBe(72.5);
    expect(after?.rir).toBe(2);
  });

  it('shrinking the stack and the attachment list removes only the tail', () => {
    const two: SetUpsertInput = {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 5,
      bands: [{ equipmentId: ORANGE }, { equipmentId: YELLOW }],
      attachments: [{ attachment: 'bar' }, { attachment: 'foot' }],
      romMm: 609.6,
    };
    upsertSet(fixture.db, two);
    const one = upsertSet(fixture.db, {
      ...two,
      bands: [{ equipmentId: YELLOW }],
      attachments: [{ attachment: 'bar' }],
    });
    const set = one.exercises[0]?.sets[0];
    expect(set?.bands).toEqual([{ position: 0, equipmentId: YELLOW }]);
    expect(set?.attachments.map((attachment) => attachment.attachment)).toEqual(['bar']);
    expect(count(fixture.db, 'workout_set_bands')).toBe(1);
    expect(count(fixture.db, 'workout_set_attachments')).toBe(1);
  });
});

describe('session write path — one kind of load (§8.3.1)', () => {
  let fixture: Fixture;

  beforeEach(() => {
    fixture = seed();
    openPlanSession(fixture);
  });

  it('refuses a set carrying both a positive mass and a band stack, and stores nothing', () => {
    const error = refusal(() =>
      upsertSet(fixture.db, {
        ref: REF,
        exercise: SLOT,
        position: 0,
        state: 'logged',
        reps: 5,
        kg: 70,
        bands: [{ equipmentId: ORANGE }],
        romMm: 609.6,
      }),
    );
    expect(error.code).toBe('BAD_REQUEST');
    expect(error.message).toContain('one kind of load');
    expect(error.message).toContain('set 0.0');
    expect(
      (
        fixture.db.$client.prepare('SELECT kg FROM workout_sets WHERE position = 0').get() as {
          kg: number | null;
        }
      ).kg,
    ).toBeNull();
    expect(count(fixture.db, 'workout_set_bands')).toBe(0);
  });

  it('stores a band set with no mass, and a bodyweight set with the 0 it recorded', () => {
    const bandSet = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 5,
      bands: [{ equipmentId: ORANGE }],
      romMm: 609.6,
    }).exercises[0]?.sets[0];
    expect(bandSet?.kg).toBeNull();

    const bodyweight = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 1,
      state: 'logged',
      reps: 10,
      kg: 0,
    }).exercises[0]?.sets[1];
    expect(bodyweight?.kg).toBe(0);
    // nothing to estimate, and nothing to explain: force stays absent, not zero
    expect(bodyweight?.force).toBeNull();
  });

  it('refuses an unknown equipment row instead of silently dropping it', () => {
    const error = refusal(() =>
      upsertSet(fixture.db, {
        ref: REF,
        exercise: SLOT,
        position: 0,
        state: 'logged',
        reps: 5,
        bands: [{ equipmentId: 9_999 }],
        romMm: 609.6,
      }),
    );
    expect(error.code).toBe('BAD_REQUEST');
    expect(error.message).toContain('equipment 9999 is not in the library');
  });

  it('refuses the same band twice — doubling is a flag, not a second row (§8.3.4)', () => {
    const error = refusal(() =>
      upsertSet(fixture.db, {
        ref: REF,
        exercise: SLOT,
        position: 0,
        state: 'logged',
        reps: 5,
        bands: [{ equipmentId: ORANGE }, { equipmentId: ORANGE }],
        romMm: 609.6,
      }),
    );
    expect(error.code).toBe('BAD_REQUEST');
    expect(error.message).toContain('setup.doubled');
  });
});

describe('session write path — the force interval is a snapshot with a stated basis (§8.3.3)', () => {
  let fixture: Fixture;

  beforeEach(() => {
    fixture = seed();
    openPlanSession(fixture);
  });

  it('a stack with no range of motion stores null force with rom_missing — never a zero', () => {
    const set = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 5,
      bands: [{ equipmentId: ORANGE }],
    }).exercises[0]?.sets[0];

    expect(set?.force).not.toBeNull();
    expect(set?.force?.loN).toBeNull();
    expect(set?.force?.hiN).toBeNull();
    expect(set?.force?.workJ).toBeNull();
    expect(set?.force?.basis).toBe('rom_missing');
    expect(set?.force?.method).toBeNull();
    expect(set?.force?.computedAt).toBeNull();
  });

  it('a stack whose band carries no calibrated curve stores model_missing', () => {
    // a hand-typed band: rows created by the owner have no model (0016 rule)
    const created = createEquipment(fixture.db, {
      label: 'unrated band',
      kind: 'band',
      bandSpec: { minForceN: 5, maxForceN: 10, restLengthMm: 1_000, maxElongationMm: 2_500 },
    });
    const set = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 5,
      bands: [{ equipmentId: created.id }],
      romMm: 609.6,
    }).exercises[0]?.sets[0];
    expect(set?.force?.basis).toBe('model_missing');
    expect(set?.force?.loN).toBeNull();
  });

  it('a stack with a recorded range of motion stores the interval and its method', () => {
    const reps = 6;
    const romMm = 609.6; // 24 in
    const set = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps,
      bands: [{ equipmentId: ORANGE }],
      romMm,
    }).exercises[0]?.sets[0];

    const band = orangeBand(fixture.db);
    const romIn = romMm / 25.4;
    const { bottom, top } = strokeLambdas(band, romIn);
    expect(set?.force?.basis).toBe('complete');
    expect(set?.force?.method).toBe('neo_hookean_v1');
    expect(set?.force?.loN).toBeCloseTo(bandForceAt(band, bottom) * NEWTONS_PER_LBF, 9);
    expect(set?.force?.hiN).toBeCloseTo(bandForceAt(band, top) * NEWTONS_PER_LBF, 9);
    expect(set?.force?.lambdaLo).toBeCloseTo(bottom, 12);
    expect(set?.force?.lambdaHi).toBeCloseTo(top, 12);
    // the stored work is the whole set's: reps × the modelled work of one rep
    const perRepJ = setWork([{ band, doubled: false }], romIn, 1) * JOULES_PER_IN_LBF;
    expect(set?.force?.workJ).toBeCloseTo(perRepJ * reps, 9);
    expect(set?.force?.computedAt).toEqual(expect.any(Number));
    // a doubled stack pulls as two copies of the same curve
    const doubled = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 1,
      state: 'logged',
      reps,
      bands: [{ equipmentId: ORANGE }],
      setup: { doubled: true },
      romMm,
    }).exercises[0]?.sets[1];
    expect(doubled?.force?.hiN).toBeCloseTo((set?.force?.hiN ?? 0) * 2, 9);
  });
});

describe('session write path — logged, pending and skipped (§8.3.2)', () => {
  let fixture: Fixture;

  beforeEach(() => {
    fixture = seed();
    openPlanSession(fixture);
  });

  it('refuses a logged set with no reps, and 0 is a legal recorded attempt', () => {
    const error = refusal(() =>
      upsertSet(fixture.db, {
        ref: REF,
        exercise: SLOT,
        position: 0,
        state: 'logged',
        kg: 70,
      }),
    );
    expect(error.code).toBe('BAD_REQUEST');
    expect(error.message).toContain('a logged set needs its reps');

    const zero = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 0,
      kg: 70,
    }).exercises[0]?.sets[0];
    expect(zero?.reps).toBe(0);
    expect(zero?.state).toBe('logged');
  });

  it('refuses actuals on a pending or skipped write', () => {
    const pending = refusal(() =>
      upsertSet(fixture.db, {
        ref: REF,
        exercise: SLOT,
        position: 0,
        state: 'pending',
        reps: 8,
        kg: 70,
      }),
    );
    expect(pending.code).toBe('BAD_REQUEST');
    expect(pending.message).toContain('only a logged set carries actuals');

    // an honest skip keeps the row and contributes nothing
    const skipped = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 2,
      state: 'skipped',
    }).exercises[0]?.sets[2];
    expect(skipped?.state).toBe('skipped');
    expect(skipped?.reps).toBeNull();
    expect(skipped?.kg).toBeNull();
  });

  it('keeps a migrated set varianced when it is corrected', () => {
    upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 5,
      bands: [{ equipmentId: ORANGE }],
      romMm: 609.6,
    });
    // stand in for a migrated row: 0018's hoist left this set flagged
    const legacyJson = JSON.stringify([
      { equipmentId: ORANGE, doubled: 0, orientation: 'longways', attachment: 'bar', spacers: 1 },
      {
        equipmentId: YELLOW,
        doubled: 1,
        orientation: 'shortways',
        attachment: 'handle',
        spacers: 0,
      },
    ]);
    fixture.db.$client
      .prepare(
        'UPDATE workout_sets SET setup_variance = 1, legacy_band_setup = ? WHERE position = 0',
      )
      .run(legacyJson);

    const corrected = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 4,
      bands: [{ equipmentId: ORANGE }],
      romMm: 609.6,
    }).exercises[0]?.sets[0];
    expect(corrected?.reps).toBe(4);
    expect(corrected?.setupVariance).toBe(true);
    expect(corrected?.legacyBandSetup).toBe(legacyJson);
  });
});

describe('session write path — the version is the lock (§8.4)', () => {
  let fixture: Fixture;

  beforeEach(() => {
    fixture = seed();
  });

  it('a paused session resumes by ref, and the pause keeps every set', () => {
    const opened = openPlanSession(fixture);
    upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 8,
      kg: 70,
    });

    const paused = pauseSession(fixture.db, { ref: REF, version: opened.version });
    expect(paused.status).toBe('paused');
    expect(paused.version).toBe(1);

    // the phone opens the same ref and reads the same sets at the same positions
    const resumedByRef = openPlanSession(fixture);
    expect(resumedByRef.id).toBe(opened.id);
    expect(resumedByRef.status).toBe('paused');
    expect(resumedByRef.exercises[0]?.sets[0]?.reps).toBe(8);
    expect(resumedByRef.exercises[0]?.sets[1]?.state).toBe('pending');

    const resumed = resumeSession(fixture.db, { ref: REF, version: resumedByRef.version });
    expect(resumed.status).toBe('active');
    expect(resumed.version).toBe(2);

    // writing the next set does not alter the logged one
    const after = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 1,
      state: 'logged',
      reps: 7,
      kg: 72.5,
    });
    expect(after.exercises[0]?.sets[0]?.reps).toBe(8);
    expect(after.exercises[0]?.sets[0]?.updatedAt).toBe(resumed.exercises[0]?.sets[0]?.updatedAt);
    expect(after.exercises[0]?.sets[1]?.reps).toBe(7);
  });

  it('two closes: the first wins, the second is refused with the stored session', () => {
    const opened = openPlanSession(fixture);
    const first = closeSession(fixture.db, { ref: REF, version: opened.version, feltRpe: 8 });
    expect(first.status).toBe('complete');
    expect(first.version).toBe(1);
    expect(first.endedAt).not.toBeNull();

    const error = refusal(() => closeSession(fixture.db, { ref: REF, version: opened.version }));
    expect(error.code).toBe('CONFLICT');
    const carried = carriedSession(error);
    expect(carried.status).toBe('complete');
    expect(carried.version).toBe(1);
    expect(carried.endedAt).toBe(first.endedAt);

    const stored = getSession(fixture.db, REF) as SessionView;
    expect(stored.endedAt).toBe(first.endedAt);
    expect(stored.feltRpe).toBe(8);
  });

  it('derives an honest duration from the stored start and end', () => {
    const startedAt = Date.now() - 30 * 60_000;
    const opened = openPlanSession(fixture, REF, startedAt);
    const closed = closeSession(fixture.db, {
      ref: REF,
      version: opened.version,
      endedAt: startedAt + 31 * 60_000,
    });
    expect(closed.durationMin).toBe(31);
  });

  it('refuses a transition the stored status does not allow', () => {
    const opened = openPlanSession(fixture);
    const closed = closeSession(fixture.db, { ref: REF, version: opened.version });
    // complete → active is not a transition: the session is a receipt
    const error = refusal(() => resumeSession(fixture.db, { ref: REF, version: closed.version }));
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toContain('cannot become active');
    expect(getSession(fixture.db, REF)?.status).toBe('complete');
  });

  it('pausing twice at the current version is an idempotent re-read', () => {
    const opened = openPlanSession(fixture);
    const paused = pauseSession(fixture.db, { ref: REF, version: opened.version });
    const again = pauseSession(fixture.db, { ref: REF, version: paused.version });
    expect(again.status).toBe('paused');
    expect(again.version).toBe(paused.version);
  });

  it('a finished session takes no new set writes', () => {
    const opened = openPlanSession(fixture);
    closeSession(fixture.db, { ref: REF, version: opened.version });
    const error = refusal(() =>
      upsertSet(fixture.db, {
        ref: REF,
        exercise: SLOT,
        position: 0,
        state: 'logged',
        reps: 8,
        kg: 70,
      }),
    );
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toContain('receipt');
  });

  it('a session that was never opened is a NOT_FOUND, not an implicit create', () => {
    const error = refusal(() =>
      upsertSet(fixture.db, {
        ref: OTHER_REF,
        exercise: SLOT,
        position: 0,
        state: 'logged',
        reps: 8,
        kg: 70,
      }),
    );
    expect(error.code).toBe('NOT_FOUND');
    expect(count(fixture.db, 'workout_sessions')).toBe(0);
  });
});

describe('session write path — names are denormalised (§8.3.5) and views are typed', () => {
  let fixture: Fixture;

  beforeEach(() => {
    fixture = seed();
  });

  it('renaming the library row never rewrites a logged session', () => {
    const opened = openPlanSession(fixture);
    upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 8,
      kg: 70,
    });
    fixture.db
      .update(exercises)
      .set({ name: 'Bench Press (barbell, renamed)' })
      .where(eq(exercises.id, BENCH))
      .run();

    const stored = getSession(fixture.db, REF) as SessionView;
    expect(stored.exercises[0]?.name).toBe('Barbell Bench Press');
    // the slot kept its identity: the correction targets the same row
    upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 9,
      kg: 70,
    });
    expect(getSession(fixture.db, REF)?.exercises[0]?.name).toBe('Barbell Bench Press');
    expect(opened.exercises[0]?.exerciseId).toBe(BENCH);
  });

  it('every write returns a session that satisfies the shared view schema', () => {
    const opened = openPlanSession(fixture);
    expect(() => SessionViewSchema.parse(opened)).not.toThrow();
    const written = upsertSet(fixture.db, {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 5,
      bands: [{ equipmentId: ORANGE }],
      setup: { orientation: 'longways', spacers: 1, ropeLoops: 1 },
      attachments: [{ attachment: 'other', label: 'chair leg' }],
      romMm: 609.6,
      cadence: { downS: 3, pauseS: 1, upS: 2 },
    });
    const parsed = SessionViewSchema.parse(written);
    expect(parsed.exercises[0]?.sets[0]?.attachments[0]?.label).toBe('chair leg');
    expect(parsed.exercises[0]?.sets[0]?.cadence).toEqual({ downS: 3, pauseS: 1, upS: 2 });
    expect(parsed.exercises[0]?.sets[0]?.setup.ropeLoops).toBe(1);
  });
});

describe('session write path — over tRPC (the wire the surfaces use)', () => {
  let fixture: Fixture;

  beforeEach(() => {
    fixture = seed();
  });

  it('opens, writes a set, and refuses a stale pause with 409 + the stored session', async () => {
    const opened = await trpcMutation(fixture.app, 'workouts.sessions.open', {
      ref: REF,
      date: TODAY,
      title: 'Upper A',
      plan: { planId: fixture.planId, weekIndex: 0, sessionIndex: 0 },
    });
    expect(opened.status).toBe(200);
    const session = (opened.body as TrpcEnvelope<SessionView>).result.data;
    expect(session.status).toBe('active');

    const written = await trpcMutation(fixture.app, 'workouts.sets.upsert', {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 8,
      kg: 70,
    });
    expect(written.status).toBe(200);
    expect(
      (written.body as TrpcEnvelope<SessionView>).result.data.exercises[0]?.sets[0]?.reps,
    ).toBe(8);

    const paused = await trpcMutation(fixture.app, 'workouts.sessions.pause', {
      ref: REF,
      version: 0,
    });
    expect(paused.status).toBe(200);

    const stale = await trpcMutation(fixture.app, 'workouts.sessions.pause', {
      ref: REF,
      version: 0,
    });
    expect(stale.status).toBe(409);
    const error = (stale.body as TrpcErrorBody).error;
    expect(error.data.code).toBe('CONFLICT');
    // "a stale write gets a 409 and the UI re-reads" — the stored session rides along
    expect(error.data.session?.status).toBe('paused');
    expect(error.data.session?.version).toBe(1);
    expect(error.data.session?.exercises[0]?.sets[0]?.reps).toBe(8);
  });

  it('refuses both kinds of load and a set with no reps at the schema boundary', async () => {
    await trpcMutation(fixture.app, 'workouts.sessions.open', {
      ref: REF,
      date: TODAY,
      title: 'Upper A',
    });

    const both = await trpcMutation(fixture.app, 'workouts.sets.upsert', {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      reps: 5,
      kg: 70,
      bands: [{ equipmentId: ORANGE }],
    });
    expect(both.status).toBe(400);
    expect((both.body as TrpcErrorBody).error.message).toContain('one kind of load');

    const noReps = await trpcMutation(fixture.app, 'workouts.sets.upsert', {
      ref: REF,
      exercise: SLOT,
      position: 0,
      state: 'logged',
      kg: 70,
    });
    expect(noReps.status).toBe(400);
    expect((noReps.body as TrpcErrorBody).error.message).toContain('a logged set needs its reps');

    expect(count(fixture.db, 'workout_set_bands')).toBe(0);
  });

  it('a discard without its confirmation is refused (the slot stays occupied)', async () => {
    const opened = await trpcMutation(fixture.app, 'workouts.sessions.open', {
      ref: REF,
      date: TODAY,
      title: 'Upper A',
      plan: { planId: fixture.planId, weekIndex: 0, sessionIndex: 0 },
    });
    expect(opened.status).toBe(200);

    const unconfirmed = await trpcMutation(fixture.app, 'workouts.sessions.abandon', {
      ref: REF,
      version: 0,
    });
    expect(unconfirmed.status).toBe(400);
    expect(count(fixture.db, 'workout_sessions')).toBe(1);
  });
});

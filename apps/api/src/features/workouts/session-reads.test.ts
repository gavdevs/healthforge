// The session-tree reads (rebuild §5, W3) — TDD for the one rule this card
// exists to keep: a read returns null where the data is missing, never 0.
//
// Every test below is a fence on that rule at a different level of the tree:
//   • Today with nothing on record: no plan, no lapse, a door whose duration is
//     null (not 0 minutes) and a week strip whose empty days are `nothing`;
//   • a session whose band set has no range of motion: no force, no work, and a
//     `forceBasis` that names the missing piece;
//   • a session of bodyweight sets: no tonnage total at all rather than 0 kg;
//   • a movement never performed: null (and empty series), not a zeroed row;
//   • a pending set: present in the tree, but carrying no actuals.
//
// The fixture writes the normalized tables directly. That is deliberate: these
// are the reads, and the write path (W2) is a separate card — a read test that
// depended on the writer would not be able to construct the states the writer
// refuses to produce (a pending row holding reps, a band set with no force).

import type {
  ExerciseHistoryView,
  WorkoutHistoryView,
  WorkoutLastPerformanceView,
  WorkoutRecentPerformancesView,
  WorkoutSessionTreeView,
  WorkoutTodayView,
} from '@healthforge/shared/schemas';
import { addDays, NEWTONS_PER_KG, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createDb, type Db, migrateDb } from '../../db/client';
import {
  equipment,
  workoutSessionExercises,
  workoutSessions,
  workoutSetAttachments,
  workoutSetBands,
  workoutSets,
} from '../../db/schema';
import { createEquipment } from '../equipment/service';
import { pushWorkoutPlan } from './service';
import {
  exerciseHistoryFromSessions,
  lastPerformance,
  recentPerformances,
  sessionByRef,
  sessionHistory,
  todayView,
} from './session-reads';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

const TODAY = todayKey();
const day = (offset: number) => addDays(TODAY, offset);

// seeded library ids (migration 0004): 1 bench, 4 overhead press, 7 pull-up
const BENCH = 1;
const OVERHEAD_PRESS = 4;
const PULL_UP = 7;

// the research band from the P18 tests: printed "15–35 kg", 1000 mm at rest
const HEAVY_BAND = {
  label: 'heavy band',
  kind: 'band' as const,
  bandSpec: {
    minForceN: 15 * NEWTONS_PER_KG,
    maxForceN: 35 * NEWTONS_PER_KG,
    restLengthMm: 1_000,
    maxElongationMm: 2_500,
  },
};

function freshDb(): Db {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  return db;
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`fixture: ${what} insert returned no row`);
  return value;
}

let refSequence = 0;

interface SessionOverrides {
  ref?: string;
  date?: string;
  title?: string;
  status?: string;
  version?: number;
  planId?: number | null;
  weekIndex?: number | null;
  sessionIndex?: number | null;
  startedAt?: Date | null;
  endedAt?: Date | null;
  durationMin?: number | null;
  feltRpe?: number | null;
  legacyLogId?: number | null;
}

function session(db: Db, overrides: SessionOverrides = {}): number {
  refSequence += 1;
  return must(
    db
      .insert(workoutSessions)
      // the column defaults to 'active'; a fixture session is finished unless it
      // says otherwise, so an accidental open session cannot change a read
      .values({
        ref: `ref-${refSequence}`,
        date: TODAY,
        title: 'Upper A',
        status: 'complete',
        ...overrides,
      })
      .returning({ id: workoutSessions.id })
      .all()[0],
    'session',
  ).id;
}

interface ExerciseOverrides {
  exerciseId?: number | null;
  name?: string;
  targetSets?: number | null;
  targetReps?: string | null;
}

function exercise(
  db: Db,
  sessionId: number,
  position: number,
  overrides: ExerciseOverrides = {},
): number {
  return must(
    db
      .insert(workoutSessionExercises)
      .values({ sessionId, position, name: 'Z Press', ...overrides })
      .returning({ id: workoutSessionExercises.id })
      .all()[0],
    'exercise',
  ).id;
}

interface SetOverrides {
  state?: string;
  reps?: number | null;
  kg?: number | null;
  rir?: number | null;
  rpe?: number | null;
  romMm?: number | null;
  doubled?: number;
  orientation?: string | null;
  spacers?: number | null;
  platformId?: number | null;
  ropeLoops?: number | null;
  setupVariance?: number;
  legacyBandSetup?: string | null;
  forceLoN?: number | null;
  forceHiN?: number | null;
  workJ?: number | null;
  lambdaLo?: number | null;
  lambdaHi?: number | null;
  forceMethod?: string | null;
  forceBasis?: string | null;
  computedAt?: Date | null;
  cadenceDownS?: number | null;
  cadencePauseS?: number | null;
  cadenceUpS?: number | null;
}

function set(
  db: Db,
  sessionExerciseId: number,
  position: number,
  overrides: SetOverrides = {},
): number {
  return must(
    db
      .insert(workoutSets)
      .values({ sessionExerciseId, position, ...overrides })
      .returning({ id: workoutSets.id })
      .all()[0],
    'set',
  ).id;
}

function band(db: Db, setId: number, position: number, equipmentId: number): void {
  db.insert(workoutSetBands).values({ setId, position, equipmentId }).run();
}

function attachment(
  db: Db,
  setId: number,
  position: number,
  kind: string,
  label: string | null = null,
): void {
  db.insert(workoutSetAttachments).values({ setId, position, attachment: kind, label }).run();
}

/** The stored snapshot a band set gets when the model had everything it needed. */
const COMPLETE_FORCE: SetOverrides = {
  romMm: 300,
  forceLoN: 93,
  forceHiN: 156,
  workJ: 208,
  lambdaLo: 1.1,
  lambdaHi: 2.2,
  forceMethod: 'neo_hookean_v1',
  forceBasis: 'complete',
};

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

// ---- today -----------------------------------------------------------------

// A fixed anchor week so the strip is deterministic and timezone-independent:
// 2026-12-14 is a Monday, 2026-12-16 the Wednesday two days in.
const WEEK_MONDAY = '2026-12-14';
const ANCHOR = '2026-12-16';

/** The plan's title on one day of the strip, or null where it has none. */
function plannedCell(today: WorkoutTodayView, date: string): string | null {
  return today.week.find((cell) => cell.date === date)?.planned ?? null;
}

describe('workoutSessions.today', () => {
  let db: Db;

  beforeEach(() => {
    db = freshDb();
  });

  it('answers with an empty state and an honest door, never a zero, on a fresh profile', () => {
    const today = todayView(db, ANCHOR);

    expect(today.date).toBe(ANCHOR);
    expect(today.plan).toBeNull();
    expect(today.resume).toBeNull();
    expect(today.lapse).toBeNull();
    expect(today.work).toBeNull();
    expect(today.empty).toBe(true);
    // the only door is the smallest one; its prescription is one set, so the
    // duration is the plan's own estimate and says so — never a bare number
    expect(today.doors).toHaveLength(1);
    expect(today.doors[0]).toMatchObject({
      kind: 'one-set',
      title: 'One set',
      exercises: 1,
      sets: 1,
      durationMin: 5,
      durationBasis: 'estimated',
      weekIndex: null,
      sessionIndex: null,
    });
    // the strip is Mon–Sun of the anchor's week: one `today`, six gaps, no verdict
    expect(today.week.map((cell) => cell.weekday)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ]);
    expect(today.week.filter((cell) => cell.state === 'today').map((cell) => cell.date)).toEqual([
      ANCHOR,
    ]);
    expect(today.week.filter((cell) => cell.state === 'nothing')).toHaveLength(6);
    expect(today.week.map((cell) => cell.state)).not.toContain('missed');
    expect(today.sessionCount).toBe(0);
  });

  it('offers the planned session after the one-set door, with an estimated duration', () => {
    pushWorkoutPlan(
      db,
      {
        name: 'Block A',
        startDate: WEEK_MONDAY,
        rationale: 'test block',
        weeks: [
          {
            label: 'Week 1 — accumulation',
            sessions: [
              {
                title: 'Upper A',
                dayOffset: 2,
                exercises: [
                  { name: 'Z Press', exerciseId: OVERHEAD_PRESS, sets: 3, repTarget: '8' },
                  { name: 'Pull-up', exerciseId: PULL_UP, sets: 3, repTarget: '8' },
                ],
              },
            ],
          },
        ],
      },
      'manual',
    );

    const today = todayView(db, ANCHOR);
    expect(today.plan).toMatchObject({
      name: 'Block A',
      weekIndex: 0,
      weekLabel: 'Week 1 — accumulation',
    });
    expect(today.doors.map((door) => door.kind)).toEqual(['one-set', 'planned']);
    expect(today.doors[1]).toMatchObject({
      title: 'Upper A',
      exercises: 2,
      sets: 6,
      weekIndex: 0,
      sessionIndex: 0,
      // 6 sets × 2.5 min = 15 min, and it is an estimate, not a claim
      durationBasis: 'estimated',
      durationMin: 15,
    });
    // the week strip names the planned session on the day it falls on, and the
    // gate the if–then row used to carry is gone from the read as well
    expect(plannedCell(today, ANCHOR)).toBe('Upper A');
    expect(today.empty).toBe(false);
  });

  it('adds the finisher door only when the plan splits finisher work off', () => {
    pushWorkoutPlan(
      db,
      {
        startDate: WEEK_MONDAY,
        rationale: 'test block',
        weeks: [
          {
            sessions: [
              {
                title: 'Upper A',
                dayOffset: 2,
                exercises: [
                  { name: 'Z Press', exerciseId: OVERHEAD_PRESS, sets: 3, repTarget: '8' },
                  { name: 'Dead bug', sets: 2, repTarget: '8', role: 'finisher' },
                ],
              },
            ],
          },
        ],
      },
      'manual',
    );

    const today = todayView(db, ANCHOR);
    expect(today.doors.map((door) => door.kind)).toEqual(['one-set', 'planned', 'finisher']);
    expect(today.doors[1]).toMatchObject({ title: 'Upper A', exercises: 1, sets: 3 });
    expect(today.doors[2]).toMatchObject({
      title: 'Upper A + finisher',
      exercises: 2,
      sets: 5,
      durationBasis: 'estimated',
      durationMin: 15,
    });
  });

  it('moves the planned door past a slot that already holds a session', () => {
    pushWorkoutPlan(
      db,
      {
        startDate: WEEK_MONDAY,
        rationale: 'test block',
        weeks: [
          {
            sessions: [
              {
                title: 'Upper A',
                dayOffset: 0,
                exercises: [{ name: 'Z Press', sets: 3, repTarget: '8' }],
              },
              {
                title: 'Upper B',
                dayOffset: 2,
                exercises: [{ name: 'Z Press', sets: 4, repTarget: '8' }],
              },
            ],
          },
        ],
      },
      'manual',
    );
    // Monday's slot is already logged, so the anchor's door is Wednesday's session
    const planId = todayView(db, ANCHOR).plan?.id ?? 0;
    session(db, {
      date: WEEK_MONDAY,
      title: 'Upper A',
      planId,
      weekIndex: 0,
      sessionIndex: 0,
      durationMin: 30,
    });

    const today = todayView(db, ANCHOR);
    expect(today.doors.map((door) => door.kind)).toEqual(['one-set', 'planned']);
    expect(today.doors[1]).toMatchObject({ title: 'Upper B', sessionIndex: 1, sets: 4 });
    expect(plannedCell(today, ANCHOR)).toBe('Upper B');
  });

  it('offers no planned door once every due slot of the week is logged', () => {
    pushWorkoutPlan(
      db,
      {
        startDate: WEEK_MONDAY,
        rationale: 'test block',
        weeks: [
          {
            sessions: [
              {
                title: 'Upper A',
                dayOffset: 2,
                exercises: [{ name: 'Z Press', sets: 3, repTarget: '8' }],
              },
            ],
          },
        ],
      },
      'manual',
    );
    const planId = todayView(db, ANCHOR).plan?.id ?? 0;
    session(db, {
      date: ANCHOR,
      title: 'Upper A',
      planId,
      weekIndex: 0,
      sessionIndex: 0,
      durationMin: 30,
    });

    const today = todayView(db, ANCHOR);
    // a logged day is not re-offered as a door: one slot, one live session
    expect(today.doors.map((door) => door.kind)).toEqual(['one-set']);
    // ...but the strip still names what the plan had for that day, next to what
    // is on record for it — the plan is the plan, the record is the record
    expect(plannedCell(today, ANCHOR)).toBe('Upper A');
    expect(today.week.find((cell) => cell.date === ANCHOR)?.recorded).toBe('Upper A');
  });

  it('prints a measured median once three sessions of that kind are recorded', () => {
    pushWorkoutPlan(
      db,
      {
        startDate: WEEK_MONDAY,
        rationale: 'test block',
        weeks: [
          {
            sessions: [
              {
                title: 'Upper A',
                dayOffset: 2,
                exercises: [{ name: 'Z Press', sets: 3, repTarget: '8' }],
              },
            ],
          },
        ],
      },
      'manual',
    );
    for (const [date, duration] of [
      ['2026-11-25', 40],
      ['2026-12-02', 42],
      ['2026-12-09', 44],
    ] as const) {
      session(db, { date, title: 'Upper A', durationMin: duration });
    }

    const today = todayView(db, ANCHOR);
    const planned = today.doors.find((door) => door.kind === 'planned');
    expect(planned).toMatchObject({ durationMin: 42, durationBasis: 'measured' });
  });

  it('stays honest below three sessions: an estimate, then the measured median', () => {
    session(db, { date: '2026-12-02', title: 'One set', durationMin: 4 });
    session(db, { date: '2026-12-09', title: 'One set', durationMin: 5 });

    expect(todayView(db, ANCHOR).doors[0]).toMatchObject({
      kind: 'one-set',
      durationBasis: 'estimated',
      durationMin: 5,
    });

    session(db, { date: '2026-12-11', title: 'One set', durationMin: 4 });
    expect(todayView(db, ANCHOR).doors[0]).toMatchObject({
      durationBasis: 'measured',
      durationMin: 4,
    });
  });

  it('replaces the doors with one resume row while a session is open', () => {
    const openId = session(db, {
      ref: 'open-upper',
      title: 'Upper A',
      status: 'active',
      startedAt: new Date(Date.now() - 22 * 60_000),
      date: ANCHOR,
    });
    const slot = exercise(db, openId, 0, { exerciseId: OVERHEAD_PRESS, name: 'Z Press' });
    set(db, slot, 0, { state: 'logged', reps: 8, kg: 20 });
    set(db, slot, 1, { state: 'pending' });
    set(db, slot, 2, { state: 'pending' });

    const today = todayView(db, ANCHOR);
    expect(today.doors).toEqual([]);
    expect(today.resume).toMatchObject({
      ref: 'open-upper',
      title: 'Upper A',
      status: 'active',
      setsLogged: 1,
      setsTotal: 3,
      next: { exercisePosition: 0, setPosition: 1 },
    });
    expect(today.resume?.elapsedMin).toBeGreaterThanOrEqual(21);
  });

  it('treats a paused session as the open one, and still marks the week', () => {
    session(db, {
      ref: 'paused-upper',
      status: 'paused',
      startedAt: new Date(Date.now() - 60_000),
      date: ANCHOR,
    });
    session(db, { date: WEEK_MONDAY, title: 'One set', durationMin: 4 });

    const today = todayView(db, ANCHOR);
    expect(today.resume).toMatchObject({ ref: 'paused-upper', status: 'paused' });
    expect(today.doors).toEqual([]);
    const marks = new Map(today.week.map((cell) => [cell.date, cell.state]));
    expect(marks.get(WEEK_MONDAY)).toBe('recorded');
    expect(marks.get(ANCHOR)).toBe('recorded');
    expect(marks.get('2026-12-15')).toBe('nothing');
  });

  it('states the lapse once, with the day it counts from', () => {
    session(db, { date: '2026-12-07', durationMin: 30 });

    const today = todayView(db, ANCHOR);
    expect(today.lapse).toEqual({ date: '2026-12-07', days: 9 });
    expect(today.sessionCount).toBe(1);
  });

  it('has no lapse line when the last session was today or yesterday', () => {
    session(db, { date: '2026-12-15', durationMin: 30 });
    expect(todayView(db, ANCHOR).lapse).toBeNull();

    session(db, { date: ANCHOR, durationMin: 30 });
    expect(todayView(db, ANCHOR).lapse).toBeNull();
  });

  it('counts equipment by kind for the footer row', () => {
    const before = todayView(db, ANCHOR).equipment;
    createEquipment(db, HEAVY_BAND);
    const after = todayView(db, ANCHOR).equipment;
    expect(after).toEqual({ ...before, bands: before.bands + 1 });
    expect(after.plates).toBe(before.plates);
    // owned is not used: a band on the wall that no logged set has pulled is not
    // "in the stack", so the count stays where it was
    expect(after.used).toBe(before.used);
  });

  // ── information first: the values a first paint has to carry ──────────────
  //
  // The owner's ruling (2026-12-14) is that a collapsed or unopened section is
  // still information: the door states the movement it opens with, that
  // movement's setup and its last performance; the day's band work and effort
  // are totals with their `est.` intact. These tests are the fence on that:
  // every number below is a real column, and every missing one is null.

  /** A finished band session on `date`: two Z Press sets, one with a basis. */
  function loggedBandSession(date: string): { sessionId: number; withBasis: number } {
    const bandId = createEquipment(db, HEAVY_BAND).id;
    const sessionId = session(db, { date, title: 'Upper A', durationMin: 30, feltRpe: 7 });
    const press = exercise(db, sessionId, 0, {
      exerciseId: OVERHEAD_PRESS,
      name: 'Z Press',
      targetSets: 2,
      targetReps: '10',
    });
    const withBasis = set(db, press, 0, {
      state: 'logged',
      reps: 10,
      rir: 2,
      orientation: 'longways',
      spacers: 2,
      ...COMPLETE_FORCE,
    });
    band(db, withBasis, 0, bandId);
    attachment(db, withBasis, 0, 'bar');
    const withoutBasis = set(db, press, 1, { state: 'skipped' });
    band(db, withoutBasis, 0, bandId);
    return { sessionId, withBasis };
  }

  it('gives the planned door its first movement, that setup, and its last performance', () => {
    loggedBandSession('2026-12-09');
    pushWorkoutPlan(
      db,
      {
        startDate: WEEK_MONDAY,
        rationale: 'test block',
        weeks: [
          {
            sessions: [
              {
                title: 'Upper A',
                dayOffset: 2,
                exercises: [
                  { name: 'Z Press', exerciseId: OVERHEAD_PRESS, sets: 3, repTarget: '8' },
                ],
              },
            ],
          },
        ],
      },
      'manual',
    );

    const today = todayView(db, ANCHOR);
    const planned = today.doors.find((door) => door.kind === 'planned');
    expect(planned?.first).toMatchObject({
      name: 'Z Press',
      exerciseId: OVERHEAD_PRESS,
      sets: 3,
      repTarget: '8',
      sessions: 1,
      bestReps: 10,
    });
    // the setup is the one that produced the estimate, not a guess
    expect(planned?.first?.last).toMatchObject({
      date: '2026-12-09',
      reps: 10,
      rir: 2,
      romMm: 300,
      bands: ['heavy band'],
      orientation: 'longways',
      spacers: 2,
      attachmentSummary: 'bar',
      force: { loN: 93, hiN: 156, workJ: 208 },
      forceBasis: 'complete',
    });
    // one recalled set per session, newest first
    expect(planned?.first?.recent).toHaveLength(1);
  });

  it('gives door 01 the last set actually logged, and no first movement', () => {
    loggedBandSession('2026-12-09');

    const today = todayView(db, ANCHOR);
    const oneSet = today.doors[0];
    expect(oneSet?.kind).toBe('one-set');
    expect(oneSet?.first).toBeNull();
    // the skipped set is not a performance: the recall takes the logged one
    expect(oneSet?.last).toMatchObject({ reps: 10, bands: ['heavy band'], date: '2026-12-09' });
  });

  it('states the day work as totals with their basis, and null without one', () => {
    loggedBandSession('2026-12-09');

    const work = todayView(db, ANCHOR).work;
    expect(work).toMatchObject({
      date: '2026-12-09',
      title: 'Upper A',
      setsLogged: 1,
      setsTotal: 2,
      setsSkipped: 1,
      setsWithBands: 1,
      workJ: 208,
      forceLoN: 93,
      forceHiN: 156,
      meanForceN: 124.5,
      feltRpe: 7,
    });
    // 10 × 124.5 N ÷ the band's 343.2 N ceiling → the modelled load on felt's scale
    expect(work?.loadIndex).toBeCloseTo(3.6, 1);
    expect(work?.sets).toHaveLength(2);
  });

  it('says why there is no work total rather than printing a zero', () => {
    const bandId = createEquipment(db, HEAVY_BAND).id;
    const sessionId = session(db, { date: '2026-12-09', title: 'Upper A' });
    const press = exercise(db, sessionId, 0, { exerciseId: OVERHEAD_PRESS, name: 'Z Press' });
    const noRom = set(db, press, 0, {
      state: 'logged',
      reps: 10,
      forceBasis: 'rom_missing',
    });
    band(db, noRom, 0, bandId);

    const work = todayView(db, ANCHOR).work;
    expect(work?.workJ).toBeNull();
    expect(work?.meanForceN).toBeNull();
    expect(work?.loadIndex).toBeNull();
    expect(work?.sets[0]?.forceBasis).toBe('rom_missing');
  });

  it('falls back to the most recent session so the rows still carry values', () => {
    loggedBandSession('2026-12-09');
    // nothing is logged on the anchor day itself
    const today = todayView(db, ANCHOR);
    expect(today.work?.date).toBe('2026-12-09');
    expect(today.lastSessionDate).toBe('2026-12-09');
    expect(today.sessionCount).toBe(1);
  });

  it('divides the load index by the published rating a ladder band carries', () => {
    // the seeded ladder rows publish lbf, not a two-point spec: F(λ_hi) is the
    // rating, so that is the ceiling the modelled mean force is a share of
    const ladder = must(
      db
        .insert(equipment)
        .values({
          label: 'White 38 in band',
          kind: 'band',
          ratedLbfMin: 20,
          ratedLbfMax: 40,
          stiffnessLbf: 40 / (3 - 1 / 9),
          lambdaHi: 3,
          lambdaLo: 1.7653,
          lengthIn: 38,
        })
        .returning({ id: equipment.id })
        .all()[0],
      'ladder band',
    ).id;
    const sessionId = session(db, { date: '2026-12-09', title: 'Upper A' });
    const press = exercise(db, sessionId, 0, { exerciseId: OVERHEAD_PRESS, name: 'Z Press' });
    const banded = set(db, press, 0, { state: 'logged', reps: 10, ...COMPLETE_FORCE });
    band(db, banded, 0, ladder);

    const work = todayView(db, ANCHOR).work;
    // 10 × 124.5 N ÷ the band's 40 lbf (177.9 N) ceiling
    expect(work?.loadIndex).toBeCloseTo(7, 1);
  });

  it('counts a band as used once a logged set has actually pulled it', () => {
    const before = todayView(db, ANCHOR).equipment;
    loggedBandSession('2026-12-09');
    const after = todayView(db, ANCHOR).equipment;
    // one more band owned, and exactly one of them in a stack that was pulled
    expect(after.bands).toBe(before.bands + 1);
    expect(after.used).toBe(before.used + 1);
  });
});

// ---- one session -----------------------------------------------------------

describe('workoutSessions.session', () => {
  let db: Db;

  beforeEach(() => {
    db = freshDb();
  });

  it('returns null for a ref that is not a session', () => {
    expect(sessionByRef(db, 'no-such-ref')).toBeNull();
  });

  it('reads the whole tree: positions, load in words, attachments in order', () => {
    const bandId = createEquipment(db, HEAVY_BAND).id;
    const sessionId = session(db, {
      ref: 'leg-1',
      date: day(-1),
      title: 'Upper A',
      durationMin: 42,
    });
    const press = exercise(db, sessionId, 0, {
      exerciseId: OVERHEAD_PRESS,
      name: 'Z Press',
      targetSets: 3,
      targetReps: '8',
    });
    const bandsSet = set(db, press, 0, {
      state: 'logged',
      reps: 8,
      kg: null,
      rir: 2,
      ...COMPLETE_FORCE,
    });
    band(db, bandsSet, 0, bandId);
    attachment(db, bandsSet, 0, 'bar');
    attachment(db, bandsSet, 1, 'door_anchor');
    set(db, press, 1, { state: 'pending' });

    const tree = sessionByRef(db, 'leg-1');
    expect(tree).not.toBeNull();
    const view = tree as WorkoutSessionTreeView;
    expect(view).toMatchObject({
      ref: 'leg-1',
      title: 'Upper A',
      status: 'complete',
      date: day(-1),
      durationMin: 42,
      feltRpe: null,
      legacy: false,
      setsLogged: 1,
      setsTotal: 2,
      next: { exercisePosition: 0, setPosition: 1 },
      // no mass was recorded, so there is no tonnage total — not 0 kg
      tonnageKg: null,
      workJ: 208,
    });
    expect(view.elapsedMin).toBeNull();
    const first = view.exercises[0]?.sets[0];
    expect(first?.bandSummary).toBe('heavy band single');
    expect(first?.attachmentSummary).toBe('bar + door anchor');
    expect(first?.force).toMatchObject({ loN: 93, hiN: 156, workJ: 208, method: 'neo_hookean_v1' });
    expect(first?.forceBasis).toBe('complete');
    // a band set's load is not a mass
    expect(first?.kg).toBeNull();
    expect(view.exercises[0]?.sets[1]).toMatchObject({ state: 'pending', reps: null, kg: null });
  });

  it('states a missing basis instead of inventing a force interval', () => {
    const bandId = createEquipment(db, HEAVY_BAND).id;
    const sessionId = session(db, { ref: 'no-rom', date: TODAY, status: 'active' });
    const slot = exercise(db, sessionId, 0, { name: 'Band Pushdown' });
    const bandsSet = set(db, slot, 0, {
      state: 'logged',
      reps: 10,
      kg: null,
      forceBasis: 'rom_missing',
    });
    band(db, bandsSet, 0, bandId);

    const view = sessionByRef(db, 'no-rom') as WorkoutSessionTreeView;
    const read = view.exercises[0]?.sets[0];
    expect(read?.force).toBeNull();
    expect(read?.forceBasis).toBe('rom_missing');
    expect(read?.bandSummary).toBe('heavy band single');
    // nothing has a basis, so the session has no work total at all
    expect(view.workJ).toBeNull();
  });

  it('keeps a pending row free of actuals and a skipped row in the receipt', () => {
    const sessionId = session(db, { ref: 'mixed', date: TODAY, status: 'complete' });
    const slot = exercise(db, sessionId, 0, { name: 'Z Press' });
    // a pending row that somehow holds numbers must not read as a performed set
    set(db, slot, 0, { state: 'pending', reps: 8, kg: 20 });
    set(db, slot, 1, { state: 'skipped', reps: 0, kg: 20 });
    set(db, slot, 2, { state: 'logged', reps: 6, kg: 20 });

    const view = sessionByRef(db, 'mixed') as WorkoutSessionTreeView;
    const sets = view.exercises[0]?.sets ?? [];
    expect(sets[0]).toMatchObject({ state: 'pending', reps: null, kg: null });
    expect(sets[1]).toMatchObject({ state: 'skipped', reps: null, kg: null });
    expect(sets[2]).toMatchObject({ state: 'logged', reps: 6, kg: 20 });
    expect(view.setsLogged).toBe(1);
    expect(view.setsTotal).toBe(3);
    expect(view.tonnageKg).toBe(120);
  });

  it('carries the stack setup and a varianced legacy stack verbatim', () => {
    const bandId = createEquipment(db, HEAVY_BAND).id;
    const legacy = JSON.stringify([{ equipmentId: bandId, doubled: 1, orientation: null }]);
    const sessionId = session(db, { ref: 'legacy-1', legacyLogId: 4, status: 'complete' });
    const slot = exercise(db, sessionId, 0, { name: 'Band Pushdown' });
    const bandsSet = set(db, slot, 0, {
      state: 'logged',
      reps: 10,
      doubled: 1,
      orientation: 'longways',
      spacers: 2,
      ropeLoops: 1,
      setupVariance: 1,
      legacyBandSetup: legacy,
      forceBasis: 'spec_missing',
    });
    band(db, bandsSet, 0, bandId);

    const view = sessionByRef(db, 'legacy-1') as WorkoutSessionTreeView;
    expect(view.legacy).toBe(true);
    const read = view.exercises[0]?.sets[0];
    expect(read?.setup).toEqual({
      doubled: true,
      orientation: 'longways',
      spacers: 2,
      platformId: null,
      ropeLoops: 1,
    });
    expect(read?.setupVariance).toBe(true);
    expect(read?.legacyBandSetup).toBe(legacy);
    expect(read?.bandSummary).toBe('heavy band doubled');
  });

  it('reports a recorded cadence, and null when no phase was recorded', () => {
    const sessionId = session(db, { ref: 'tempo', date: TODAY });
    const slot = exercise(db, sessionId, 0, { name: 'Z Press' });
    set(db, slot, 0, {
      state: 'logged',
      reps: 8,
      kg: 20,
      cadenceDownS: 3,
      cadencePauseS: null,
      cadenceUpS: 1,
    });
    set(db, slot, 1, { state: 'logged', reps: 8, kg: 20 });

    const view = sessionByRef(db, 'tempo') as WorkoutSessionTreeView;
    expect(view.exercises[0]?.sets[0]?.cadence).toEqual({ downS: 3, pauseS: null, upS: 1 });
    expect(view.exercises[0]?.sets[1]?.cadence).toBeNull();
  });
});

// ---- history ---------------------------------------------------------------

describe('workoutSessions.history', () => {
  let db: Db;

  beforeEach(() => {
    db = freshDb();
  });

  it('returns no rows on an empty profile, with a real total of zero', () => {
    const history: WorkoutHistoryView = sessionHistory(db);
    expect(history).toEqual({ filter: 'all', rows: [], total: 0 });
  });

  it('is newest first and never includes an abandoned session', () => {
    session(db, { ref: 'newest', date: day(-1), status: 'complete', durationMin: 40 });
    session(db, { ref: 'older', date: day(-4), status: 'complete', durationMin: 30 });
    session(db, { ref: 'discarded', date: TODAY, status: 'abandoned' });

    const history = sessionHistory(db);
    expect(history.rows.map((row) => row.ref)).toEqual(['newest', 'older']);
    expect(history.total).toBe(2);
  });

  it('keeps an unfinished session in the list with no duration and no totals', () => {
    const openId = session(db, { ref: 'open', date: TODAY, status: 'paused' });
    const slot = exercise(db, openId, 0, { name: 'Z Press' });
    set(db, slot, 0, { state: 'pending' });

    const row = sessionHistory(db).rows[0];
    expect(row).toMatchObject({
      ref: 'open',
      status: 'paused',
      durationMin: null,
      tonnageKg: null,
      workJ: null,
      setsLogged: 0,
      setsTotal: 1,
      next: { exercisePosition: 0, setPosition: 0 },
    });
  });

  it('filters by completion and caps the page without lying about the total', () => {
    session(db, { ref: 'done-1', date: day(-1), status: 'complete', durationMin: 30 });
    session(db, { ref: 'done-2', date: day(-2), status: 'complete', durationMin: 30 });
    session(db, { ref: 'open-1', date: day(-3), status: 'active' });

    const complete = sessionHistory(db, { filter: 'complete', limit: 1 });
    expect(complete.rows.map((row) => row.ref)).toEqual(['done-1']);
    expect(complete.total).toBe(2);

    const unfinished = sessionHistory(db, { filter: 'unfinished' });
    expect(unfinished.rows.map((row) => row.ref)).toEqual(['open-1']);
    expect(unfinished.total).toBe(1);
  });
});

// ---- last performance ------------------------------------------------------

describe('workoutSessions.lastPerformance', () => {
  let db: Db;

  beforeEach(() => {
    db = freshDb();
  });

  it('returns null — not a zeroed row — for a movement never performed', () => {
    session(db, { ref: 'other', date: day(-1), status: 'complete' });
    expect(lastPerformance(db, { exerciseId: BENCH })).toBeNull();
    expect(lastPerformance(db, { name: 'Barbell Bench Press' })).toBeNull();
    expect(recentPerformances(db, { exerciseId: BENCH }).performances).toEqual([]);
  });

  it('takes the newest session and the highest set that happened', () => {
    const older = session(db, {
      ref: 'older',
      date: day(-8),
      title: 'Bench A',
      status: 'complete',
    });
    const olderSlot = exercise(db, older, 0, { exerciseId: BENCH, name: 'Barbell Bench Press' });
    set(db, olderSlot, 0, { state: 'logged', reps: 8, kg: 70 });

    const newer = session(db, {
      ref: 'newer',
      date: day(-2),
      title: 'Bench B',
      status: 'complete',
    });
    const newerSlot = exercise(db, newer, 0, { exerciseId: BENCH, name: 'Barbell Bench Press' });
    set(db, newerSlot, 0, { state: 'logged', reps: 10, kg: 60 });
    set(db, newerSlot, 1, { state: 'logged', reps: 6, kg: 65, rir: 1 });

    const last = lastPerformance(db, { exerciseId: BENCH }) as WorkoutLastPerformanceView;
    expect(last).toMatchObject({
      date: day(-2),
      sessionRef: 'newer',
      title: 'Bench B',
      setPosition: 1,
      reps: 6,
      kg: 65,
      rir: 1,
      rpe: null,
      bandSummary: null,
      force: null,
      forceBasis: null,
    });
  });

  it('skips a failed 0-rep top set and reports the last set with reps on it', () => {
    const sessionId = session(db, { ref: 'failed', date: day(-1), status: 'complete' });
    const slot = exercise(db, sessionId, 0, { exerciseId: BENCH, name: 'Barbell Bench Press' });
    set(db, slot, 0, { state: 'logged', reps: 8, kg: 70 });
    set(db, slot, 1, { state: 'logged', reps: 0, kg: 75 });

    const last = lastPerformance(db, { exerciseId: BENCH }) as WorkoutLastPerformanceView;
    expect(last).toMatchObject({ setPosition: 0, reps: 8, kg: 70 });
  });

  it('reports a band performance as its stack in words, with no mass', () => {
    const bandId = createEquipment(db, HEAVY_BAND).id;
    const sessionId = session(db, {
      ref: 'band-day',
      date: day(-3),
      title: 'Band day',
      status: 'complete',
    });
    const slot = exercise(db, sessionId, 0, { name: 'Band Pushdown' });
    const bandsSet = set(db, slot, 0, { state: 'logged', reps: 10, kg: null, ...COMPLETE_FORCE });
    band(db, bandsSet, 0, bandId);

    const last = lastPerformance(db, { name: 'Band Pushdown' }) as WorkoutLastPerformanceView;
    expect(last).toMatchObject({
      sessionRef: 'band-day',
      reps: 10,
      kg: null,
      bandSummary: 'heavy band single',
      forceBasis: 'complete',
    });
    expect(last.force).toMatchObject({ loN: 93, hiN: 156, workJ: 208 });
  });

  it('gives the Exercise screen one recalled set per session, newest first', () => {
    for (const offset of [-1, -4, -9]) {
      const sessionId = session(db, { ref: `p${offset}`, date: day(offset), status: 'complete' });
      const slot = exercise(db, sessionId, 0, { exerciseId: BENCH, name: 'Barbell Bench Press' });
      set(db, slot, 0, { state: 'logged', reps: 8, kg: 60 });
      set(db, slot, 1, { state: 'logged', reps: 5, kg: 70 });
    }

    const recent: WorkoutRecentPerformancesView = recentPerformances(db, { exerciseId: BENCH });
    expect(recent.exercise).toEqual({ exerciseId: BENCH, name: 'Barbell Bench Press' });
    expect(recent.performances.map((row) => row.date)).toEqual([day(-1), day(-4), day(-9)]);
    expect(recent.performances.every((row) => row.setPosition === 1)).toBe(true);
  });

  it('matches a name-only selector against an id-bearing row — the legacy fence', () => {
    // a movement the library does not hold, logged against a library id anyway:
    // a name-only selector must still find it
    const sessionId = session(db, { ref: 'close-grip', date: day(-2), status: 'complete' });
    const slot = exercise(db, sessionId, 0, {
      exerciseId: BENCH,
      name: 'Bench Press (close grip)',
    });
    set(db, slot, 0, { state: 'logged', reps: 5, kg: 90 });

    const byName = lastPerformance(db, { name: 'Bench Press (close grip)' });
    expect(byName).toMatchObject({ reps: 5, kg: 90, sessionRef: 'close-grip' });

    // and an id-bearing selector never falls back to a name: the id decides
    expect(lastPerformance(db, { exerciseId: PULL_UP })).toBeNull();
  });

  it('refuses an unknown exercise id instead of reading it as never performed', () => {
    expect(() => lastPerformance(db, { exerciseId: 9_999 })).toThrowError(
      /not found in the exercise library/,
    );
  });
});

// ---- exercise history ------------------------------------------------------

describe('workoutSessions.exerciseHistory', () => {
  let db: Db;

  beforeEach(() => {
    db = freshDb();
  });

  it('never mixes the two load kinds, and has no point for a missing basis', () => {
    const bandId = createEquipment(db, HEAVY_BAND).id;

    const massDay = session(db, { ref: 'mass', date: day(-10), status: 'complete' });
    const massSlot = exercise(db, massDay, 0, {
      exerciseId: OVERHEAD_PRESS,
      name: 'Overhead Press',
    });
    set(db, massSlot, 0, { state: 'logged', reps: 10, kg: 40 });
    set(db, massSlot, 1, { state: 'logged', reps: 5, kg: 60 });

    const bandDay = session(db, { ref: 'band', date: day(-5), status: 'complete' });
    const bandSlot = exercise(db, bandDay, 0, {
      exerciseId: OVERHEAD_PRESS,
      name: 'Overhead Press',
    });
    const withForce = set(db, bandSlot, 0, {
      state: 'logged',
      reps: 8,
      kg: null,
      ...COMPLETE_FORCE,
    });
    band(db, withForce, 0, bandId);
    // a band set with no basis contributes nothing: it stored no work
    const withoutForce = set(db, bandSlot, 1, {
      state: 'logged',
      reps: 8,
      kg: null,
      forceBasis: 'rom_missing',
    });
    band(db, withoutForce, 0, bandId);
    // a bodyweight set has no e1RM and so no mass point of its own
    set(db, bandSlot, 2, { state: 'logged', reps: 5, kg: 0 });

    const history: ExerciseHistoryView = exerciseHistoryFromSessions(db, {
      exerciseId: OVERHEAD_PRESS,
    });
    expect(history.series.mass).toEqual([
      // the best Epley e1RM of that day: 60 × (1 + 5/30) = 70
      { date: day(-10), kind: 'mass', value: 70, unit: 'kg' },
    ]);
    expect(history.series.band).toEqual([{ date: day(-5), kind: 'band', value: 208, unit: 'J' }]);
    expect(history.points.map((point) => point.kind)).toEqual(['mass', 'band']);
  });

  it('answers an unlogged movement with empty series, not a zero', () => {
    // a library name resolves to its id; the movement still has no points
    const library = exerciseHistoryFromSessions(db, { name: 'Barbell Bench Press' });
    expect(library.exercise).toEqual({ exerciseId: BENCH, name: 'Barbell Bench Press' });
    expect(library.points).toEqual([]);
    expect(library.series).toEqual({ mass: [], band: [] });

    // a name the library does not hold is its own identity, and just as empty
    const unknown = exerciseHistoryFromSessions(db, { name: 'Cable Y-Raise' });
    expect(unknown.exercise).toEqual({ exerciseId: null, name: 'Cable Y-Raise' });
    expect(unknown.series).toEqual({ mass: [], band: [] });
  });
});

// ---- the tRPC surface ------------------------------------------------------

describe('workoutSessions tRPC', () => {
  let db: Db;
  let app: Hono;

  beforeEach(() => {
    db = freshDb();
    app = buildApp(db);
  });

  it('mounts today, session and history', async () => {
    const sessionId = session(db, {
      ref: 'wired',
      date: TODAY,
      status: 'complete',
      durationMin: 30,
    });
    exercise(db, sessionId, 0, { name: 'Z Press', exerciseId: OVERHEAD_PRESS });

    const today = await trpcQuery<WorkoutTodayView>(app, 'workoutSessions.today', { date: TODAY });
    expect(today.date).toBe(TODAY);
    expect(today.sessionCount).toBe(1);

    const tree = await trpcQuery<WorkoutSessionTreeView | null>(app, 'workoutSessions.session', {
      ref: 'wired',
    });
    expect(tree?.ref).toBe('wired');

    expect(await trpcQuery(app, 'workoutSessions.session', { ref: 'missing' })).toBeNull();

    const history = await trpcQuery<WorkoutHistoryView>(app, 'workoutSessions.history', {
      limit: 5,
    });
    expect(history.rows.map((row) => row.ref)).toEqual(['wired']);
    expect(history.total).toBe(1);
  });

  it('reads the recall and trend procedures over the same tree', async () => {
    const sessionId = session(db, { ref: 'bench', date: day(-2), status: 'complete' });
    const slot = exercise(db, sessionId, 0, { exerciseId: BENCH, name: 'Barbell Bench Press' });
    set(db, slot, 0, { state: 'logged', reps: 6, kg: 80 });

    const last = await trpcQuery<WorkoutLastPerformanceView | null>(
      app,
      'workoutSessions.lastPerformance',
      { exerciseId: BENCH },
    );
    expect(last?.reps).toBe(6);

    const recent = await trpcQuery<WorkoutRecentPerformancesView>(
      app,
      'workoutSessions.recentPerformances',
      { exerciseId: BENCH },
    );
    expect(recent.performances).toHaveLength(1);

    const trend = await trpcQuery<ExerciseHistoryView>(app, 'workoutSessions.exerciseHistory', {
      exerciseId: BENCH,
    });
    expect(trend.series.mass).toHaveLength(1);
    expect(trend.series.band).toEqual([]);
  });
});

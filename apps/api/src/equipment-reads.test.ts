// The two equipment reads that used to count only `workout_logs` (W10 follow-up
// card t_61eb090d).
//
// `workout_logs` stopped taking writes in W10 — `log_workout`, the web logger and
// the phone all write the 0017/0018 session tree — so both of these reads went
// stale the moment the owner stopped using the legacy logger:
//
//   • the ladder's CURRENT RUNG (`newestBandStack` behind `bandLadder`), and
//   • the equipment card's USED BY column (`listEquipmentUsage`).
//
// The fences here are the ones that would have caught it:
//
//   • a stack logged only through the session tree decides the current rung, with
//     an empty archive;
//   • the newest band set is the one the tree's own recency order names (date,
//     then end/creation, then session, then exercise position, then set
//     position), and an abandoned session never decides it;
//   • a varianced migrated set (§13) reports its per-band disagreement instead of
//     hoisting one entry's setup — and a mixed stack therefore has no rung;
//   • a stack that exists only in the archive still decides the rung (read-only,
//     not dead);
//   • USED BY counts tree sets and archive rows, once per set, and does not
//     double-count the set a migrated session and its archive row share.

import { bandIdForLabel, type LadderBandId } from '@healthforge/shared/utils';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from './db/client';
import { migrateWorkoutLogs } from './db/migrate-workout-logs';
import {
  workoutSessionExercises,
  workoutSessions,
  workoutSetBands,
  workoutSets,
} from './db/schema';
import { bandLadder, newestBandStack } from './features/equipment/ladder';
import { listEquipment, listEquipmentUsage } from './features/equipment/service';
import { logWorkoutSession } from './features/workouts/service';
import { abandonSession, openSession, upsertSet } from './features/workouts/sessions';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

const OLDER = '2026-12-10';
const TODAY = '2026-12-14';
const LATER = '2026-12-20';

function freshDb(): Db {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  return db;
}

/** The seeded kit (migration 0012): the owner's five bands, found by their label. */
function bandIds(db: Db): Map<LadderBandId, number> {
  const ids = new Map<LadderBandId, number>();
  for (const item of listEquipment(db)) {
    if (item.kind !== 'band') continue;
    const bandId = bandIdForLabel(item.label);
    if (bandId !== null) ids.set(bandId, item.id);
  }
  return ids;
}

function idOf(ids: Map<LadderBandId, number>, bandId: LadderBandId): number {
  const id = ids.get(bandId);
  if (id === undefined) throw new Error(`fixture: the seeded kit has no ${bandId} band`);
  return id;
}

interface TreeSet {
  /** the exercise slot the write lands in */
  exercise: number;
  position: number;
  bands: number[];
  doubled?: boolean;
  orientation?: 'longways' | 'shortways';
  spacers?: number;
  romMm?: number;
}

/** Write one logged band set through the live session service (the W2 write path). */
function logBandSet(
  db: Db,
  ref: string,
  date: string,
  sets: TreeSet[],
  title = 'Band day',
): string {
  openSession(db, { ref, date, title });
  for (const entry of sets) {
    upsertSet(db, {
      ref,
      exercise: { position: entry.exercise, name: 'Band row' },
      position: entry.position,
      state: 'logged',
      reps: 12,
      bands: entry.bands.map((equipmentId) => ({ equipmentId })),
      romMm: entry.romMm ?? 300,
      setup: {
        doubled: entry.doubled ?? false,
        orientation: entry.orientation ?? null,
        spacers: entry.spacers ?? null,
      },
    });
  }
  return ref;
}

function archiveRows(db: Db): number {
  return (db.$client.prepare('SELECT COUNT(*) AS n FROM workout_logs').get() as { n: number }).n;
}

describe('the ladder current rung reads the session tree', () => {
  let db: Db;
  let bands: Map<LadderBandId, number>;

  beforeEach(() => {
    db = freshDb();
    bands = bandIds(db);
  });

  it('takes the current rung from a stack logged only on the session tree', () => {
    expect(bandLadder(db).current).toBeNull();

    logBandSet(db, 'tree-only-rung', TODAY, [
      { exercise: 0, position: 0, bands: [idOf(bands, 'white'), idOf(bands, 'yellow')] },
    ]);

    // the archive is empty: this is exactly the case that used to read "no rung"
    expect(archiveRows(db)).toBe(0);
    const view = bandLadder(db);
    expect(view.current?.label).toBe('White + Yellow');
    expect(view.next?.label).toBe('White + Yellow + Orange');
    expect(view.steps.filter((step) => step.current)).toHaveLength(1);
  });

  it('reads the setup the live path stored: the doubling is the set’s, on every band', () => {
    logBandSet(db, 'tree-doubled', TODAY, [
      {
        exercise: 0,
        position: 0,
        bands: [idOf(bands, 'white'), idOf(bands, 'yellow')],
        doubled: true,
        orientation: 'longways',
        spacers: 2,
      },
    ]);

    const stack = newestBandStack(db);
    expect(stack?.stack).toEqual([
      {
        equipmentId: idOf(bands, 'white'),
        doubled: true,
        orientation: 'longways',
        spacers: 2,
        attachment: null,
      },
      {
        equipmentId: idOf(bands, 'yellow'),
        doubled: true,
        orientation: 'longways',
        spacers: 2,
        attachment: null,
      },
    ]);
    // doubling scales the published range only, so the rung is unchanged
    expect(stack?.romMm).toBe(300);
    expect(bandLadder(db).current?.label).toBe('White + Yellow');
  });

  it('picks the newest band set by date, then slot, then position — never an abandoned one', () => {
    // older date, a higher-rung stack: recency, not heaviness, decides
    logBandSet(db, 'recency-older', OLDER, [
      { exercise: 0, position: 0, bands: [idOf(bands, 'heavy-green')] },
    ]);
    // the same day's session, two slots: the later exercise's last set wins
    logBandSet(db, 'recency-today', TODAY, [
      { exercise: 0, position: 0, bands: [idOf(bands, 'orange')] },
      { exercise: 1, position: 0, bands: [idOf(bands, 'white'), idOf(bands, 'yellow')] },
    ]);
    // a discarded session dated later is not work
    logBandSet(db, 'recency-abandoned', LATER, [
      { exercise: 0, position: 0, bands: [idOf(bands, 'heavy-green'), idOf(bands, 'light-green')] },
    ]);
    abandonSession(db, { ref: 'recency-abandoned', version: 0, confirm: true });

    expect(bandLadder(db).current?.label).toBe('White + Yellow');
  });

  it('reports a varianced migrated set’s disagreement instead of picking one entry', () => {
    // §13: the entries disagreed (White doubled longways, Yellow singled
    // shortways), so the set keeps setup_variance = 1 and every entry verbatim —
    // the hoisted columns are the agree-nothing defaults.
    const ref = 'legacy:1001';
    const sessionId = Number(
      db
        .insert(workoutSessions)
        .values({ ref, date: TODAY, title: 'Migrated band day', status: 'complete' })
        .returning({ id: workoutSessions.id })
        .get().id,
    );
    const slotId = Number(
      db
        .insert(workoutSessionExercises)
        .values({ sessionId, position: 0, name: 'Band row' })
        .returning({ id: workoutSessionExercises.id })
        .get().id,
    );
    const white = idOf(bands, 'white');
    const yellow = idOf(bands, 'yellow');
    const setId = Number(
      db
        .insert(workoutSets)
        .values({
          sessionExerciseId: slotId,
          position: 0,
          state: 'logged',
          reps: 12,
          romMm: 300,
          doubled: 0,
          setupVariance: 1,
          legacyBandSetup: JSON.stringify([
            {
              equipmentId: white,
              doubled: 1,
              orientation: 'longways',
              attachment: null,
              spacers: 2,
            },
            {
              equipmentId: yellow,
              doubled: 0,
              orientation: 'shortways',
              attachment: null,
              spacers: 0,
            },
          ]),
        })
        .returning({ id: workoutSets.id })
        .get().id,
    );
    for (const [position, equipmentId] of [white, yellow].entries()) {
      db.insert(workoutSetBands).values({ setId, position, equipmentId }).run();
    }

    // each band keeps its own setup: nothing is hoisted onto the whole stack
    expect(newestBandStack(db)?.stack).toEqual([
      {
        equipmentId: white,
        doubled: true,
        orientation: 'longways',
        spacers: 2,
        attachment: null,
      },
      {
        equipmentId: yellow,
        doubled: false,
        orientation: 'shortways',
        spacers: 0,
        attachment: null,
      },
    ]);
    // a mixed stack has no rung (stepForStack refuses it). Hoisting the first
    // entry — "both doubled" — would have invented the White + Yellow rung.
    expect(bandLadder(db).current).toBeNull();
  });

  it('applies the hoisted setup to every band of an agreeing migrated set', () => {
    const ref = 'legacy:1002';
    const sessionId = Number(
      db
        .insert(workoutSessions)
        .values({ ref, date: TODAY, title: 'Migrated band day', status: 'complete' })
        .returning({ id: workoutSessions.id })
        .get().id,
    );
    const slotId = Number(
      db
        .insert(workoutSessionExercises)
        .values({ sessionId, position: 0, name: 'Band row' })
        .returning({ id: workoutSessionExercises.id })
        .get().id,
    );
    const white = idOf(bands, 'white');
    const yellow = idOf(bands, 'yellow');
    const setId = Number(
      db
        .insert(workoutSets)
        .values({
          sessionExerciseId: slotId,
          position: 0,
          state: 'logged',
          reps: 12,
          doubled: 1,
          orientation: 'longways',
          spacers: 4,
          setupVariance: 0,
          legacyBandSetup: null,
        })
        .returning({ id: workoutSets.id })
        .get().id,
    );
    for (const [position, equipmentId] of [white, yellow].entries()) {
      db.insert(workoutSetBands).values({ setId, position, equipmentId }).run();
    }

    const stack = newestBandStack(db);
    expect(stack?.stack.map((item) => [item.equipmentId, item.doubled, item.orientation])).toEqual([
      [white, true, 'longways'],
      [yellow, true, 'longways'],
    ]);
    expect(stack?.stack.every((item) => item.spacers === 4)).toBe(true);
    expect(bandLadder(db).current?.label).toBe('White + Yellow');
  });

  it('keeps the archive as the fallback for a stack that exists only there', () => {
    const white = idOf(bands, 'white');
    const orange = idOf(bands, 'orange');
    logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Legacy band day',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: white, doubled: false }] },
            },
            {
              reps: 10,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: orange, doubled: false }] },
            },
          ],
        },
      ],
    });

    // nothing in the session tree at all: the archive row is the only evidence
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS n FROM workout_sessions').get() as { n: number }).n,
    ).toBe(0);
    expect(bandLadder(db).current?.label).toBe('Orange');
  });

  it('prefers the tree when both hold a stack, and reads no rung rather than the older one', () => {
    const white = idOf(bands, 'white');
    // the archive says White; the newer tree session says White + Yellow
    logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Legacy band day',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: white, doubled: false }] },
            },
          ],
        },
      ],
    });
    logBandSet(db, 'tree-newer', TODAY, [
      { exercise: 0, position: 0, bands: [white, idOf(bands, 'yellow')] },
    ]);

    expect(bandLadder(db).current?.label).toBe('White + Yellow');
  });
});

describe('the equipment USED BY column reads both tables', () => {
  let db: Db;
  let bands: Map<LadderBandId, number>;
  let white: number;
  let yellow: number;
  let orange: number;

  beforeEach(() => {
    db = freshDb();
    bands = bandIds(db);
    white = idOf(bands, 'white');
    yellow = idOf(bands, 'yellow');
    orange = idOf(bands, 'orange');
  });

  function usage(): Map<number, number> {
    return new Map(listEquipmentUsage(db).map((row) => [row.equipmentId, row.sets]));
  }

  it('counts logged tree sets, once each, and ignores pending and abandoned ones', () => {
    // two logged sets: White + Yellow, then White
    logBandSet(db, 'usage-tree', TODAY, [
      { exercise: 0, position: 0, bands: [white, yellow] },
      { exercise: 0, position: 1, bands: [white] },
    ]);
    // an abandoned session is not what the owner did
    logBandSet(db, 'usage-abandoned', TODAY, [{ exercise: 0, position: 0, bands: [orange] }]);
    abandonSession(db, { ref: 'usage-abandoned', version: 0, confirm: true });
    // a pending row carries no stack — and a band row on one still does not count
    const sessionId = (
      db.$client.prepare("SELECT id FROM workout_sessions WHERE ref = 'usage-tree'").get() as {
        id: number;
      }
    ).id;
    const slotId = Number(
      db
        .insert(workoutSessionExercises)
        .values({ sessionId, position: 1, name: 'Band row' })
        .returning({ id: workoutSessionExercises.id })
        .get().id,
    );
    const pending = Number(
      db
        .insert(workoutSets)
        .values({ sessionExerciseId: slotId, position: 0, state: 'pending' })
        .returning({ id: workoutSets.id })
        .get().id,
    );
    db.insert(workoutSetBands).values({ setId: pending, position: 0, equipmentId: orange }).run();

    expect(archiveRows(db)).toBe(0);
    const counts = usage();
    expect(counts.get(white)).toBe(2);
    expect(counts.get(yellow)).toBe(1);
    expect(counts.get(orange)).toBeUndefined();
  });

  it('counts a set’s band rows and its legacy JSON once, not twice', () => {
    // one varianced migrated set: the band rows AND the JSON name the same bands
    const sessionId = Number(
      db
        .insert(workoutSessions)
        .values({ ref: 'legacy:2001', date: TODAY, title: 'Migrated', status: 'complete' })
        .returning({ id: workoutSessions.id })
        .get().id,
    );
    const slotId = Number(
      db
        .insert(workoutSessionExercises)
        .values({ sessionId, position: 0, name: 'Band row' })
        .returning({ id: workoutSessionExercises.id })
        .get().id,
    );
    const setId = Number(
      db
        .insert(workoutSets)
        .values({
          sessionExerciseId: slotId,
          position: 0,
          state: 'logged',
          reps: 12,
          setupVariance: 1,
          legacyBandSetup: JSON.stringify([
            { equipmentId: white, doubled: 1 },
            { equipmentId: yellow, doubled: 0 },
          ]),
        })
        .returning({ id: workoutSets.id })
        .get().id,
    );
    for (const [position, equipmentId] of [white, yellow].entries()) {
      db.insert(workoutSetBands).values({ setId, position, equipmentId }).run();
    }

    const counts = usage();
    expect(counts.get(white)).toBe(1);
    expect(counts.get(yellow)).toBe(1);
  });

  it('keeps the archive’s pre-rebuild counts and does not re-count a migrated row', () => {
    // archive-only history: one log, one set carrying Orange
    logWorkoutSession(db, {
      date: OLDER,
      sessionTitle: 'Legacy only',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: orange, doubled: false }] },
            },
          ],
        },
      ],
    });
    // a migrated log: its session exists, and says the set carried White
    logWorkoutSession(db, {
      date: TODAY,
      sessionTitle: 'Migrated',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: white, doubled: false }] },
            },
          ],
        },
      ],
    });
    const migratedLogId = (
      db.$client.prepare("SELECT id FROM workout_logs WHERE session_title = 'Migrated'").get() as {
        id: number;
      }
    ).id;
    const sessionId = Number(
      db
        .insert(workoutSessions)
        .values({
          ref: `legacy:${migratedLogId}`,
          date: TODAY,
          title: 'Migrated',
          status: 'complete',
          legacyLogId: migratedLogId,
        })
        .returning({ id: workoutSessions.id })
        .get().id,
    );
    const slotId = Number(
      db
        .insert(workoutSessionExercises)
        .values({ sessionId, position: 0, name: 'Band row' })
        .returning({ id: workoutSessionExercises.id })
        .get().id,
    );
    const setId = Number(
      db
        .insert(workoutSets)
        .values({ sessionExerciseId: slotId, position: 0, state: 'logged', reps: 12, romMm: 300 })
        .returning({ id: workoutSets.id })
        .get().id,
    );
    db.insert(workoutSetBands).values({ setId, position: 0, equipmentId: white }).run();

    const counts = usage();
    // the pre-rebuild log keeps its count...
    expect(counts.get(orange)).toBe(1);
    // ...and the migrated set counts once (the tree), not again from its log row
    expect(counts.get(white)).toBe(1);
    expect(archiveRows(db)).toBe(2);
  });

  it('counts a band a live session added after the rebuild alongside the archive', () => {
    logWorkoutSession(db, {
      date: OLDER,
      sessionTitle: 'Legacy only',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: white, doubled: false }] },
            },
          ],
        },
      ],
    });
    logBandSet(db, 'usage-live', TODAY, [{ exercise: 0, position: 0, bands: [white] }]);

    expect(usage().get(white)).toBe(2);
  });

  it('answers in equipment-id order with nothing invented for an unused row', () => {
    logBandSet(db, 'usage-order', TODAY, [{ exercise: 0, position: 0, bands: [white, yellow] }]);
    const rows = listEquipmentUsage(db);
    expect(rows.map((row) => row.sets)).toEqual([1, 1]);
    expect(rows.map((row) => row.equipmentId)).toEqual([white, yellow].sort((a, b) => a - b));
    // a kit row nobody has put on has no entry at all — not a zero
    expect(rows.some((row) => row.equipmentId === orange)).toBe(false);
  });
});

describe('the real backfill leaves both answers where they were', () => {
  // `migrateWorkoutLogs` copies the archive into the tree and links each session
  // back through `legacy_log_id`. Both reads must answer the same before and
  // after it: a set counted twice would show up here as a larger count, and the
  // tree-first order would have to name the same newest stack the archive scan
  // named. This is the end-to-end version of the two hand-built fixtures above.
  let db: Db;
  let white: number;
  let yellow: number;

  function seedArchive(): void {
    db = freshDb();
    const bands = bandIds(db);
    white = idOf(bands, 'white');
    yellow = idOf(bands, 'yellow');
    const orange = idOf(bands, 'orange');
    logWorkoutSession(db, {
      date: '2026-11-02',
      sessionTitle: 'Old band day',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: white, doubled: false }] },
            },
            {
              reps: 10,
              kg: 0,
              equipment: {
                romMm: 300,
                stack: [
                  { equipmentId: white, doubled: false },
                  { equipmentId: yellow, doubled: false },
                ],
              },
            },
          ],
        },
      ],
    });
    logWorkoutSession(db, {
      date: '2026-11-09',
      sessionTitle: 'Newer band day',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 8,
              kg: 0,
              equipment: { romMm: 300, stack: [{ equipmentId: orange, doubled: false }] },
            },
          ],
        },
      ],
    });
  }

  function counts(): Map<number, number> {
    return new Map(listEquipmentUsage(db).map((row) => [row.equipmentId, row.sets]));
  }

  it('answers the same from the archive alone, before any backfill', () => {
    seedArchive();
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS n FROM workout_sessions').get() as { n: number }).n,
    ).toBe(0);
    expect(bandLadder(db).current?.label).toBe('Orange');
    expect(counts().get(white)).toBe(2);
    expect(counts().get(yellow)).toBe(1);
  });

  it('answers the same from the migrated tree, counting each set once', () => {
    seedArchive();
    const result = migrateWorkoutLogs(db);
    expect(result.inserted.sessions).toBe(2);
    expect(result.inserted.sets).toBe(3);
    expect(result.varianceSets).toBe(0);
    expect(archiveRows(db)).toBe(2);

    expect(bandLadder(db).current?.label).toBe('Orange');
    expect(counts().get(white)).toBe(2);
    expect(counts().get(yellow)).toBe(1);
  });
});

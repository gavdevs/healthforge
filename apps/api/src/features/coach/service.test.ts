// The coach's two writes (card t_9692af91): the if-then ritual keeps one row
// per training day and is reversible, and a coach note is appended beside a
// logged set — the stored sets must come out of the write byte-identical.

import { beforeEach, describe, expect, it } from 'vitest';

import { createDb, type Db, migrateDb } from '../../db/client';
import { workoutLogs } from '../../db/schema';
import { appendCoachNote, coachNoteList, ifThenPlan, setIfThenPlan } from './service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

function migrated(): Db {
  const db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  return db;
}

function logSession(db: Db): number {
  const row = db
    .insert(workoutLogs)
    .values({
      date: '2026-12-08',
      sessionTitle: 'Push A',
      exercises: [
        {
          exerciseIndex: 0,
          name: 'Z Press',
          sets: [
            { setIndex: 0, reps: 6, kg: 0, rpe: 7 },
            { setIndex: 1, reps: 5, kg: 0, rpe: 8 },
          ],
        },
      ],
    })
    .returning({ id: workoutLogs.id })
    .get();
  return row.id;
}

describe('if-then plan', () => {
  let db: Db;

  beforeEach(() => {
    db = migrated();
  });

  it('is empty before anything is set', () => {
    expect(ifThenPlan(db)).toEqual({ days: [], updatedAt: null });
  });

  it('upserts one row per training day, Monday first', () => {
    const first = setIfThenPlan(db, {
      days: [
        { day: 'thursday', cue: 'after work', action: 'Pull session' },
        { day: 'tuesday', cue: 'after work', action: 'Push session' },
      ],
    });
    expect(first.replaced).toEqual([]);
    expect(first.plan.days).toEqual([
      { day: 'tuesday', cue: 'after work', action: 'Push session' },
      { day: 'thursday', cue: 'after work', action: 'Pull session' },
    ]);

    // a re-set replaces the day instead of stacking a second intention on it
    const second = setIfThenPlan(db, {
      days: [{ day: 'tuesday', cue: 'lunch break', action: 'Push session' }],
    });
    expect(second.replaced).toEqual([
      { day: 'tuesday', cue: 'after work', action: 'Push session' },
    ]);
    expect(second.plan.days).toEqual([
      { day: 'tuesday', cue: 'lunch break', action: 'Push session' },
      { day: 'thursday', cue: 'after work', action: 'Pull session' },
    ]);
    const rows = db.$client.prepare('SELECT COUNT(*) AS c FROM if_then_plans').get() as {
      c: number;
    };
    expect(rows.c).toBe(2);
  });

  it('is reversible: clear removes the day and reports what it removed', () => {
    setIfThenPlan(db, {
      days: [
        { day: 'monday', cue: 'before breakfast', action: 'Mobility' },
        { day: 'saturday', cue: 'morning', action: 'Squat session' },
      ],
    });
    const cleared = setIfThenPlan(db, { clear: ['saturday'] });
    expect(cleared.cleared).toEqual([{ day: 'saturday', cue: 'morning', action: 'Squat session' }]);
    expect(cleared.plan.days).toEqual([
      { day: 'monday', cue: 'before breakfast', action: 'Mobility' },
    ]);

    // writing the reported prior row back restores the plan exactly
    const restored = setIfThenPlan(db, { days: cleared.cleared });
    expect(restored.plan.days).toEqual([
      { day: 'monday', cue: 'before breakfast', action: 'Mobility' },
      { day: 'saturday', cue: 'morning', action: 'Squat session' },
    ]);
    expect(restored.replaced).toEqual([]);
  });

  it('writes and clears in one call, and clears a day that is not set without error', () => {
    setIfThenPlan(db, { days: [{ day: 'friday', cue: 'after work', action: 'Arms' }] });
    const result = setIfThenPlan(db, {
      days: [{ day: 'wednesday', cue: 'after work', action: 'Legs' }],
      clear: ['friday', 'sunday'],
    });
    expect(result.cleared).toEqual([{ day: 'friday', cue: 'after work', action: 'Arms' }]);
    expect(result.plan.days).toEqual([{ day: 'wednesday', cue: 'after work', action: 'Legs' }]);
  });
});

describe('coach note', () => {
  let db: Db;

  beforeEach(() => {
    db = migrated();
  });

  it('appends beside a logged session and leaves its sets untouched', () => {
    const logId = logSession(db);
    const before = db.$client.prepare('SELECT * FROM workout_logs WHERE id = ?').get(logId);

    const note = appendCoachNote(db, {
      workoutLogId: logId,
      exerciseName: 'Z Press',
      note: 'Second set slowed down — keep the same band next week.',
    });
    expect(note.workoutLogId).toBe(logId);
    expect(note.date).toBe('2026-12-08');
    expect(note.sessionTitle).toBe('Push A');
    expect(note.exerciseName).toBe('Z Press');
    expect(note.author).toBe('coach');

    // append-only: the logged session is byte-identical afterwards
    const after = db.$client.prepare('SELECT * FROM workout_logs WHERE id = ?').get(logId);
    expect(after).toEqual(before);

    // and a second note is a second row, never an edit
    appendCoachNote(db, { workoutLogId: logId, note: 'Next session: add a rep.' });
    const notes = coachNoteList(db, { workoutLogId: logId });
    expect(notes).toHaveLength(2);
    expect(notes[0]?.note).toBe('Next session: add a rep.');
    expect(notes[1]?.note).toContain('Second set slowed down');
  });

  it('takes a free-standing note for a day with no logged session', () => {
    const note = appendCoachNote(db, { note: 'Rest day — walk, do not train.' });
    expect(note.workoutLogId).toBeNull();
    expect(note.sessionTitle).toBeNull();
    // defaults to the server's today, the only "today" that exists
    expect(note.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('refuses a note about a session that does not exist', () => {
    expect(() => appendCoachNote(db, { workoutLogId: 999, note: 'nothing to attach to' })).toThrow(
      /no workout log 999/,
    );
  });

  it('refuses a date that disagrees with the named log', () => {
    const logId = logSession(db);
    expect(() =>
      appendCoachNote(db, { workoutLogId: logId, date: '2026-12-09', note: 'wrong day' }),
    ).toThrow(/is dated 2026-12-08, not 2026-12-09/);
  });

  it('lists newest first and filters by date', () => {
    appendCoachNote(db, { date: '2026-12-07', note: 'older' });
    appendCoachNote(db, { date: '2026-12-09', note: 'newer' });
    const all = coachNoteList(db);
    expect(all.map((note) => note.note)).toEqual(['newer', 'older']);
    expect(coachNoteList(db, { date: '2026-12-07' }).map((note) => note.note)).toEqual(['older']);
    expect(coachNoteList(db, { limit: 1 }).map((note) => note.note)).toEqual(['newer']);
  });
});

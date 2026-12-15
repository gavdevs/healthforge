import { describe, expect, it } from 'vitest';

import { exerciseView, sessionTree, setView } from './__fixtures__/session';
import {
  flatOf,
  nextFlat,
  previousLoggedSet,
  sessionSets,
  setAtFlat,
  setOrdinal,
} from './sessionAddress';

/**
 * The one-number address a set has on the session screen (§5.2), and the reason it
 * is a number rather than a pair: a route needs one segment, and the plan counts
 * sets through the whole session ("set 3 of 18").
 */
describe('the flat set address', () => {
  const session = sessionTree({
    exercises: [
      exerciseView({
        position: 0,
        name: 'Z Press',
        sets: [
          setView({ position: 0, state: 'logged' }),
          setView({ position: 1, state: 'logged' }),
          setView({ position: 2, state: 'pending', reps: null, bands: [], bandSummary: null }),
        ],
      }),
      exerciseView({
        position: 1,
        name: 'Floor Press',
        exerciseId: 9,
        targetReps: '12',
        sets: [
          setView({ position: 0, state: 'pending', reps: null, bands: [], bandSummary: null }),
        ],
      }),
    ],
  });

  it('numbers the sets in reading order across the whole session', () => {
    expect(sessionSets(session)).toEqual([
      { exercisePosition: 0, setPosition: 0, flat: 0 },
      { exercisePosition: 0, setPosition: 1, flat: 1 },
      { exercisePosition: 0, setPosition: 2, flat: 2 },
      { exercisePosition: 1, setPosition: 0, flat: 3 },
    ]);
  });

  it('resolves a flat address back to the slot and the row', () => {
    const slot = setAtFlat(session, 2);
    expect(slot?.exercise.name).toBe('Z Press');
    expect(slot?.set.state).toBe('pending');
    expect(slot?.ref).toEqual({ exercisePosition: 0, setPosition: 2, flat: 2 });

    expect(setAtFlat(session, 3)?.exercise.name).toBe('Floor Press');
  });

  it('answers null — not a blank set — for an address the session does not have', () => {
    expect(setAtFlat(session, 4)).toBeNull();
    expect(setAtFlat(session, -1)).toBeNull();
    expect(setAtFlat(session, 1.5)).toBeNull();
    expect(setAtFlat(session, Number.NaN)).toBeNull();
  });

  it('finds a set by its two coordinates', () => {
    expect(flatOf(session, 1, 0)).toBe(3);
    expect(flatOf(session, 1, 4)).toBeNull();
  });

  it('maps the server’s next pointer to the address the screen marks NEXT', () => {
    expect(nextFlat(session)).toBeNull();
    expect(nextFlat({ ...session, next: { exercisePosition: 0, setPosition: 2 } })).toBe(2);
    // a next pointer that names no row is null, never a guessed index
    expect(nextFlat({ ...session, next: { exercisePosition: 5, setPosition: 0 } })).toBeNull();
  });

  it('prints the ordinal the plan uses on Today’s resume row', () => {
    expect(setOrdinal(session, 2)).toBe('set 3 of 4');
  });

  it('keeps a stable address when a set is appended to a later slot', () => {
    const grown = sessionTree({
      exercises: [
        exerciseView({ position: 0, sets: [setView({ position: 0 })] }),
        exerciseView({
          position: 1,
          name: 'Floor Press',
          sets: [setView({ position: 0 }), setView({ position: 1 })],
        }),
      ],
    });
    const before = flatOf(grown, 0, 0);
    const withExtra = {
      ...grown,
      exercises: grown.exercises.map((exercise) =>
        exercise.position === 1
          ? { ...exercise, sets: [...exercise.sets, setView({ position: 2 })] }
          : exercise,
      ),
    };
    expect(flatOf(withExtra, 0, 0)).toBe(before);
  });

  it('hands a pending set the row it should open with: the last logged one in its slot', () => {
    const pendingAtTwo = sessionTree({
      exercises: [
        exerciseView({
          position: 0,
          sets: [
            setView({ position: 0, reps: 8 }),
            setView({ position: 1, state: 'skipped', reps: null }),
            setView({ position: 2, state: 'pending', reps: null }),
          ],
        }),
        exerciseView({
          position: 1,
          name: 'Floor Press',
          sets: [setView({ position: 0, reps: 12, kg: 45 })],
        }),
      ],
    });

    // set 3 opens with set 1 — the skipped row in between records nothing
    expect(previousLoggedSet(pendingAtTwo, 2)?.reps).toBe(8);
    // the first set of a session has nothing before it, and neither has nothing at all
    expect(previousLoggedSet(pendingAtTwo, 0)).toBeNull();
    expect(previousLoggedSet(null, 0)).toBeNull();
    expect(previousLoggedSet(pendingAtTwo, 99)).toBeNull();
  });
});

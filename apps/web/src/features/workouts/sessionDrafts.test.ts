import type { SetUpsertInput } from '@healthforge/shared/schemas';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dropKept, type KeptSet, keepSet, keptKey, readKept } from './sessionDrafts';

/**
 * The sets a session is holding because the server has not confirmed them (§5.2's
 * `kept here`, §8.4's ordering). The payload is kept whole, because a draft that
 * has to be rebuilt from a form is how a retry silently changes what was recorded.
 */
function payload(position: number, reps: number): Omit<SetUpsertInput, 'ref'> {
  return {
    exercise: { position: 0, name: 'Z Press', exerciseId: 7 },
    position,
    state: 'logged',
    reps,
    kg: null,
    romMm: 300,
    bands: [{ equipmentId: 1 }],
  };
}

function entry(flat: number, reps: number, at: number): KeptSet {
  return { flat, payload: payload(flat, reps), at };
}

describe('the sets kept in this browser', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('starts empty', () => {
    expect(readKept('ref-upper-a')).toEqual([]);
  });

  it('holds a set and hands it back with the body it was written with', () => {
    keepSet('ref-upper-a', entry(2, 8, 1_000));
    const kept = readKept('ref-upper-a');
    expect(kept).toHaveLength(1);
    expect(kept[0]?.payload.reps).toBe(8);
    expect(kept[0]?.payload.bands).toEqual([{ equipmentId: 1 }]);
  });

  it('keeps the retries in the order they were taken', () => {
    keepSet('ref', entry(3, 8, 3_000));
    keepSet('ref', entry(1, 8, 1_000));
    keepSet('ref', entry(2, 8, 2_000));
    expect(readKept('ref').map((row) => row.flat)).toEqual([1, 2, 3]);
  });

  it('replaces an earlier attempt at the same set rather than queueing a second row', () => {
    keepSet('ref', entry(2, 8, 1_000));
    keepSet('ref', entry(2, 6, 2_000));
    const kept = readKept('ref');
    expect(kept).toHaveLength(1);
    expect(kept[0]?.payload.reps).toBe(6);
  });

  it('forgets a set once the server has it', () => {
    keepSet('ref', entry(1, 8, 1_000));
    keepSet('ref', entry(2, 8, 2_000));
    expect(dropKept('ref', 1).map((row) => row.flat)).toEqual([2]);
    expect(readKept('ref').map((row) => row.flat)).toEqual([2]);
  });

  it('keeps the kept sets per session, so two sessions cannot share a draft', () => {
    keepSet('a', entry(1, 8, 1_000));
    expect(readKept('b')).toEqual([]);
    expect(keptKey('a')).not.toBe(keptKey('b'));
  });

  it('ignores an unreadable store instead of throwing', () => {
    localStorage.setItem(keptKey('broken'), 'not json');
    expect(readKept('broken')).toEqual([]);
    localStorage.setItem(keptKey('wrong-shape'), '{"flat":1}');
    expect(readKept('wrong-shape')).toEqual([]);
  });
});

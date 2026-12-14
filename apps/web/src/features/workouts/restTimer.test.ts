import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  adjustRest,
  beginRest,
  DEFAULT_REST_S,
  isResting,
  readRest,
  restKey,
  restRemaining,
  startRest,
  writeRest,
} from './restTimer';

/**
 * The rest block (§5.2): a countdown that exists only while resting, survives a
 * reload, and names the set it is before rather than counting abstractly.
 *
 * Every case pins a *time*, never an interval callback: the state is an epoch and
 * a length, so the remaining seconds are computable at any moment — which is what
 * makes a reload mid-rest show the right number.
 */
describe('the rest countdown', () => {
  const T0 = 1_700_000_000_000;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('starts at the default length and counts down against the clock', () => {
    const state = startRest(4, T0);
    expect(state.seconds).toBe(DEFAULT_REST_S);
    expect(restRemaining(state, T0)).toBe(DEFAULT_REST_S);
    expect(restRemaining(state, T0 + 30_000)).toBe(DEFAULT_REST_S - 30);
    expect(isResting(state, T0 + 30_000)).toBe(true);
  });

  it('floors at zero — a finished rest is zero seconds, not a negative', () => {
    const state = startRest(4, T0, 60);
    expect(restRemaining(state, T0 + 90_000)).toBe(0);
    expect(isResting(state, T0 + 90_000)).toBe(false);
  });

  it('extends and shrinks by fifteen seconds from now', () => {
    const state = startRest(4, T0, 60);
    const extended = adjustRest(state, 15, T0 + 20_000);
    expect(restRemaining(extended, T0 + 20_000)).toBe(55);
    const shorter = adjustRest(state, -15, T0 + 20_000);
    expect(restRemaining(shorter, T0 + 20_000)).toBe(25);
  });

  it('restarts a finished rest rather than re-adding time to a clock that ran out', () => {
    const state = startRest(4, T0, 30);
    const restarted = adjustRest(state, 15, T0 + 600_000);
    expect(restRemaining(restarted, T0 + 600_000)).toBe(15);
    expect(isResting(restarted, T0 + 600_000)).toBe(true);
  });

  it('cannot be shrunk below nothing', () => {
    const state = startRest(4, T0, 10);
    expect(restRemaining(adjustRest(state, -15, T0), T0)).toBe(0);
  });

  it('survives a reload: the remaining seconds come from the stored epoch', () => {
    beginRest('ref-upper-a', 4, T0);
    const reloaded = readRest('ref-upper-a');
    expect(reloaded).not.toBeNull();
    if (reloaded === null) return;
    expect(reloaded.next).toBe(4);
    expect(restRemaining(reloaded, T0 + 45_000)).toBe(DEFAULT_REST_S - 45);
  });

  it('keeps one rest per session, and clears it when the block is skipped', () => {
    beginRest('a', 1, T0);
    beginRest('b', 2, T0);
    expect(readRest('a')?.next).toBe(1);
    expect(readRest('b')?.next).toBe(2);
    writeRest('a', null);
    expect(readRest('a')).toBeNull();
    expect(readRest('b')?.next).toBe(2);
  });

  it('ignores an unreadable stored row instead of throwing', () => {
    localStorage.setItem(restKey('broken'), '{"startedAt":"tomorrow"}');
    expect(readRest('broken')).toBeNull();
    localStorage.setItem(restKey('half'), 'not json');
    expect(readRest('half')).toBeNull();
  });
});

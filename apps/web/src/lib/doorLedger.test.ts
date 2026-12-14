// @vitest-environment jsdom

// The door ledger is what makes one press one event: it remembers the day's
// (session, door) choices so a re-press, a double click or a reload cannot add a
// second door_chosen. These pins are the day semantics the route test relies on.

import { beforeEach, expect, it } from 'vitest';

import {
  DOOR_LEDGER_KEY,
  type DoorLedgerStore,
  doorKeyOf,
  readDoorKeys,
  rememberDoorKey,
} from './doorLedger';

const DAY = '2026-12-13';
const TOMORROW = '2026-12-14';

/** An in-memory Storage stand-in, so a test never depends on a real browser store. */
function memoryStore(initial: Record<string, string> = {}): DoorLedgerStore & {
  entries: Record<string, string>;
} {
  const entries = { ...initial };
  return {
    entries,
    getItem: (key: string) => entries[key] ?? null,
    setItem: (key: string, value: string) => {
      entries[key] = value;
    },
  };
}

beforeEach(() => localStorage.clear());

it('names one choice by its session and door', () => {
  expect(doorKeyOf('0:0', 'one-set', 'one_set')).toBe('0:0|one_set');
  expect(doorKeyOf('0:0', 'finisher', 'plan_plus_finisher')).toBe('0:0|plan_plus_finisher');
  // a door with no plan attached still has an identity of its own
  expect(doorKeyOf(null, 'rest-set', 'one_set')).toBe('no-session:rest-set|one_set');
  expect(doorKeyOf(null, 'rest-set', 'one_set')).not.toBe(doorKeyOf('0:0', 'one-set', 'one_set'));
});

it('remembers a key for its own day only', () => {
  rememberDoorKey(DAY, '0:0|one_set');
  expect([...readDoorKeys(DAY)]).toEqual(['0:0|one_set']);
  // a new local day starts clean, so the same door can be chosen again
  expect([...readDoorKeys(TOMORROW)]).toEqual([]);

  rememberDoorKey(TOMORROW, '0:0|one_set');
  expect([...readDoorKeys(TOMORROW)]).toEqual(['0:0|one_set']);
  // and yesterday's ledger is gone, not accumulated
  expect([...readDoorKeys(DAY)]).toEqual([]);
});

it('keeps every door the day chose, without collapsing them', () => {
  rememberDoorKey(DAY, '0:0|one_set');
  rememberDoorKey(DAY, '0:0|planned');
  rememberDoorKey(DAY, '0:0|one_set');
  expect([...readDoorKeys(DAY)].sort()).toEqual(['0:0|one_set', '0:0|planned']);
});

it('reads a corrupt or foreign ledger as empty instead of throwing', () => {
  const cases = [
    'not json',
    'null',
    '[]',
    JSON.stringify({ date: DAY }),
    JSON.stringify({ keys: [] }),
  ];
  for (const raw of cases) {
    const store = memoryStore({ [DOOR_LEDGER_KEY]: raw });
    expect([...readDoorKeys(DAY, store)]).toEqual([]);
    // and the next press still writes a usable ledger
    rememberDoorKey(DAY, '0:0|one_set', store);
    expect([...readDoorKeys(DAY, store)]).toEqual(['0:0|one_set']);
  }
  expect([...readDoorKeys(DAY, memoryStore({ [DOOR_LEDGER_KEY]: '[]' }))]).toEqual([]);
});

it('a store that refuses writes loses the memory, never the press', () => {
  const throwing: DoorLedgerStore = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  expect([...readDoorKeys(DAY, throwing)]).toEqual([]);
  expect(() => rememberDoorKey(DAY, '0:0|one_set', throwing)).not.toThrow();
  // a page with no storage at all behaves the same way
  expect([...readDoorKeys(DAY, null)]).toEqual([]);
  expect(() => rememberDoorKey(DAY, '0:0|one_set', null)).not.toThrow();
});

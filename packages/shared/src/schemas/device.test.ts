// The device wire contract (protocol v1, Lightfare docs/sync-protocol.md): what
// a push may carry and what the server promises back. These are the objects the
// API's device router validates with, so the shapes are tested here rather than
// through the database.

import { describe, expect, it } from 'vitest';

import {
  DeviceEntryOpSchema,
  DevicePushResultSchema,
  DevicePushSchema,
  DeviceStateSchema,
} from './device';

function logEntry(overrides: Record<string, unknown> = {}) {
  return {
    clientRef: '9f2c1d0e-0000-4000-8000-000000000001',
    op: 'log',
    date: '2026-12-11',
    mealType: 'breakfast',
    name: 'Rolled oats, dry',
    grams: 60,
    quantityKind: 'grams',
    portionName: null,
    sourceRef: '1100000',
    snapshot: {
      kcal: 233.4,
      proteinG: 8.6,
      carbsG: 39.7,
      fatG: 4.2,
      fiberG: 6.1,
      sugarG: 0.6,
      sodiumMg: 3.6,
      micros: { potassium_mg: { name: 'Potassium', unit: 'mg', value: 220 } },
    },
    ...overrides,
  };
}

describe('device entry ops', () => {
  it('accepts a logged entry and a bare delete', () => {
    expect(DeviceEntryOpSchema.safeParse(logEntry()).success).toBe(true);
    const removed = DeviceEntryOpSchema.safeParse({ clientRef: '1a4b', op: 'delete' });
    expect(removed.success).toBe(true);
    // a delete needs nothing but the ref — no date, no meal, no snapshot
    expect(removed.success && removed.data).toEqual({ clientRef: '1a4b', op: 'delete' });
  });

  it('refuses a log with no clientRef — nothing could be de-duplicated or reported', () => {
    const { clientRef: _dropped, ...withoutRef } = logEntry();
    const parsed = DeviceEntryOpSchema.safeParse(withoutRef);
    expect(parsed.success).toBe(false);
    expect(parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'))).toContain(
      'clientRef',
    );
  });

  it('refuses a clientRef longer than the contract’s 64 characters', () => {
    expect(DeviceEntryOpSchema.safeParse(logEntry({ clientRef: 'x'.repeat(65) })).success).toBe(
      false,
    );
    expect(DeviceEntryOpSchema.safeParse(logEntry({ clientRef: 'x'.repeat(64) })).success).toBe(
      true,
    );
  });

  it('requires finite, non-negative nutrient numbers and a positive quantity', () => {
    expect(DeviceEntryOpSchema.safeParse(logEntry({ grams: 0 })).success).toBe(false);
    expect(DeviceEntryOpSchema.safeParse(logEntry({ grams: -5 })).success).toBe(false);
    expect(
      DeviceEntryOpSchema.safeParse(logEntry({ snapshot: { ...logEntry().snapshot, kcal: -1 } }))
        .success,
    ).toBe(false);
    expect(
      DeviceEntryOpSchema.safeParse(logEntry({ snapshot: { ...logEntry().snapshot, fatG: null } }))
        .success,
    ).toBe(false);
    // null is "not reported" for the optional core fields, 0 is a measured zero
    expect(
      DeviceEntryOpSchema.safeParse(
        logEntry({ snapshot: { ...logEntry().snapshot, sugarG: null } }),
      ).success,
    ).toBe(true);
  });

  it('keeps the meal vocabulary to the diary’s four types', () => {
    expect(DeviceEntryOpSchema.safeParse(logEntry({ mealType: 'snack' })).success).toBe(true);
    expect(DeviceEntryOpSchema.safeParse(logEntry({ mealType: 'SNACKS' })).success).toBe(false);
    expect(DeviceEntryOpSchema.safeParse(logEntry({ mealType: 'brunch' })).success).toBe(false);
  });

  it('refuses a date that is not a local YYYY-MM-DD day', () => {
    expect(DeviceEntryOpSchema.safeParse(logEntry({ date: '2026-12-11T08:00:00Z' })).success).toBe(
      false,
    );
  });
});

describe('the push batch', () => {
  it('defaults every omitted list to empty — an empty body is a valid no-op', () => {
    const parsed = DevicePushSchema.parse({});
    expect(parsed).toEqual({ entries: [], water: [], weights: [] });
  });

  it('leaves entries loose on purpose so one bad member cannot refuse the batch', () => {
    // a malformed member is the service's business (it answers per ref in
    // `rejected`); only the water and weight rows, which have no per-ref bucket,
    // are validated at the batch level
    const parsed = DevicePushSchema.safeParse({
      entries: [{ clientRef: 'a', op: 'log', grams: 0 }],
      water: [],
      weights: [],
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses a negative water total, a zero weigh-in and a bad date', () => {
    expect(DevicePushSchema.safeParse({ water: [{ date: '2026-12-11', ml: -1 }] }).success).toBe(
      false,
    );
    expect(DevicePushSchema.safeParse({ weights: [{ date: '2026-12-11', kg: 0 }] }).success).toBe(
      false,
    );
    expect(DevicePushSchema.safeParse({ water: [{ date: '11/12/2026', ml: 500 }] }).success).toBe(
      false,
    );
    // a measured zero total is legal (0 means zero, null means not reported)
    expect(DevicePushSchema.safeParse({ water: [{ date: '2026-12-11', ml: 0 }] }).success).toBe(
      true,
    );
  });
});

describe('the responses', () => {
  it('shapes a push result with every list the phone renders', () => {
    const result = DevicePushResultSchema.parse({
      accepted: ['9f2c'],
      duplicates: ['8e11'],
      deleted: ['1a4b'],
      water: ['2026-12-11'],
      weights: ['2026-12-11'],
      rejected: [{ clientRef: '7c0d', reason: 'grams: too small' }],
    });
    expect(result.rejected[0]?.reason).toContain('grams');
  });

  it('allows null targets and a null plan — the phone keeps its own numbers', () => {
    const parsed = DeviceStateSchema.safeParse({
      serverDate: '2026-12-11',
      targets: null,
      plan: null,
      waterGoalMl: 2500,
      weightKg: null,
    });
    expect(parsed.success).toBe(true);
    // …but not zeros pretending to be targets
    expect(
      DeviceStateSchema.safeParse({
        serverDate: '2026-12-11',
        targets: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0, netCarbCeilingG: null },
        plan: null,
        waterGoalMl: 2500,
        weightKg: null,
      }).success,
    ).toBe(true);
  });
});

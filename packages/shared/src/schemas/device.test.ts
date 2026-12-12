// The device wire contract (protocol v1 rev 2, Lightfare docs/sync-protocol.md):
// what a push may carry and what the server promises back. These are the objects
// the API's device router validates with, so the shapes are tested here rather
// than through the database.

import { describe, expect, it } from 'vitest';

import {
  DEVICE_CAPABILITIES,
  DeviceDaysInputSchema,
  DeviceDaysSchema,
  DeviceEntryOpSchema,
  DevicePushResultSchema,
  DevicePushSchema,
  DeviceStateSchema,
  daySpan,
} from './device';

const T1 = 1_765_468_800_000;

function upsert(overrides: Record<string, unknown> = {}) {
  return {
    clientRef: '9f2c1d0e-0000-4000-8000-000000000001',
    op: 'upsert',
    clientUpdatedAt: T1,
    date: '2026-12-11',
    mealType: 'breakfast',
    name: 'Rolled oats, dry',
    grams: 60,
    quantityKind: 'grams',
    portionName: null,
    sourceRef: '1100000',
    totals: {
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
  it('accepts an upsert and a delete that carries its change time', () => {
    expect(DeviceEntryOpSchema.safeParse(upsert()).success).toBe(true);
    const removed = DeviceEntryOpSchema.safeParse({
      clientRef: '1a4b',
      op: 'delete',
      clientUpdatedAt: T1,
    });
    expect(removed.success).toBe(true);
    // a delete needs nothing but the ref and the time — no date, no meal, no totals
    expect(removed.success && removed.data).toEqual({
      clientRef: '1a4b',
      op: 'delete',
      clientUpdatedAt: T1,
    });
  });

  it('refuses the pre-rev-2 insert-or-skip op — a push is an ordered upsert now', () => {
    const legacy = { ...upsert(), op: 'log' };
    expect(DeviceEntryOpSchema.safeParse(legacy).success).toBe(false);
  });

  it('requires a change time on every op: it is the only ordering the server uses', () => {
    const { clientUpdatedAt: _dropped, ...withoutTime } = upsert();
    expect(DeviceEntryOpSchema.safeParse(withoutTime).success).toBe(false);
    expect(DeviceEntryOpSchema.safeParse({ clientRef: '1a4b', op: 'delete' }).success).toBe(false);
    // epoch milliseconds, so a fraction or a negative is refused
    expect(DeviceEntryOpSchema.safeParse(upsert({ clientUpdatedAt: 1.5 })).success).toBe(false);
    expect(DeviceEntryOpSchema.safeParse(upsert({ clientUpdatedAt: -1 })).success).toBe(false);
    expect(DeviceEntryOpSchema.safeParse(upsert({ clientUpdatedAt: 0 })).success).toBe(true);
  });

  it('refuses an upsert with no clientRef — nothing could be de-duplicated or reported', () => {
    const { clientRef: _dropped, ...withoutRef } = upsert();
    const parsed = DeviceEntryOpSchema.safeParse(withoutRef);
    expect(parsed.success).toBe(false);
    expect(parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'))).toContain(
      'clientRef',
    );
  });

  it('refuses a clientRef longer than the contract’s 64 characters', () => {
    expect(DeviceEntryOpSchema.safeParse(upsert({ clientRef: 'x'.repeat(65) })).success).toBe(
      false,
    );
    expect(DeviceEntryOpSchema.safeParse(upsert({ clientRef: 'x'.repeat(64) })).success).toBe(true);
  });

  it('requires finite, non-negative nutrient numbers and a positive quantity', () => {
    expect(DeviceEntryOpSchema.safeParse(upsert({ grams: 0 })).success).toBe(false);
    expect(DeviceEntryOpSchema.safeParse(upsert({ grams: -5 })).success).toBe(false);
    expect(
      DeviceEntryOpSchema.safeParse(upsert({ totals: { ...upsert().totals, kcal: -1 } })).success,
    ).toBe(false);
    expect(
      DeviceEntryOpSchema.safeParse(upsert({ totals: { ...upsert().totals, fatG: null } })).success,
    ).toBe(false);
    // null is "not reported" for the optional core fields, 0 is a measured zero
    expect(
      DeviceEntryOpSchema.safeParse(upsert({ totals: { ...upsert().totals, sugarG: null } }))
        .success,
    ).toBe(true);
  });

  it('keeps the meal vocabulary to the diary’s four types', () => {
    expect(DeviceEntryOpSchema.safeParse(upsert({ mealType: 'snack' })).success).toBe(true);
    expect(DeviceEntryOpSchema.safeParse(upsert({ mealType: 'SNACKS' })).success).toBe(false);
    expect(DeviceEntryOpSchema.safeParse(upsert({ mealType: 'brunch' })).success).toBe(false);
  });

  it('refuses a date that is not a local YYYY-MM-DD day', () => {
    expect(DeviceEntryOpSchema.safeParse(upsert({ date: '2026-12-11T08:00:00Z' })).success).toBe(
      false,
    );
  });
});

describe('the push batch', () => {
  it('defaults every omitted list to empty — an empty body is a valid no-op', () => {
    expect(DevicePushSchema.parse({})).toEqual({ entries: [], water: [], weights: [] });
  });

  it('leaves entries loose on purpose so one bad member cannot refuse the batch', () => {
    // a malformed member is the service's business (it answers per ref in
    // `rejected`); only the water and weight rows, which have no per-ref bucket,
    // are validated at the batch level
    const parsed = DevicePushSchema.safeParse({
      entries: [{ clientRef: 'a', op: 'upsert', grams: 0 }],
      water: [],
      weights: [],
    });
    expect(parsed.success).toBe(true);
  });

  it('requires a change time on water and weights too', () => {
    expect(DevicePushSchema.safeParse({ water: [{ date: '2026-12-11', ml: 500 }] }).success).toBe(
      false,
    );
    expect(
      DevicePushSchema.safeParse({ weights: [{ date: '2026-12-11', kg: 84.2 }] }).success,
    ).toBe(false);
    expect(
      DevicePushSchema.safeParse({ water: [{ date: '2026-12-11', ml: 500, clientUpdatedAt: T1 }] })
        .success,
    ).toBe(true);
  });

  it('refuses a negative water total, a zero weigh-in and a bad date', () => {
    expect(
      DevicePushSchema.safeParse({ water: [{ date: '2026-12-11', ml: -1, clientUpdatedAt: T1 }] })
        .success,
    ).toBe(false);
    expect(
      DevicePushSchema.safeParse({ weights: [{ date: '2026-12-11', kg: 0, clientUpdatedAt: T1 }] })
        .success,
    ).toBe(false);
    expect(
      DevicePushSchema.safeParse({ water: [{ date: '11/12/2026', ml: 500, clientUpdatedAt: T1 }] })
        .success,
    ).toBe(false);
    // a measured zero total is legal (0 means zero, null means not reported)
    expect(
      DevicePushSchema.safeParse({ water: [{ date: '2026-12-11', ml: 0, clientUpdatedAt: T1 }] })
        .success,
    ).toBe(true);
  });
});

describe('the responses', () => {
  it('shapes a push result with accepted, stale, deleted, water, weights and rejected', () => {
    const result = DevicePushResultSchema.parse({
      accepted: ['9f2c'],
      stale: ['8e11', '2026-12-10'],
      deleted: ['1a4b'],
      water: ['2026-12-11'],
      weights: ['2026-12-11'],
      rejected: [{ clientRef: '7c0d', reason: 'grams: too small' }],
    });
    expect(result.stale).toEqual(['8e11', '2026-12-10']);
    expect(result.rejected[0]?.reason).toContain('grams');
    // rev 2 replaced `duplicates` with `stale`; an old key is not a field of the
    // result any more (zod strips it, so nothing downstream can read it)
    const parsed = DevicePushResultSchema.parse({
      accepted: [],
      stale: [],
      deleted: [],
      water: [],
      weights: [],
      rejected: [],
      duplicates: ['8e11'],
    });
    expect('duplicates' in parsed).toBe(false);
  });

  it('allows null targets and a null plan — the phone keeps its own numbers', () => {
    expect(
      DeviceStateSchema.safeParse({
        serverDate: '2026-12-11',
        targets: null,
        plan: null,
        waterGoalMl: 2500,
        weightKg: null,
      }).success,
    ).toBe(true);
  });

  it('advertises days and history alongside the four write capabilities', () => {
    expect(DEVICE_CAPABILITIES).toEqual([
      'entries',
      'water',
      'weights',
      'targets',
      'days',
      'history',
    ]);
  });
});

describe('the days range', () => {
  it('accepts up to 31 days inclusive and refuses one more', () => {
    expect(DeviceDaysInputSchema.safeParse({ from: '2026-12-05', to: '2026-12-11' }).success).toBe(
      true,
    );
    expect(daySpan('2026-11-11', '2026-12-11')).toBe(31);
    expect(DeviceDaysInputSchema.safeParse({ from: '2026-11-11', to: '2026-12-11' }).success).toBe(
      true,
    );
    expect(DeviceDaysInputSchema.safeParse({ from: '2026-11-10', to: '2026-12-11' }).success).toBe(
      false,
    );
  });

  it('refuses a reversed range and a non-day key', () => {
    expect(DeviceDaysInputSchema.safeParse({ from: '2026-12-11', to: '2026-12-05' }).success).toBe(
      false,
    );
    expect(
      DeviceDaysInputSchema.safeParse({ from: '2026-12-05T00:00:00Z', to: '2026-12-11' }).success,
    ).toBe(false);
  });

  it('carries a quick add back on the read path — the one kind a push cannot send', () => {
    // a backfilled web quick-add has no grams: the read says so rather than
    // inventing a quantity (schema comment, DeviceDayQuantityKindSchema)
    const parsed = DeviceDaysSchema.safeParse({
      serverDate: '2026-12-11',
      days: [
        {
          date: '2026-12-07',
          entries: [
            {
              clientRef: 'hf:12:1765468800000',
              updatedAt: T1,
              mealType: 'lunch',
              name: 'Leftover pizza',
              grams: null,
              quantityKind: 'quick',
              portionName: null,
              totals: { kcal: 640, proteinG: 28, carbsG: 72, fatG: 26 },
            },
          ],
          deleted: [],
          waterMl: null,
          weightKg: null,
        },
      ],
    });
    expect(parsed.success).toBe(true);
    // …and a push still refuses it: the phone edits a quick row into a quantity
    expect(DeviceEntryOpSchema.safeParse(upsert({ quantityKind: 'quick' })).success).toBe(false);
  });

  it('shapes a day with ref-keyed entries, deleted refs and nullable totals', () => {
    const parsed = DeviceDaysSchema.safeParse({
      serverDate: '2026-12-11',
      days: [
        {
          date: '2026-12-11',
          entries: [
            {
              clientRef: '9f2c',
              updatedAt: T1,
              mealType: 'breakfast',
              name: 'Rolled oats, dry',
              grams: 60,
              quantityKind: 'grams',
              portionName: null,
              totals: { kcal: 233.4, proteinG: 8.6, carbsG: 39.7, fatG: 4.2 },
            },
          ],
          deleted: ['3b7e'],
          waterMl: 1750,
          weightKg: 84.2,
        },
        // a day the server holds nothing for: null, not zero
        { date: '2026-12-10', entries: [], deleted: [], waterMl: null, weightKg: null },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});

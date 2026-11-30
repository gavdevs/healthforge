import type { ProgressEntryView } from '@healthforge/shared/schemas';
import { describe, expect, it } from 'vitest';

import { buildCompareModel, buildCompareRows, sharedMetricDeltas } from './progressCompare';

function entry(date: string, poses: string[], metrics: Array<[string, number]>): ProgressEntryView {
  return {
    date,
    notes: null,
    photos: poses.map((pose, i) => ({
      id: i + 1,
      pose: pose as ProgressEntryView['photos'][number]['pose'],
      path: `${date}-${pose}.jpg`,
      thumbPath: `${date}-${pose}-thumb.jpg`,
      createdAt: 0,
    })),
    metrics: metrics.map(([metric, value]) => ({
      date,
      metric: metric as ProgressEntryView['metrics'][number]['metric'],
      value,
      unit: metric === 'bodyFatPct' ? '%' : 'cm',
      createdAt: 0,
    })),
  };
}

describe('progress compare', () => {
  it('aligns poses in front/side/back order with explicit empty slots', () => {
    const october = entry('2026-10-31', ['front', 'side', 'back'], []);
    const november = entry('2026-11-29', ['front', 'back'], []);

    const rows = buildCompareRows(october, november);
    expect(rows.map((r) => r.pose)).toEqual(['front', 'side', 'back']);
    expect(rows[0]?.left).not.toBeNull();
    expect(rows[0]?.right).not.toBeNull();
    // side exists only on the left; back exists on both
    expect(rows[1]?.right).toBeNull();
    expect(rows[2]?.left).not.toBeNull();
    expect(rows[2]?.right).not.toBeNull();
  });

  it('shows a row for a pose present on only one side, and none when disjoint is empty', () => {
    const a = entry('2026-10-31', ['front'], []);
    const b = entry('2026-11-29', ['side'], []);
    expect(buildCompareRows(a, b).map((r) => r.pose)).toEqual(['front', 'side']);
    expect(buildCompareRows(entry('2026-10-31', [], []), entry('2026-11-29', [], []))).toEqual([]);
  });

  it('computes deltas only for shared metrics, rounded to 0.1', () => {
    const october = entry(
      '2026-10-31',
      [],
      [
        ['waist', 96.5],
        ['bodyFatPct', 19.8],
      ],
    );
    const november = entry(
      '2026-11-29',
      [],
      [
        ['waist', 94.03],
        ['hip', 101],
      ],
    );

    const deltas = sharedMetricDeltas(october, november);
    expect(deltas).toHaveLength(1); // hip is only on one side
    expect(deltas[0]).toMatchObject({
      metric: 'waist',
      label: 'Waist',
      unit: 'cm',
      left: 96.5,
      right: 94.03,
      delta: -2.5, // -2.47 rounded to one decimal
    });

    const model = buildCompareModel(october, november);
    expect(model.deltas).toEqual(deltas);
    expect(model.rows).toEqual([]);
  });

  it('an empty delta sign renders as zero, not -0', () => {
    const a = entry('2026-10-31', [], [['waist', 96.5]]);
    const b = entry('2026-11-29', [], [['waist', 96.5]]);
    const delta = sharedMetricDeltas(a, b)[0]?.delta;
    expect(delta).toBe(0);
    expect(Object.is(delta, -0)).toBe(false);
  });
});

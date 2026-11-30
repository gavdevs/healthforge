import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { addDays } from './dates';
import {
  computeWeightTrend,
  interpolateWeighIns,
  trendRateKgPerWeek,
  type WeighIn,
  weightTrend,
} from './trendWeight';

const ANCHOR = '2026-11-01';

function days(n: number): string {
  return addDays(ANCHOR, n);
}

describe('interpolateWeighIns', () => {
  it('fills gaps linearly and keeps endpoints exact (hand-checked)', () => {
    // weigh-ins on day 0, 2, 3, 6, 10 — gaps at 1, 4, 5, 7, 8, 9
    const out = interpolateWeighIns([
      { date: days(0), kg: 80.0 },
      { date: days(2), kg: 80.4 },
      { date: days(3), kg: 79.8 },
      { date: days(6), kg: 79.6 },
      { date: days(10), kg: 79.0 },
    ]);

    // hand arithmetic:
    //   day1 = midpoint of 80.0/80.4                = 80.2
    //   day4/5 between 79.8 (d3) and 79.6 (d6): step 0.2/3 → 79.733333…, 79.666666…
    //   day7..9 between 79.6 (d6) and 79.0 (d10): step 0.6/4 → 79.45, 79.3, 79.15
    expect(out.map((d) => d.date)).toEqual([...Array(11).keys()].map(days));
    const kg = out.map((d) => d.kg);
    expect(kg[0]).toBeCloseTo(80.0, 9);
    expect(kg[1]).toBeCloseTo(80.2, 9);
    expect(kg[2]).toBeCloseTo(80.4, 9);
    expect(kg[3]).toBeCloseTo(79.8, 9);
    expect(kg[4]).toBeCloseTo(79.8 - 0.2 / 3, 9);
    expect(kg[5]).toBeCloseTo(79.8 - (0.2 / 3) * 2, 9);
    expect(kg[6]).toBeCloseTo(79.6, 9);
    expect(kg[7]).toBeCloseTo(79.6 - 0.6 / 4, 9);
    expect(kg[8]).toBeCloseTo(79.6 - (0.6 / 4) * 2, 9);
    expect(kg[9]).toBeCloseTo(79.6 - (0.6 / 4) * 3, 9);
    expect(kg[10]).toBeCloseTo(79.0, 9);
  });

  it('keeps the last entry for duplicate dates and sorts unsorted input', () => {
    const out = interpolateWeighIns([
      { date: days(1), kg: 81 },
      { date: days(0), kg: 80 },
      { date: days(1), kg: 82 },
    ]);
    expect(out).toEqual([
      { date: days(0), kg: 80 },
      { date: days(1), kg: 82 },
    ]);
  });

  it('does not extrapolate beyond the last weigh-in', () => {
    const out = interpolateWeighIns([{ date: days(0), kg: 80 }]);
    expect(out).toEqual([{ date: days(0), kg: 80 }]);
  });

  it('property: monotone weigh-ins interpolate monotonically, weigh-in days exact', () => {
    const weighInsArb = fc
      .uniqueArray(fc.integer({ min: 0, max: 60 }), { minLength: 2, maxLength: 12 })
      .map((offsets) => {
        offsets.sort((a, b) => a - b);
        return offsets.map((o, i) => ({ date: days(o), kg: 80 + i }));
      });

    fc.assert(
      fc.property(weighInsArb, (weighIns) => {
        const out = interpolateWeighIns(weighIns);
        // every weigh-in day carries its exact value
        for (const w of weighIns) {
          const found = out.find((d) => d.date === w.date);
          expect(found).toBeDefined();
          expect(found?.kg).toBe(w.kg);
        }
        // the whole series (including interpolated days) is non-decreasing
        for (let i = 1; i < out.length; i++) {
          expect(out[i]?.kg).toBeGreaterThanOrEqual(out[i - 1]?.kg);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('property: does not mutate its input', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            date: fc.integer({ min: 0, max: 30 }).map(days),
            kg: fc.float({ min: 50, max: 120, noNaN: true }),
          }),
          { minLength: 0, maxLength: 8 },
        ),
        (input) => {
          const before = JSON.stringify(input);
          interpolateWeighIns(input);
          expect(JSON.stringify(input)).toBe(before);
        },
      ),
    );
  });
});

describe('EWMA trend (half-life 7 days)', () => {
  const _ALPHA = 1 - 2 ** (-1 / 7);

  it('matches the hand-checked worked example step by step', () => {
    // The series from the interpolation test, one EWMA step per day.
    // Hand computation (rounded to 9 dp, cross-checked against the closed
    // form trendₙ = (1−α)ⁿv₀ + α Σ (1−α)ⁿ⁻ⁱ vᵢ with α = 0.094276335736…):
    //   d0  80.000000000
    //   d1  80 + 0.094276336 × 0.2            = 80.018855267
    //   d2  80.018855267 + α × (80.4 − …)     = 80.054788196
    //   … see the expected table below, verified independently in Python.
    const series = interpolateWeighIns([
      { date: days(0), kg: 80.0 },
      { date: days(2), kg: 80.4 },
      { date: days(3), kg: 79.8 },
      { date: days(6), kg: 79.6 },
      { date: days(10), kg: 79.0 },
    ]);
    const trend = computeWeightTrend(
      [
        { date: days(0), kg: 80.0 },
        { date: days(2), kg: 80.4 },
        { date: days(3), kg: 79.8 },
        { date: days(6), kg: 79.6 },
        { date: days(10), kg: 79.0 },
      ],
      7,
    );

    const expected = [
      80.0, 80.018855267, 80.054788196, 80.030767698, 80.002726676, 79.97104417, 79.936063485,
      79.890239201, 79.834593612, 79.770052635, 79.697454894,
    ];
    expect(series.length).toBe(11);
    expect(trend.length).toBe(11);
    for (let i = 0; i < expected.length; i++) {
      expect(trend[i]?.trendKg).toBeCloseTo(expected[i]!, 6);
    }
    // raw values ride along on real weigh-in days only
    expect(trend[1]?.rawKg).toBeUndefined();
    expect(trend[2]?.rawKg).toBeCloseTo(80.4, 9);
  });

  it('moves exactly halfway to a new level after one half-life', () => {
    // 80.0 on day 0, then 81.0 for 7 days → trend = 80 + (1)(1 − 2^(−7/7)) = 80.5
    const weighIns: WeighIn[] = [
      { date: days(0), kg: 80 },
      ...[...Array(7).keys()].map((i) => ({ date: days(i + 1), kg: 81 })),
    ];
    const trend = computeWeightTrend(weighIns, 7);
    expect(trend[7]?.trendKg).toBeCloseTo(80.5, 9);
  });

  it('property: matches the closed form for any v0, v1, half-life, and duration', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 40, max: 200, noNaN: true }),
        fc.float({ min: 40, max: 200, noNaN: true }),
        fc.integer({ min: 1, max: 30 }), // half-life days
        fc.integer({ min: 1, max: 40 }), // days at the new level
        (v0, v1, halfLife, n) => {
          const weighIns: WeighIn[] = [
            { date: days(0), kg: v0 },
            ...[...Array(n).keys()].map((i) => ({ date: days(i + 1), kg: v1 })),
          ];
          const trend = computeWeightTrend(weighIns, halfLife);
          const closedForm = v0 + (v1 - v0) * (1 - 2 ** (-n / halfLife));
          expect(trend[trend.length - 1]?.trendKg).toBeCloseTo(closedForm, 9);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('property: a constant series has a constant trend', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 40, max: 200, noNaN: true }),
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 2, max: 60 }),
        (kg, halfLife, days_) => {
          const weighIns = [...Array(days_).keys()].map((i) => ({ date: days(i), kg }));
          const trend = computeWeightTrend(weighIns, halfLife);
          for (const p of trend) expect(p.trendKg).toBeCloseTo(kg, 9);
        },
      ),
    );
  });
});

describe('trendRateKgPerWeek', () => {
  it('reads the worked example over its full span (11 days < 14-day window)', () => {
    // trend ends at 79.697454894 from 80.0 over 10 days → −0.302545 kg/10d
    // → × 7/10 = −0.211782 kg/week (hand-checked against the Python table)
    const { points, rateKgPerWeek } = weightTrend(
      [
        { date: days(0), kg: 80.0 },
        { date: days(2), kg: 80.4 },
        { date: days(3), kg: 79.8 },
        { date: days(6), kg: 79.6 },
        { date: days(10), kg: 79.0 },
      ],
      7,
      14,
    );
    expect(rateKgPerWeek).not.toBeNull();
    expect(rateKgPerWeek).toBeCloseTo(-0.211781574, 6);
    expect(points.length).toBe(11);
  });

  it('reads the exact slope of a perfectly linear trend', () => {
    // a linear ramp has a linear trend after warm-up; −0.05 kg/day → −0.35 kg/week
    const weighIns = [...Array(60).keys()].map((i) => ({ date: days(i), kg: 80 - 0.05 * i }));
    const { rateKgPerWeek } = weightTrend(weighIns, 7, 14);
    expect(rateKgPerWeek).not.toBeNull();
    expect(rateKgPerWeek!).toBeLessThan(0);
    expect(Math.abs(rateKgPerWeek! + 0.35)).toBeLessThan(0.02);
  });

  it('property: rate sign matches the ramp direction and magnitude within 5%', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -80, max: 80 }).filter((b) => b !== 0), // cg/day
        (bCenti) => {
          const b = bCenti / 100; // kg/day
          const weighIns = [...Array(80).keys()].map((i) => ({
            date: days(i),
            kg: 80 + b * i,
          }));
          const { rateKgPerWeek } = weightTrend(weighIns, 7, 14);
          expect(rateKgPerWeek).not.toBeNull();
          const target = b * 7;
          if (target > 0) expect(rateKgPerWeek!).toBeGreaterThan(0);
          else expect(rateKgPerWeek!).toBeLessThan(0);
          expect(Math.abs(rateKgPerWeek! - target)).toBeLessThanOrEqual(0.05 * Math.abs(target));
        },
      ),
      { numRuns: 100 },
    );
  });

  it('returns null when there is not enough data', () => {
    expect(trendRateKgPerWeek([], 14)).toBeNull();
    expect(trendRateKgPerWeek([{ date: days(0), trendKg: 80 }], 14)).toBeNull();
    // single-day series (duplicate dates collapsed) also has no span
    expect(
      weightTrend(
        [
          { date: days(0), kg: 80 },
          { date: days(0), kg: 80.2 },
        ],
        7,
        14,
      ).rateKgPerWeek,
    ).toBeNull();
  });
});

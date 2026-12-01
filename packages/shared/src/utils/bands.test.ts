import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { BandSpec } from '../schemas/workouts';
import {
  bandForceCurveAt,
  bandMeanForce,
  bandReachMm,
  bandSetVolume,
  forceRangeKgLabel,
  KG_PER_NEWTON,
  NEWTONS_PER_KG,
  type StackBand,
  stackForceCurve,
} from './bands';

// Band fixtures print kg on the sleeve; the model is newtons internally —
// the one conversion constant (P18).
const band15to35: BandSpec = {
  minForceN: 15 * NEWTONS_PER_KG,
  maxForceN: 35 * NEWTONS_PER_KG,
  restLengthMm: 1_000,
  maxElongationMm: 2_500,
};
const band2_5to8: BandSpec = {
  minForceN: 2.5 * NEWTONS_PER_KG,
  maxForceN: 8 * NEWTONS_PER_KG,
  restLengthMm: 1_200,
  maxElongationMm: 3_010,
};

const single = (band: BandSpec, doubled: boolean): StackBand => ({ band, doubled });

// physical specs: positive forces, positive lengths, some stretch to reach
const bandArbitrary = fc
  .record({
    minForceN: fc.double({ min: 1, max: 1_000, noNaN: true }),
    maxForceN: fc.double({ min: 1, max: 2_000, noNaN: true }),
    restLengthMm: fc.double({ min: 100, max: 3_000, noNaN: true }),
    maxElongationMm: fc.double({ min: 200, max: 5_000, noNaN: true }),
  })
  .filter((b) => b.maxForceN >= b.minForceN && b.maxElongationMm > b.restLengthMm);

const stackArbitrary = fc
  .array(fc.record({ band: bandArbitrary, doubled: fc.boolean() }), { minLength: 1, maxLength: 4 })
  .map((items) => items as StackBand[]);

const romArbitrary = fc.double({ min: 1, max: 4_000, noNaN: true });
const repsArbitrary = fc.integer({ min: 1, max: 100 });

describe('band force curve', () => {
  it('is the spec points at rest and at max elongation', () => {
    expect(bandForceCurveAt(band15to35, 0)).toBeCloseTo(15 * NEWTONS_PER_KG, 9);
    expect(bandForceCurveAt(band15to35, bandReachMm(band15to35))).toBeCloseTo(
      35 * NEWTONS_PER_KG,
      9,
    );
  });

  it('is linear between the spec points (midpoint hand-check)', () => {
    // 15–35 kg over 1500 mm reach: at half stretch → 25 kg worth of force
    expect(bandForceCurveAt(band15to35, 750)).toBeCloseTo(25 * NEWTONS_PER_KG, 9);
  });

  it('clamps outside the load range instead of extrapolating', () => {
    expect(bandForceCurveAt(band15to35, -50)).toBeCloseTo(15 * NEWTONS_PER_KG, 9);
    expect(bandForceCurveAt(band15to35, 99_999)).toBeCloseTo(35 * NEWTONS_PER_KG, 9);
  });

  it('property: force never falls as elongation grows, per band', () => {
    fc.assert(
      fc.property(bandArbitrary, fc.double({ min: 0, max: 5_000, noNaN: true }), (band, e1) => {
        for (const e2 of [e1 + 0.5, e1 + 37.25, e1 * 2 + 1]) {
          expect(bandForceCurveAt(band, e2)).toBeGreaterThanOrEqual(bandForceCurveAt(band, e1));
        }
      }),
    );
  });

  it('property: doubling every band doubles the stack force at every elongation', () => {
    fc.assert(
      fc.property(stackArbitrary, fc.double({ min: 0, max: 4_000, noNaN: true }), (stack, e) => {
        const undoubled = stack.map((s) => single(s.band, false));
        const doubled = stack.map((s) => single(s.band, true));
        expect(stackForceCurve(doubled, e)).toBeCloseTo(stackForceCurve(undoubled, e) * 2, 6);
      }),
    );
  });

  it('property: a single band is exactly half a doubled band', () => {
    fc.assert(
      fc.property(bandArbitrary, fc.double({ min: 0, max: 4_000, noNaN: true }), (band, e) => {
        const one = stackForceCurve([single(band, false)], e);
        const two = stackForceCurve([single(band, true)], e);
        expect(two).toBeCloseTo(one * 2, 9);
      }),
    );
  });
});

describe('band set volume (composite Simpson 1/3)', () => {
  it('worked example: doubled 15–35 kg band, 300 mm ROM, 10 reps', () => {
    // F(e) = 147.09975 + 196.133·e/1500 N; over [0, 300] mm the mean force
    // is (F(0)+F(300))/2 = (147.09975 + 186.32635)/2 = 166.71305 N; the
    // curve is linear so Simpson is exact up to float error.
    // per rep: 166.71305 N × 0.3 m × 2 (doubled) = 100.02783 J
    // 10 reps → 1000.2783 J
    const stack = [single(band15to35, true)];
    const volume = bandSetVolume(stack, 300, 10);
    expect(volume).toBeCloseTo(1_000.278_3, 3);
    // mean force doubles the single-band curve: 2 × 166.71305 N ≈ 34.0 kg
    expect(bandMeanForce(stack, 300)).toBeCloseTo(333.4261, 3);
    expect(bandMeanForce(stack, 300) * KG_PER_NEWTON).toBeCloseTo(34.0, 5);
  });

  it('Simpson on a linear stack matches the trapezoid closed form', () => {
    // exactness check independent of the hand numbers above
    const stack = [single(band2_5to8, false)];
    const rom = 500;
    const analytic =
      ((bandForceCurveAt(band2_5to8, 0) + bandForceCurveAt(band2_5to8, rom)) / 2) * (rom / 1000);
    expect(bandSetVolume(stack, rom, 1)).toBeCloseTo(analytic, 6);
  });

  it('property: volume scales linearly with reps', () => {
    fc.assert(
      fc.property(stackArbitrary, romArbitrary, repsArbitrary, (stack, rom, reps) => {
        expect(bandSetVolume(stack, rom, reps)).toBeCloseTo(bandSetVolume(stack, rom, 1) * reps, 6);
      }),
    );
  });

  it('property: volume scales linearly with ROM for a flat force stack', () => {
    // minForce = maxForce keeps F constant over the sweep: the only shape
    // where work is strictly proportional to distance. A rising curve adds
    // a quadratic term — so linearity is tested where it is exact, and the
    // monotonicity property below covers the rising case.
    const flatStackArbitrary = bandArbitrary
      .map((b) => ({ ...b, maxForceN: b.minForceN }))
      .map((band) => [single(band, false)]);
    fc.assert(
      fc.property(flatStackArbitrary, romArbitrary, romArbitrary, (stack, rom1, rom2) => {
        const r1 = Math.min(rom1, rom2);
        const r2 = Math.max(rom1, rom2);
        if (r2 < r1 * 2) return; // need a strict doubling
        expect(bandSetVolume(stack, r2, 1)).toBeCloseTo(bandSetVolume(stack, r1, 1) * (r2 / r1), 6);
      }),
    );
  });

  it('property: volume never falls as ROM grows, for any stack', () => {
    fc.assert(
      fc.property(stackArbitrary, romArbitrary, romArbitrary, (stack, rom1, rom2) => {
        const small = Math.min(rom1, rom2);
        const large = Math.max(rom1, rom2);
        expect(bandSetVolume(stack, large, 1)).toBeGreaterThanOrEqual(
          bandSetVolume(stack, small, 1),
        );
      }),
    );
  });

  it('property: zero ROM yields zero volume', () => {
    fc.assert(
      fc.property(stackArbitrary, repsArbitrary, (stack, reps) => {
        expect(bandSetVolume(stack, 0, reps)).toBe(0);
        // zero reps likewise — nothing moved, nothing was done
        expect(bandSetVolume(stack, 500, 0)).toBe(0);
      }),
    );
  });
});

describe('kg display conversion', () => {
  it('renders the spec force range in the picker format', () => {
    expect(forceRangeKgLabel(band15to35)).toBe('15–35 kg');
    expect(forceRangeKgLabel(band2_5to8)).toBe('2.5–8 kg');
  });
});

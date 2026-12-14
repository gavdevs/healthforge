// Band force model v2 — the maths first (docs/research/band-force-model.md).
//
// The two fixtures are the manufacturer's own published data, read from the
// repo rather than retyped: `bands_38in.json` fixes seven bands' ratings and
// rest length, `band-ladder.json` is the 127-row Band Stacking Chart. The
// ladder test is the one that matters: every published row must fall out of
// the model within 1%, singled and doubled, without the ladder being an input.

import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  BAND_FORCE_MODEL,
  BAND_STRETCH_LIMIT,
  type BandForceBand,
  BandStretchLimitError,
  bandForceAt,
  type ForceStackBand,
  lambdaAtHalfForce,
  lambdaForPath,
  meanForceLbf,
  neoHookeanShape,
  setWork,
  stackForceAt,
  stackRatedRangeLbf,
  stiffnessForRatedMax,
  strokeLambdas,
} from './bandForce';

const CATALOGUE = new URL('../../../../docs/research/harambe-catalogue/', import.meta.url);

interface PublishedBand {
  label: string;
  length_in: number;
  width_in: number;
  thickness_in: number;
  layers: number;
  lbf_singled: [number, number];
  lbf_doubled: [number, number];
}
interface PublishedLadderRow {
  combo: string;
  singled_lb: [number, number];
  doubled_lb: [number, number];
}

const BANDS = JSON.parse(
  readFileSync(new URL('bands_38in.json', CATALOGUE), 'utf8'),
) as PublishedBand[];
const LADDER = JSON.parse(
  readFileSync(new URL('band-ladder.json', CATALOGUE), 'utf8'),
) as PublishedLadderRow[];

/** Every published 38 in band, modelled the way the migration backfills one. */
const PUBLISHED: ReadonlyMap<string, BandForceBand> = new Map(
  BANDS.map((row) => {
    const lambdaHi = BAND_STRETCH_LIMIT;
    return [
      row.label,
      {
        stiffnessLbf: stiffnessForRatedMax(row.lbf_singled[1], lambdaHi),
        lambdaHi,
        lambdaLo: lambdaAtHalfForce(lambdaHi),
        restLengthIn: row.length_in,
      },
    ] as const;
  }),
);

function publishedBand(label: string): BandForceBand {
  const band = PUBLISHED.get(label);
  if (band === undefined) throw new Error(`no published band named ${label}`);
  return band;
}

/** "White + Yellow + Orange" → the three modelled bands, singled. */
function ladderStack(combo: string, doubled: boolean): ForceStackBand[] {
  return combo.split(' + ').map((label) => ({ band: publishedBand(label), doubled }));
}

const WHITE = publishedBand('White');
const YELLOW = publishedBand('Yellow');
const HEAVY_GREEN = publishedBand('Heavy Green');

// A hand-built band: C and rest length chosen so the arithmetic in the
// comments is checkable by eye.
const UNIT: BandForceBand = {
  stiffnessLbf: 10,
  lambdaHi: 3,
  lambdaLo: lambdaAtHalfForce(3),
  restLengthIn: 20,
};

describe('the neo-Hookean shape', () => {
  it('is zero at rest, and 8/3 at the 3× ceiling', () => {
    expect(neoHookeanShape(1)).toBe(0);
    expect(neoHookeanShape(3)).toBeCloseTo(3 - 1 / 9, 12);
  });

  it('rises monotonically over the usable range (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 3, noNaN: true }),
        fc.double({ min: 0, max: 2, noNaN: true }),
        (lambda, step) => {
          const next = Math.min(BAND_STRETCH_LIMIT, lambda + step);
          expect(neoHookeanShape(next)).toBeGreaterThanOrEqual(neoHookeanShape(lambda));
        },
      ),
    );
  });
});

describe('calibration: C from the published rating', () => {
  it('puts the rated max exactly at the 3× ceiling', () => {
    // White publishes 20–40 lbf → C = 40 / (3 − 1/9) = 13.846153…
    expect(WHITE.stiffnessLbf).toBeCloseTo(13.846_153_846, 9);
    expect(bandForceAt(WHITE, 3)).toBeCloseTo(40, 9);
    expect(bandForceAt(YELLOW, 3)).toBeCloseTo(20, 9);
    expect(bandForceAt(HEAVY_GREEN, 3)).toBeCloseTo(160, 9);
  });

  it('solves the half-force ratio: 1.7653, the card’s 1.766', () => {
    const lambdaLo = lambdaAtHalfForce(3);
    expect(lambdaLo).toBeCloseTo(1.765_328_9, 6);
    // the card and the spec round it to 1.766; the solve is 1.76533
    expect(lambdaLo).toBeCloseTo(1.766, 2);
    // by construction it lands at exactly half the ceiling's shape value
    expect(neoHookeanShape(lambdaLo)).toBeCloseTo(neoHookeanShape(3) / 2, 12);
  });

  it('refuses a nonsense rating or calibration ratio', () => {
    expect(() => stiffnessForRatedMax(0)).toThrow(/rated max force must be positive/);
    expect(() => stiffnessForRatedMax(40, 1)).toThrow(/must exceed 1/);
    expect(() => lambdaAtHalfForce(1)).toThrow(/must exceed 1/);
  });
});

describe('band force at a stretch ratio', () => {
  it('is zero at rest and below it — a band does not push', () => {
    expect(bandForceAt(WHITE, 1)).toBe(0);
    expect(bandForceAt(WHITE, 0.8)).toBe(0);
  });

  it('reports lbf, hand-checked mid-stretch', () => {
    // λ = 2: f(2) = 2 − 1/4 = 1.75; White's C 13.846… × 1.75 = 24.23 lbf
    expect(bandForceAt(WHITE, 2)).toBeCloseTo(24.230_769, 6);
  });

  it('never falls as the stretch grows (property)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BANDS.map((row) => row.label)),
        fc.double({ min: 1, max: 3, noNaN: true }),
        fc.double({ min: 0, max: 1.5, noNaN: true }),
        (label, lambda, step) => {
          const next = Math.min(BAND_STRETCH_LIMIT, lambda + step);
          expect(bandForceAt(publishedBand(label), next)).toBeGreaterThanOrEqual(
            bandForceAt(publishedBand(label), lambda),
          );
        },
      ),
    );
  });

  it('refuses a stretch past the manual’s 3× limit, and says why', () => {
    expect(() => bandForceAt(WHITE, 3.01)).toThrow(BandStretchLimitError);
    let message = '';
    try {
      bandForceAt(WHITE, 3.4);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('λ = 3.400');
    expect(message).toContain('Never stretch a band more than 3x its original length');
    expect(message).toContain('will not extrapolate');
    // a non-number is a bug, not a stretch
    expect(() => bandForceAt(WHITE, Number.NaN)).toThrow(/must be finite/);
  });

  it('turns a path length into a ratio, λ = path / rest', () => {
    expect(lambdaForPath(38, 114)).toBe(3);
    expect(lambdaForPath(38, 38)).toBe(1);
    expect(() => lambdaForPath(0, 38)).toThrow(/rest length must be positive/);
  });
});

describe('stacks compose the way the chart composes', () => {
  it('adds the bands up at every stretch (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...BANDS.map((row) => row.label)), { minLength: 1, maxLength: 4 }),
        fc.double({ min: 1, max: 3, noNaN: true }),
        (labels, lambda) => {
          const stack = labels.map((label) => ({ band: publishedBand(label), doubled: false }));
          const summed = stack.reduce((total, item) => total + bandForceAt(item.band, lambda), 0);
          expect(stackForceAt(stack, lambda)).toBeCloseTo(summed, 9);
        },
      ),
    );
  });

  it('makes a doubled band exactly two copies, at every stretch (property)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...BANDS.map((row) => row.label)),
        fc.double({ min: 1, max: 3, noNaN: true }),
        (label, lambda) => {
          const band = publishedBand(label);
          const single = stackForceAt([{ band, doubled: false }], lambda);
          const doubled = stackForceAt([{ band, doubled: true }], lambda);
          expect(doubled).toBeCloseTo(single * 2, 12);
        },
      ),
    );
  });

  it('refuses a stack stretch past the limit once, for the whole stack', () => {
    const stack = [
      { band: WHITE, doubled: true },
      { band: YELLOW, doubled: false },
    ];
    expect(() => stackForceAt(stack, 3.2)).toThrow(BandStretchLimitError);
  });
});

describe('the published ladder (127 rows)', () => {
  it('is 127 rows of exactly-additive, exactly-doubling pairs', () => {
    expect(LADDER).toHaveLength(127);
    for (const row of LADDER) {
      expect(row.singled_lb[0] * 2).toBe(row.singled_lb[1]);
      expect(row.doubled_lb).toEqual([row.singled_lb[0] * 2, row.singled_lb[1] * 2]);
    }
  });

  it('reproduces every row within 1%, singled and doubled', () => {
    // The model is calibrated at the top and predicts the bottom, so each row
    // is a real pass/fail: a stack's modelled λ_lo..λ_hi range must equal the
    // chart's [min, max] pair — and the chart is not an input to the model.
    const failures: string[] = [];
    for (const row of LADDER) {
      for (const [state, doubled] of [
        ['singled', false],
        ['doubled', true],
      ] as const) {
        const stack = ladderStack(row.combo, doubled);
        const published = doubled ? row.doubled_lb : row.singled_lb;
        const modelled = stackRatedRangeLbf(stack);
        for (const [index, expected] of published.entries()) {
          const actual = index === 0 ? modelled.minLbf : modelled.maxLbf;
          const error = Math.abs(actual - expected) / expected;
          if (error > 0.01) {
            failures.push(
              `${row.combo} ${state} ${index === 0 ? 'min' : 'max'}: ` +
                `model ${actual.toFixed(3)} vs published ${expected} (${(error * 100).toFixed(2)}%)`,
            );
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('predicts the published minimum from the ratio-derived λ_lo within 15%', () => {
    // Honest note: with λ_lo derived as the half-force ratio this is exact by
    // construction — it is a guard on the *basis*, not extra evidence. It bites
    // the moment a rig-derived λ_lo replaces the ratio (see the next test).
    for (const row of LADDER) {
      const stack = ladderStack(row.combo, false);
      const band = stack[0]?.band;
      if (band === undefined) throw new Error(`row ${row.combo} has no bands`);
      expect(band.lambdaLo).toBeCloseTo(1.765_328_9, 6);
      const modelled = stackRatedRangeLbf(stack);
      expect(Math.abs(modelled.minLbf - row.singled_lb[0]) / row.singled_lb[0]).toBeLessThan(0.15);
    }
  });

  it('would catch a rig-derived λ_lo that misses the published minimum', () => {
    // A rig whose short position sits at λ 1.60 instead of 1.765 predicts a
    // White minimum of 16.745 lbf against a published 20 — a 16% miss, which
    // the 15% tolerance must flag rather than swallow.
    const rigWhite: BandForceBand = { ...WHITE, lambdaLo: 1.6 };
    const range = stackRatedRangeLbf([{ band: rigWhite, doubled: false }]);
    expect(range.minLbf).toBeCloseTo(16.745, 3);
    expect(Math.abs(range.minLbf - 20) / 20).toBeGreaterThan(0.15);
    // the same rig at λ 1.766 passes
    expect(Math.abs(stackRatedRangeLbf([{ band: WHITE, doubled: false }]).minLbf - 20) / 20).toBe(
      0,
    );
  });
});

describe('work per set', () => {
  it('integrates force over the stroke, in in·lbf (closed-form cross-check)', () => {
    // White singled, 20 in of band travel, top at the 3× ceiling:
    // λ: 3.0 → 2.4736842 (Δλ = 20/38); ∫F dL = C·L0·[λ²/2 + 1/λ]
    //   = 13.8461538 × 38 × (4.8333333 − 3.4638099) = 720.579 in·lbf
    const work = setWork([{ band: WHITE, doubled: false }], 20, 1);
    expect(work).toBeCloseTo(720.579, 2);
    expect(meanForceLbf([{ band: WHITE, doubled: false }], 20)).toBeCloseTo(36.029, 3);
  });

  it('starts the stroke where the band is, not at its own max', () => {
    // 20 in of travel on a 38 in band is Δλ 0.526: the bottom is 2.474, whose
    // force is 31.99 lbf — well under the published 20 lbf floor of a *full*
    // 2:1 range, which is why a rep's number and the chart's number differ.
    const { bottom, top } = strokeLambdas(WHITE, 20);
    expect(top).toBe(3);
    expect(bottom).toBeCloseTo(2.473_684_2, 7);
    expect(bandForceAt(WHITE, bottom)).toBeCloseTo(31.988, 3);
  });

  it('bottoms out at rest when the rep is longer than the band can stretch', () => {
    const { bottom, top } = strokeLambdas(UNIT, 100);
    expect(bottom).toBe(1);
    expect(top).toBe(3);
    // and then the integral is the band's whole usable range
    const whole = setWork([{ band: UNIT, doubled: false }], 100, 1);
    const exact = 10 * 20 * ((3 * 3) / 2 + 1 / 3 - (0.5 + 1));
    // Simpson 1/3 on the rational shape, 64 panels: close, not algebraically
    // exact — 1e-8 relative here, which is far inside any display precision
    expect(Math.abs(whole - exact) / exact).toBeLessThan(1e-6);
    expect(whole).toBeCloseTo(exact, 3);
  });

  it('scales with reps, doubles with a doubled band, and sums a stack (properties)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), (reps) => {
        const stack = [{ band: WHITE, doubled: false }] as ForceStackBand[];
        expect(setWork(stack, 20, reps)).toBeCloseTo(setWork(stack, 20, 1) * reps, 9);
      }),
    );
    const single = setWork([{ band: WHITE, doubled: false }], 20, 1);
    expect(setWork([{ band: WHITE, doubled: true }], 20, 1)).toBeCloseTo(single * 2, 9);
    const pair = setWork(
      [
        { band: WHITE, doubled: false },
        { band: YELLOW, doubled: false },
      ],
      20,
      1,
    );
    expect(pair).toBeCloseTo(single + setWork([{ band: YELLOW, doubled: false }], 20, 1), 9);
    // a stack's mean is its summed work over the travel
    expect(pair / 20).toBeCloseTo(
      meanForceLbf(
        [
          { band: WHITE, doubled: false },
          { band: YELLOW, doubled: false },
        ],
        20,
      ),
      9,
    );
  });

  it('is zero for a missed set: no reps or no travel, no work', () => {
    expect(setWork([{ band: WHITE, doubled: true }], 20, 0)).toBe(0);
    expect(setWork([{ band: WHITE, doubled: true }], 0, 10)).toBe(0);
    expect(meanForceLbf([{ band: WHITE, doubled: true }], 0)).toBe(0);
  });

  it('honours an explicit top ratio below the ceiling', () => {
    const atCeiling = setWork([{ band: WHITE, doubled: false }], 20, 1);
    const lower = setWork([{ band: WHITE, doubled: false }], 20, 1, 2.5);
    expect(lower).toBeLessThan(atCeiling);
    expect(strokeLambdas(WHITE, 20, 2.5).top).toBe(2.5);
    expect(() => setWork([{ band: WHITE, doubled: false }], 20, 1, 3.5)).toThrow(
      BandStretchLimitError,
    );
  });

  it('refuses a negative travel instead of guessing a direction', () => {
    expect(() => strokeLambdas(WHITE, -1)).toThrow(/must be >= 0/);
  });
});

describe('the model tag', () => {
  it('is the one stored on every modelled row', () => {
    expect(BAND_FORCE_MODEL).toBe('neo_hookean_v1');
  });
});

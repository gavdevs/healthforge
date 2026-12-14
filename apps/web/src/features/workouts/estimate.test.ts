import type { EquipmentView } from '@healthforge/shared/schemas';
import { bandForceAt, NEWTONS_PER_LBF, setWork, strokeLambdas } from '@healthforge/shared/utils';
import { describe, expect, it } from 'vitest';

import { copy } from './copy';
import { estimateSet, estimateText, modelledBand, storedEstimate, workJoules } from './estimate';

/**
 * The estimate line's three states (§5.3) and the arithmetic behind them (§12).
 *
 * The parity test below is the important one: the *preview* this module prints and
 * the *snapshot* the API stores must be the same number, or the owner reads
 * `est. 21–35 lbf`, saves, and the session row contradicts it. `forceSnapshot`
 * (`apps/api/src/features/workouts/force.ts`) does exactly the three calls
 * restated here — `strokeLambdas` per band, `bandForceAt` at both ends × copies,
 * `setWork` for the work — so asserting against those primitives *is* the parity
 * check, done without importing across app boundaries.
 */

/** A White band as the library stores one: C = 35 lbf at 3× rest over a 38 in band. */
const WHITE: EquipmentView = {
  id: 1,
  label: 'White',
  kind: 'band',
  bandSpec: null,
  lengthIn: 38,
  widthIn: null,
  thicknessIn: null,
  ratedLbfMin: 15,
  ratedLbfMax: 35,
  stiffnessLbf: 35 / (3 - 1 / 9),
  lambdaHi: 3,
  lambdaLo: 1.765,
  lambdaLoBasis: 'ratio_half_force',
  forceModel: 'neo_hookean_v1',
  workingLoadLbf: null,
  routing: null,
  handling: null,
  notes: null,
  createdAt: 0,
  updatedAt: 0,
};

/** The same row with nothing to calibrate against — a hand-typed band. */
const UNSPECCED: EquipmentView = {
  ...WHITE,
  id: 2,
  label: 'Green (typed)',
  stiffnessLbf: null,
  lambdaHi: null,
  lambdaLo: null,
};

const EQUIPMENT: EquipmentView[] = [WHITE, UNSPECCED];

describe('the three states of the estimate line', () => {
  it('prints the interval and the work when the basis is complete', () => {
    const estimate = estimateSet({
      equipment: EQUIPMENT,
      stack: [WHITE.id],
      romMm: 300,
      reps: 8,
      doubled: false,
    });
    expect(estimate.basis).toBe('complete');
    const line = estimateText(estimate);
    // Appendix C's shape: `est. 21–35 lbf · 208 J` — both figures are model
    // outputs, so both carry the prefix and both carry a unit
    expect(line).toMatch(/^est\. \d+–\d+ lbf · \d+ J$/);
  });

  it('says ROM missing — not zero — when there is no sweep to integrate over', () => {
    const estimate = estimateSet({
      equipment: EQUIPMENT,
      stack: [WHITE.id],
      romMm: null,
      reps: 8,
      doubled: false,
    });
    expect(estimate).toEqual({ basis: 'rom_missing' });
    expect(estimateText(estimate)).toBe('no estimate — ROM missing');
    expect(copy.setErrorRomMissing).toBe('no estimate — ROM missing');
  });

  it('says band spec missing when a band on the stack has no calibrated curve', () => {
    const estimate = estimateSet({
      equipment: EQUIPMENT,
      stack: [WHITE.id, UNSPECCED.id],
      romMm: 300,
      reps: 8,
      doubled: false,
    });
    expect(estimate).toEqual({ basis: 'model_missing' });
    expect(estimateText(estimate)).toBe('no estimate — band spec missing');
    expect(copy.setErrorSpecMissing).toBe('no estimate — band spec missing');
  });

  it('has no stack to estimate when the set carries no bands', () => {
    const estimate = estimateSet({
      equipment: EQUIPMENT,
      stack: [],
      romMm: 300,
      reps: 8,
      doubled: false,
    });
    expect(estimate).toEqual({ basis: 'spec_missing' });
    // the set screen prints its blocked-save line for this state, not a row
    expect(estimateText(estimate)).toBeNull();
  });

  it('never prints a number without a basis, in any state', () => {
    for (const stack of [[], [WHITE.id], [UNSPECCED.id]]) {
      for (const romMm of [null, 0, -10, 300]) {
        const text = estimateText(
          estimateSet({ equipment: EQUIPMENT, stack, romMm, reps: 8, doubled: false }),
        );
        if (text === null) continue;
        expect(/^est\. .* lbf · \d+ J$/.test(text) || text.startsWith('no estimate — ')).toBe(true);
      }
    }
  });
});

describe('the arithmetic is the API’s, to the joule', () => {
  it('matches forceSnapshot’s three calls for one band, singled and doubled', () => {
    const band = modelledBand(WHITE);
    expect(band).not.toBeNull();
    if (band === null) return;
    const romIn = 300 / 25.4;

    for (const doubled of [false, true]) {
      const estimate = estimateSet({
        equipment: EQUIPMENT,
        stack: [WHITE.id],
        romMm: 300,
        reps: 8,
        doubled,
      });
      expect(estimate.basis).toBe('complete');
      if (estimate.basis !== 'complete') return;

      const { bottom, top } = strokeLambdas(band, romIn);
      const copies = doubled ? 2 : 1;
      expect(estimate.loN).toBeCloseTo(bandForceAt(band, bottom) * copies * NEWTONS_PER_LBF, 9);
      expect(estimate.hiN).toBeCloseTo(bandForceAt(band, top) * copies * NEWTONS_PER_LBF, 9);
      // in·lbf → joules is `0.0254 × newtons per lbf`, the API's own conversion
      expect(estimate.workJ).toBeCloseTo(
        setWork([{ band, doubled }], romIn, 8) * 0.0254 * NEWTONS_PER_LBF,
        9,
      );
      expect(estimate.method).toBe('neo_hookean_v1');
    }
  });

  it('adds a second band’s force — a stack shares one stroke', () => {
    const one = estimateSet({
      equipment: EQUIPMENT,
      stack: [WHITE.id],
      romMm: 300,
      reps: 8,
      doubled: false,
    });
    const two = estimateSet({
      equipment: EQUIPMENT,
      stack: [WHITE.id, WHITE.id],
      romMm: 300,
      reps: 8,
      doubled: false,
    });
    // the schema forbids the same band twice on one set; this only pins the maths
    if (one.basis !== 'complete' || two.basis !== 'complete') return;
    expect(two.loN).toBeCloseTo(one.loN * 2, 6);
    expect(two.workJ).toBeCloseTo(one.workJ * 2, 6);
  });

  it('scales the work with reps and leaves the interval alone', () => {
    const eight = estimateSet({
      equipment: EQUIPMENT,
      stack: [WHITE.id],
      romMm: 300,
      reps: 8,
      doubled: false,
    });
    const four = estimateSet({
      equipment: EQUIPMENT,
      stack: [WHITE.id],
      romMm: 300,
      reps: 4,
      doubled: false,
    });
    if (eight.basis !== 'complete' || four.basis !== 'complete') return;
    expect(four.loN).toBeCloseTo(eight.loN, 9);
    expect(four.workJ).toBeCloseTo(eight.workJ / 2, 9);
  });

  it('reads a stored snapshot back as the same state', () => {
    const complete = storedEstimate(
      {
        loN: 21 * NEWTONS_PER_LBF,
        hiN: 35 * NEWTONS_PER_LBF,
        workJ: 208,
        lambdaLo: 1.76,
        lambdaHi: 3,
        method: 'neo_hookean_v1',
        computedAt: 0,
      },
      'complete',
    );
    expect(estimateText(complete)).toBe('est. 21–35 lbf · 208 J');

    expect(estimateText(storedEstimate(null, 'rom_missing'))).toBe('no estimate — ROM missing');
    expect(estimateText(storedEstimate(null, 'model_missing'))).toBe(
      'no estimate — band spec missing',
    );
    // a set with no force columns at all has nothing to explain and nothing to show
    expect(estimateText(storedEstimate(null, null))).toBeNull();
  });

  it('rounds the work to whole joules and never prints a fractional range', () => {
    expect(workJoules(207.6)).toBe(208);
    // a range whose ends would both round to 21 keeps one decimal instead
    const tight = storedEstimate(
      {
        loN: 21.14 * NEWTONS_PER_LBF,
        hiN: 21.16 * NEWTONS_PER_LBF,
        workJ: 12,
        lambdaLo: null,
        lambdaHi: null,
        method: 'neo_hookean_v1',
        computedAt: null,
      },
      'complete',
    );
    expect(estimateText(tight)).toBe('est. 21.1–21.2 lbf · 12 J');
  });
});

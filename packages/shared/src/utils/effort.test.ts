import { describe, expect, it } from 'vitest';

import {
  calibrationDelta,
  comparisonRows,
  EFFORT,
  effortIndex,
  hardness,
  hrLoad,
  normalizedHr,
  normalizedStrength,
  strengthLoad,
} from './effort';

// Every expected value below is hand-computed; the arithmetic is in the
// comment above each assertion.

describe('effort index (plan §6D.1)', () => {
  it('defaults a missing RIR to hardness 0.7', () => {
    // 10 reps × 0.7 (no RIR) + 8 reps × (1 − 2/10 = 0.8) = 7 + 6.4 = 13.4
    expect(strengthLoad([{ reps: 10 }, { reps: 8, rir: 2 }])).toBe(13.4);
  });

  it('maps RIR 0 to hardness 1 and RIR 10 to hardness 0', () => {
    expect(hardness({ reps: 5, rir: 0 })).toBe(1);
    expect(hardness({ reps: 5, rir: 10 })).toBe(0);
    // 10 × 1 = 10, …and 10 × 0 = 0
    expect(strengthLoad([{ reps: 10, rir: 0 }])).toBe(10);
    expect(strengthLoad([{ reps: 10, rir: 10 }])).toBe(0);
  });

  it('computes HR load from zone minutes, else from the average-HR reserve', () => {
    // zones: 10×1 + 5×2 + 0×3 + 0×4 + 0×5 = 10 + 10 = 20
    expect(
      hrLoad({
        durationMin: 60,
        avgHr: 120,
        restingHr: 60,
        maxHr: 180,
        zoneMinutes: [10, 5, 0, 0, 0],
      }),
    ).toBe(20);
    // avg-HR branch: 60 × (120 − 60) / (180 − 60) = 60 × 60/120 = 30
    expect(hrLoad({ durationMin: 60, avgHr: 120, restingHr: 60, maxHr: 180 })).toBe(30);
  });

  it('applies both weights on the full basis and caps each part at 1', () => {
    // strengthLoad = 40×1 + 40×1 = 80 → 0.6 × min(1, 80/40) = 0.6
    // hrLoad = 20×1 + 20×2 + 20×3 = 120 → 0.4 × min(1, 120/60) = 0.4
    // index = round1(100 × (0.6 + 0.4)) = 100
    const view = effortIndex(
      [
        { reps: 40, rir: 0 },
        { reps: 40, rir: 0 },
      ],
      { durationMin: 60, avgHr: 120, restingHr: 60, maxHr: 180, zoneMinutes: [20, 20, 20, 0, 0] },
    );
    expect(view).toEqual({
      strengthLoad: 80,
      hrLoad: 120,
      index: 100,
      basis: 'full',
    });
  });

  it('falls back to strength-only when the HR basis is absent or unusable', () => {
    // 20 effective reps, no HR → 100 × min(1, 20/40) = 50
    expect(effortIndex([{ reps: 20, rir: 0 }], null)).toEqual({
      strengthLoad: 20,
      hrLoad: null,
      index: 50,
      basis: 'strength_only',
    });
    // maxHr === restingHr is a missing reserve: null load, strength-only 50
    expect(
      effortIndex([{ reps: 20, rir: 0 }], {
        durationMin: 10,
        avgHr: 100,
        restingHr: 100,
        maxHr: 100,
      }),
    ).toEqual({
      strengthLoad: 20,
      hrLoad: null,
      index: 50,
      basis: 'strength_only',
    });
  });

  it('keeps the HR basis on a zero-set session but gives it zero strength', () => {
    // hrLoad = 60 × (120 − 60)/(180 − 60) = 30
    // index = round1(100 × (0.6×0 + 0.4×min(1, 30/60))) = 100 × 0.2 = 20
    expect(effortIndex([], { durationMin: 60, avgHr: 120, restingHr: 60, maxHr: 180 })).toEqual({
      strengthLoad: 0,
      hrLoad: 30,
      index: 20,
      basis: 'full',
    });
    // no HR, no sets → 0 with the strength-only basis
    expect(effortIndex([])).toEqual({
      strengthLoad: 0,
      hrLoad: null,
      index: 0,
      basis: 'strength_only',
    });
  });
});

describe('comparison rows (plan §6D.1)', () => {
  it('passes device strain through verbatim and leaves delta null without felt', () => {
    // strengthLoad = 5 × 1 = 5 → measuredStrength = round1(100 × 5/40) = 12.5
    // index = 12.5; sessionRpe 1 → felt = 10; delta = 10 − 12.5 = −2.5
    // strain is its own 0–21 number: 17.4 in, 17.4 out, never rescaled
    const [row] = comparisonRows([
      {
        sessionId: 1,
        date: '2026-12-10',
        sets: [{ reps: 5, rir: 0 }],
        sessionRpe: 1,
        deviceStrain: 17.4,
      },
    ]);
    expect(row).toEqual({
      sessionId: 1,
      date: '2026-12-10',
      felt: 10,
      measuredStrength: 12.5,
      measuredHr: null,
      deviceStrain: 17.4,
      delta: -2.5,
      index: 12.5,
    });
  });

  it('leaves felt and delta null when there is no session RPE and no set', () => {
    // no sets, no RPE, no HR → index 0, strength 0, felt null, delta null
    const [row] = comparisonRows([
      { sessionId: 2, date: '2026-12-11', sets: [], sessionRpe: null },
    ]);
    expect(row).toEqual({
      sessionId: 2,
      date: '2026-12-11',
      felt: null,
      measuredStrength: 0,
      measuredHr: null,
      deviceStrain: null,
      delta: null,
      index: 0,
    });
  });

  it('derives felt from the mean per-set hardness when no session RPE is given', () => {
    // sets: rir 2 → 0.8, rir 6 → 0.4; mean = 0.6 → felt = round1(100 × 0.6) = 60
    // strengthLoad = 10×0.8 + 10×0.4 = 12 → index = round1(100 × 12/40) = 30
    // delta = 60 − 30 = 30
    const [row] = comparisonRows([
      {
        sessionId: 3,
        date: '2026-12-12',
        sets: [
          { reps: 10, rir: 2 },
          { reps: 10, rir: 6 },
        ],
      },
    ]);
    expect(row.felt).toBe(60);
    expect(row.index).toBe(30);
    expect(row.delta).toBe(30);
  });

  it('uses custom constants for the target and therefore the row', () => {
    // default: 100 × min(1, 10/40) = 25
    const [normal] = comparisonRows([
      { sessionId: 4, date: '2026-12-13', sets: [{ reps: 10, rir: 0 }] },
    ]);
    expect(normal.measuredStrength).toBe(25);
    expect(normal.index).toBe(25);
    // custom target 20: 100 × min(1, 10/20) = 50
    const constants = { ...EFFORT, effectiveRepsTarget: 20 };
    const [custom] = comparisonRows(
      [{ sessionId: 4, date: '2026-12-13', sets: [{ reps: 10, rir: 0 }] }],
      constants,
    );
    expect(custom.measuredStrength).toBe(50);
    expect(custom.index).toBe(50);
    expect(custom.felt).toBe(100);
    expect(custom.delta).toBe(50);
  });
});

describe('the calibration block’s halves (rebuild W8)', () => {
  it('puts effective reps on the index’s own 0–100 and caps at the target', () => {
    // 8 reps at RIR 2 = 6.4 effective reps → 100 × 6.4/40 = 16
    expect(normalizedStrength(strengthLoad([{ reps: 8, rir: 2 }]))).toBe(16);
    // 40 effective reps is a full strength session; 80 is still 100
    expect(normalizedStrength(40)).toBe(100);
    expect(normalizedStrength(80)).toBe(100);
  });

  it('normalizes the aerobic half and passes a missing basis through as null', () => {
    // 30 TRIMP against a 60 target = 50
    expect(normalizedHr(30)).toBe(50);
    expect(normalizedHr(90)).toBe(100);
    expect(normalizedHr(null)).toBeNull();
  });

  it('signs the delta on the felt scale and nulls it when either half is missing', () => {
    // felt 7.0 against a strength estimate of 16 → 7.0 − 1.6 = +5.4
    expect(calibrationDelta(7, 16)).toBe(5.4);
    // a strength estimate below the felt rating is a negative delta, not a zero
    expect(calibrationDelta(6, 64)).toBe(-0.4);
    // an exact match is a real 0, and it is a number, not a dash
    expect(calibrationDelta(5, 50)).toBe(0);
    expect(calibrationDelta(null, 50)).toBeNull();
    expect(calibrationDelta(5, null)).toBeNull();
  });

  it('keeps HR and strain out of the delta', () => {
    // the row's own delta mixes 40 % HR into the index; the calibration delta
    // is felt against the strength half only, so the two disagree by design
    const [row] = comparisonRows([
      {
        sessionId: 9,
        date: '2026-12-13',
        sets: [{ reps: 8, rir: 2 }],
        hr: { durationMin: 42, avgHr: 140, restingHr: 50, maxHr: 180 },
        sessionRpe: 7,
      },
    ]);
    expect(row.measuredStrength).toBe(16);
    expect(row.delta).not.toBe(calibrationDelta(7, row.measuredStrength));
    expect(calibrationDelta(7, row.measuredStrength)).toBe(5.4);
  });
});

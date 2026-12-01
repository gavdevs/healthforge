import { describe, expect, it } from 'vitest';

import {
  CM_PER_IN,
  cmToIn,
  cupsToMl,
  flOzToMl,
  formatLengthCm,
  formatPortionLabel,
  formatRateKgPerWeek,
  formatVolumeMl,
  formatWaterMl,
  formatWeightGrams,
  formatWeightKg,
  G_PER_KG,
  G_PER_LB,
  G_PER_OZ,
  gramsToLb,
  gramsToOz,
  inToCm,
  kgToLb,
  lbToGrams,
  lbToKg,
  mlToCups,
  mlToFlOz,
  mlToTbsp,
  mlToTsp,
  ozToGrams,
  roundTo,
  tbspToMl,
  tspToMl,
} from './units';

// P12 display units: exact constants, honest conversions, and the labels the
// owner actually reads. Storage never moves — these are rendering only.

describe('units — exact physical constants', () => {
  it('uses the exact avoirdupois pound and ounce', () => {
    expect(G_PER_LB).toBe(453.59237);
    // 16 oz is exactly one pound
    expect(G_PER_OZ * 16).toBeCloseTo(G_PER_LB, 9);
    expect(G_PER_KG).toBe(1000);
  });

  it('round-trips mass conversions without drift', () => {
    for (const grams of [1, 28.349523125, 100, 151, 453.59237, 1588, 12_345.6]) {
      expect(lbToGrams(gramsToLb(grams))).toBeCloseTo(grams, 9);
      expect(ozToGrams(gramsToOz(grams))).toBeCloseTo(grams, 9);
    }
    expect(kgToLb(1)).toBeCloseTo(2.2046226218, 9);
    expect(lbToKg(2.2046226218)).toBeCloseTo(1, 9);
  });

  it('converts kitchen volumes against the exact US definitions', () => {
    expect(flOzToMl(mlToFlOz(2500))).toBeCloseTo(2500, 9);
    expect(mlToCups(cupsToMl(1))).toBeCloseTo(1, 9);
    expect(mlToCups(cupsToMl(2))).toBeCloseTo(2, 9);
    expect(mlToTbsp(tbspToMl(3))).toBeCloseTo(3, 9);
    expect(mlToTsp(tspToMl(2))).toBeCloseTo(2, 9);
    // 1 cup = 16 tbsp = 48 tsp (the US kitchen's own ratios)
    expect(cupsToMl(1) / tbspToMl(1)).toBeCloseTo(16, 9);
    expect(tbspToMl(1) / tspToMl(1)).toBeCloseTo(3, 9);
  });

  it('converts centimetres against the exact inch', () => {
    expect(CM_PER_IN).toBe(2.54);
    expect(cmToIn(2.54)).toBeCloseTo(1, 12);
    expect(inToCm(cmToIn(96.5))).toBeCloseTo(96.5, 12);
  });
});

describe('units — mass labels (grams stay visible)', () => {
  it("renders the card's worked example: 1,588 g as 3.5 lb (1,588 g)", () => {
    expect(formatWeightGrams(1588, 'us')).toBe('3.5 lb (1,588 g)');
  });

  it('uses ounces below a pound and keeps the grams secondary', () => {
    expect(formatWeightGrams(151, 'us')).toBe('5.3 oz (151 g)');
    expect(formatWeightGrams(85, 'us')).toBe('3 oz (85 g)');
  });

  it('metric shows kg above 1 kg and grams below, with the exact grams', () => {
    expect(formatWeightGrams(151, 'metric')).toBe('151 g');
    expect(formatWeightGrams(1588, 'metric')).toBe('1.59 kg (1,588 g)');
  });

  it('formats body weight in kg storage without losing the kg', () => {
    expect(formatWeightKg(80, 'us')).toBe('176.4 lb (80 kg)');
    expect(formatWeightKg(80, 'metric')).toBe('80 kg');
  });

  it('formats a weekly rate in the display unit', () => {
    expect(formatRateKgPerWeek(-0.2, 'metric')).toBe('-0.2 kg/week');
    expect(formatRateKgPerWeek(0.2, 'us')).toBe('+0.44 lb/week');
    expect(formatRateKgPerWeek(0, 'us')).toBe('0 lb/week');
  });

  it('rounds to one decimal without binary noise', () => {
    expect(roundTo(0.1 + 0.2, 1)).toBe(0.3);
    // below half an ounce the ounce readout would say "0 oz" — grams alone
    expect(formatWeightGrams(1, 'us')).toBe('1 g');
  });
});

describe('units — water, volume and tape', () => {
  it('shows fl oz alongside the canonical ml', () => {
    expect(formatWaterMl(2500, 'us')).toBe('84.5 fl oz (2,500 ml)');
    expect(formatWaterMl(2500, 'metric')).toBe('2,500 ml');
  });

  it('picks cup, then tbsp, then tsp', () => {
    expect(formatVolumeMl(cupsToMl(1), 'us')).toBe('1 cup (237 ml)');
    expect(formatVolumeMl(cupsToMl(2), 'us')).toBe('2 cups (473 ml)');
    expect(formatVolumeMl(tbspToMl(2), 'us')).toBe('2 tbsp (30 ml)');
    expect(formatVolumeMl(tspToMl(1), 'us')).toBe('1 tsp (5 ml)');
    expect(formatVolumeMl(240, 'metric')).toBe('240 ml');
  });

  it('shows tape measurements in inches with cm secondary', () => {
    expect(formatLengthCm(96.5, 'us')).toBe('38 in (96.5 cm)');
    expect(formatLengthCm(96.5, 'metric')).toBe('96.5 cm');
  });
});

describe('units — portion labels', () => {
  it('a bare household name gains the US weight; grams stay', () => {
    expect(formatPortionLabel({ name: '1 chop', grams: 151 }, 'us')).toBe(
      '1 chop (5.3 oz · 151 g)',
    );
  });

  it("keeps a source's own US wording and appends the grams", () => {
    expect(formatPortionLabel({ name: '3 oz', grams: 85 }, 'us')).toBe('3 oz (85 g)');
    expect(formatPortionLabel({ name: '1 cup', grams: 240 }, 'us')).toBe('1 cup (240 g)');
  });

  it('metric is name + grams only', () => {
    expect(formatPortionLabel({ name: '1 chop', grams: 151 }, 'metric')).toBe('1 chop (151 g)');
  });

  it('a large named portion reads in pounds', () => {
    expect(formatPortionLabel({ name: '1 roast', grams: 907.18474 }, 'us')).toBe(
      '1 roast (2 lb · 907 g)',
    );
  });
});

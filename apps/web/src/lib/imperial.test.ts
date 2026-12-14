import { expect, it } from 'vitest';

import {
  inchesLabel,
  inchesToMm,
  lbfLabel,
  lbfToNewtons,
  MM_PER_IN,
  mmNote,
  mmToInches,
  N_PER_LBF,
  newtonNote,
  newtonsToLbf,
  specLbfRangeLabel,
} from './imperial';

it('converts newtons to pounds-force and back without drift', () => {
  expect(newtonsToLbf(N_PER_LBF)).toBeCloseTo(1, 10);
  expect(lbfToNewtons(1)).toBeCloseTo(N_PER_LBF, 10);
  expect(newtonsToLbf(lbfToNewtons(40))).toBeCloseTo(40, 10);
});

it('converts millimetres to inches and back', () => {
  expect(mmToInches(MM_PER_IN)).toBeCloseTo(1, 10);
  expect(inchesToMm(12)).toBeCloseTo(304.8, 10);
  expect(mmToInches(inchesToMm(38))).toBeCloseTo(38, 10);
});

it('reads forces in lbf, whole numbers without a trailing .0', () => {
  // 89 N is the "20 lbf" White band's stored min force
  expect(lbfLabel(88.96)).toBe('20 lbf');
  expect(lbfLabel(177.93)).toBe('40 lbf');
  expect(lbfLabel(98.1, 2)).toBe('22.05 lbf');
});

it('reads lengths in inches', () => {
  expect(inchesLabel(965.2)).toBe('38 in');
  expect(inchesLabel(304.8)).toBe('12 in');
  expect(inchesLabel(279.4)).toBe('11 in');
});

it('renders a stored force spec as a printed-label style range, marked estimated', () => {
  const label = specLbfRangeLabel({
    minForceN: 88.96,
    maxForceN: 177.93,
    restLengthMm: 965.2,
    maxElongationMm: 2_895.6,
  });
  expect(label).toBe('20–40 lbf, est.');
});

it('keeps metric only as a secondary note', () => {
  expect(mmNote(965.2)).toBe('965.2 mm stored');
  expect(newtonNote(177.93)).toBe('177.9 N stored');
});

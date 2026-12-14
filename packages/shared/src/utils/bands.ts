// P18 band equipment math — one pure module, property-tested (spec). The
// model is deliberately simple and disclosed everywhere it surfaces:
// each band's force is linear between its two spec points (minForceN at
// rest, maxForceN at maxElongationMm), a doubled band pulls as two, and a
// set's volume is the integral of the stack's composite force curve over
// the rep's elongation range by composite Simpson's 1/3, stored in joules.
// Tunable defaults, not scientific claims — every display says
// "estimate — from band specs".

import type { BandSpec } from '../schemas/workouts';

/** Standard gravity (ISO 80000-3): the one kg↔N conversion in the app. */
export const NEWTONS_PER_KG = 9.80665;
export const KG_PER_NEWTON = 1 / NEWTONS_PER_KG;

/** International avoirdupois pound-force: the only lbf↔N conversion. Published
 * ladder ratings stay in lbf; a computed force is compared with them only
 * through this constant (it never becomes a band spec). */
export const NEWTONS_PER_LBF = 4.4482216152605;
export const LBF_PER_NEWTON = 1 / NEWTONS_PER_LBF;

/** A band's usable stretch: from rest length to max elongation, mm. */
export function bandReachMm(band: BandSpec): number {
  return band.maxElongationMm - band.restLengthMm;
}

/**
 * A single band's force at `elongationMm` beyond rest (mm), newtons —
 * linear between the spec points, clamped outside them:
 *   F(e) = minForceN + (maxForceN − minForceN) · e / reach
 * at e ≤ 0 the band has no extension beyond rest (minForceN); at
 * e ≥ reach it is at its labeled maximum (maxForceN).
 */
export function bandForceCurveAt(band: BandSpec, elongationMm: number): number {
  const reach = bandReachMm(band);
  if (reach <= 0) return band.minForceN;
  const e = Math.min(Math.max(elongationMm, 0), reach);
  return band.minForceN + ((band.maxForceN - band.minForceN) * e) / reach;
}

/** One band in a stack: the spec plus its doubling state. */
export interface StackBand {
  band: BandSpec;
  /** a doubled band pulls as two */
  doubled: boolean;
}

/** The composite force of the stack at `elongationMm` beyond rest, newtons. */
export function stackForceCurve(stack: ReadonlyArray<StackBand>, elongationMm: number): number {
  let total = 0;
  for (const item of stack) {
    total += bandForceCurveAt(item.band, elongationMm) * (item.doubled ? 2 : 1);
  }
  return total;
}

/** Simpson panels over the sweep — even, fixed, cheap; exact on the model's
 * piecewise-linear curves up to the clamp kinks. */
const SIMPSON_PANELS = 64;

/**
 * A set's total work, joules: ∫ F dx over elongation [0, romMm] (the rep
 * sweeps from the band's rest-aligned anchor out to romMm of stretch),
 * × reps, by composite Simpson's 1/3. F in newtons, dx in metres.
 */
export function bandSetVolume(
  stack: ReadonlyArray<StackBand>,
  romMm: number,
  reps: number,
): number {
  if (romMm <= 0 || reps <= 0) return 0;
  const h = romMm / SIMPSON_PANELS; // mm per panel
  let sum = stackForceCurve(stack, 0) + stackForceCurve(stack, romMm);
  for (let i = 1; i < SIMPSON_PANELS; i++) {
    sum += stackForceCurve(stack, i * h) * (i % 2 === 1 ? 4 : 2);
  }
  // ∫ in N·mm → N·m (joules): mm→m factor 1/1000, per rep × reps
  return (sum * h * reps) / 3000; // h/3 × 1/1000 = h/3000
}

/** The stack's mean force over the sweep, newtons — the honest single
 * number to compare across band sessions; same for every rep. */
export function bandMeanForce(stack: ReadonlyArray<StackBand>, romMm: number): number {
  if (romMm <= 0) return 0;
  return bandSetVolume(stack, romMm, 1) / (romMm / 1000);
}

/** kg display for a force in newtons — the pickers' "15–35 kg" rendering. */
export function forceRangeKgLabel(band: BandSpec): string {
  const min = round1(band.minForceN * KG_PER_NEWTON);
  const max = round1(band.maxForceN * KG_PER_NEWTON);
  return `${min}–${max} kg`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

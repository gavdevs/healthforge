// Band force model v2 (docs/research/band-force-model.md) — one pure module,
// imperial throughout, replacing the "a rating is not a force" dead end with a
// derived curve that is still honest about what it is.
//
// A latex band is an elastomer, so its force rises non-linearly with the
// extension ratio λ = (L0 + ΔL) / L0. The nominal stress in uniaxial extension
// of an incompressible neo-Hookean solid has the textbook form
//
//     f(λ) = λ − 1/λ²        (dimensionless shape)
//     F(λ) = C · f(λ)        (C = the band's stiffness, lbf)
//
// which is monotonic, stiffens as λ grows and is exactly zero at λ = 1 — all
// from one free parameter per band. C is calibrated to the only quantitative
// number the manufacturer publishes: the top of the band's stacked rating,
// which the band manual's "never stretch a band more than 3x its original
// length" pins at λ = 3, so F(3) = rated_lbf_max. Everything else follows from
// the shape; nothing here is a measured trace, and every surface that shows a
// number from this module labels it an estimate.
//
// The published range's *minimum* is then a prediction, not an input: the
// model says the bottom of a 2:1 rating happens where f(λ) = f(3)/2, i.e.
// λ ≈ 1.765. Whether that λ lines up with a real rig's short position depends
// on platform height, the bar's hook offset and the bar's length — none of
// which the manuals publish, so the stored basis is recorded per band
// (`lambdaLoBasis`) instead of assumed.
//
// Imperial on purpose: lbf, in, in·lbf. The published ladder and every manual
// are imperial, and a unit conversion at the boundary is where numbers go
// wrong. No kg, no mm, no joules in this module.

/** The method tag stored on a modelled band row; a measured curve would replace it. */
export const BAND_FORCE_MODEL = 'neo_hookean_v1';

/**
 * The usable extension ratio ceiling: the band manual's stretch limit, quoted
 * verbatim wherever the model refuses a stretch past it.
 */
export const BAND_STRETCH_LIMIT = 3;

/** The manual sentence the ceiling comes from — quoted in the refusal. */
export const BAND_STRETCH_LIMIT_SOURCE =
  'the band manual: "Never stretch a band more than 3x its original length"';

/** A 38 in band's worked ceiling: 3 × 38 in, the manual's own example. */
export const BAND_38IN_STRETCH_CEILING_IN = 38 * BAND_STRETCH_LIMIT;

/**
 * How a band's `lambda_lo` was arrived at, recorded per row in
 * `equipment.lambda_lo_basis` (the union lives in schemas/workouts.ts as
 * `LambdaLoBasisSchema`): `ratio_half_force` = solved from the published 2:1
 * rating (f(λ) = f(λ_hi)/2); `rig_geometry` = derived from a measured rig's
 * short position. The manuals publish no platform height, hook offset or
 * mounting height, so today every stored row is the ratio basis.
 */

/**
 * A stretch ratio past what the manual allows. Thrown, never clamped: a
 * silently rescaled number is worse than a refusal, because it looks like a
 * measurement.
 */
export class BandStretchLimitError extends Error {
  readonly lambda: number;
  readonly lambdaHi: number;

  constructor(lambda: number, lambdaHi: number) {
    super(
      `refusing stretch ratio λ = ${lambda.toFixed(3)}: a band tops out at ${lambdaHi.toFixed(2)}× ` +
        `its rest length (${BAND_STRETCH_LIMIT_SOURCE}). Shorten the stretch or lengthen the ` +
        'band setup — the model will not extrapolate past the manual.',
    );
    this.name = 'BandStretchLimitError';
    this.lambda = lambda;
    this.lambdaHi = lambdaHi;
  }
}

/** The neo-Hookean shape function, f(λ) = λ − 1/λ². Zero at λ = 1. */
export function neoHookeanShape(lambda: number): number {
  return lambda - 1 / (lambda * lambda);
}

/**
 * C for a band whose published rating tops out at `ratedLbfMax`, given the
 * extension ratio that max applies at (the manual's 3.0 by default):
 * `C = ratedLbfMax / f(λ_hi)`.
 */
export function stiffnessForRatedMax(ratedLbfMax: number, lambdaHi = BAND_STRETCH_LIMIT): number {
  if (!(ratedLbfMax > 0)) {
    throw new Error(`a rated max force must be positive, got ${ratedLbfMax}`);
  }
  if (!(lambdaHi > 1)) {
    throw new Error(`the calibration stretch ratio must exceed 1, got ${lambdaHi}`);
  }
  return ratedLbfMax / neoHookeanShape(lambdaHi);
}

/**
 * The extension ratio at which the model predicts half the calibrated max —
 * the bottom of a published 2:1 rating. Solved from f(λ) = f(λ_hi)/2 by
 * bisection on (1, λ_hi); 1.7653 for the manual's 3.0 ceiling.
 */
export function lambdaAtHalfForce(lambdaHi = BAND_STRETCH_LIMIT): number {
  if (!(lambdaHi > 1)) {
    throw new Error(`the stretch ratio must exceed 1, got ${lambdaHi}`);
  }
  const target = neoHookeanShape(lambdaHi) / 2;
  let lo = 1;
  let hi = lambdaHi;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (neoHookeanShape(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** The extension ratio a band is at when stretched to `pathIn` inches, λ = path/L0. */
export function lambdaForPath(restLengthIn: number, pathIn: number): number {
  if (!(restLengthIn > 0)) throw new Error(`rest length must be positive, got ${restLengthIn}`);
  return pathIn / restLengthIn;
}

/** The least a band needs to be modelled: the curve exists from these two numbers. */
export interface BandStiffness {
  /** C, lbf — see stiffnessForRatedMax */
  stiffnessLbf: number;
  /** the ratio the rated max applies at; also the model's ceiling for this band */
  lambdaHi: number;
}

/** A band ready to model a rep: the curve plus the rest length that turns inches into Δλ. */
export interface BandForceBand extends BandStiffness {
  /** solved or derived bottom-of-range ratio — see lambdaLoBasis on the row */
  lambdaLo: number;
  /** published rest length, inches (38 for the owner's bands) */
  restLengthIn: number;
}

/** One band in a stack: its model plus its doubling state (same shape as P18's StackBand). */
export interface ForceStackBand {
  band: BandForceBand;
  /** a doubled band pulls as two copies of the same curve */
  doubled: boolean;
}

/**
 * Refuse a stretch the manual does not allow. Every force read goes through
 * here, so no surface can quietly report a force at λ > 3.
 */
function assertStretchable(band: BandStiffness, lambda: number): void {
  if (!Number.isFinite(lambda)) {
    throw new Error(`a stretch ratio must be finite, got ${lambda}`);
  }
  if (lambda > band.lambdaHi) throw new BandStretchLimitError(lambda, band.lambdaHi);
}

/**
 * One band's force at extension ratio `lambda`, lbf.
 *
 * At or below rest the band is slack and pushes nothing (the model returns 0 —
 * an elastomer has no compression branch), and past the band's ceiling it
 * throws `BandStretchLimitError` rather than extrapolating.
 */
export function bandForceAt(band: BandStiffness, lambda: number): number {
  assertStretchable(band, lambda);
  if (!(lambda > 1)) return 0;
  return band.stiffnessLbf * neoHookeanShape(lambda);
}

/**
 * A stack's force at `lambda`, lbf. Bands stacked on the same rig share λ
 * (same stretch, same anchors), so their forces simply add — which is exactly
 * how the published ladder composes, and why a stack's range is the sum of its
 * parts. A doubled band counts twice.
 */
export function stackForceAt(
  stack: ReadonlyArray<{ band: BandStiffness; doubled: boolean }>,
  lambda: number,
): number {
  let total = 0;
  for (const item of stack) {
    total += bandForceAt(item.band, lambda) * (item.doubled ? 2 : 1);
  }
  return total;
}

/**
 * The λ window one rep sweeps. The top is the band's calibrated ceiling (the
 * configuration the published max describes) unless the caller names a lower
 * top; the bottom is `romIn` of band travel earlier, because a rep shortens by
 * a length, not by a ratio: Δλ = romIn / L0. A rep longer than the band's own
 * stretch travel bottoms out at rest (λ = 1), where the band is slack.
 */
export function strokeLambdas(
  band: BandForceBand,
  romIn: number,
  topLambda?: number,
): { bottom: number; top: number } {
  if (!(romIn >= 0)) throw new Error(`a rep's travel must be >= 0 in, got ${romIn}`);
  const top = topLambda ?? band.lambdaHi;
  assertStretchable(band, top);
  if (!(top > 1)) throw new Error(`a stroke's top ratio must exceed 1, got ${top}`);
  const bottom = Math.max(1, top - romIn / band.restLengthIn);
  return { bottom, top };
}

/** Simpson panels over the λ sweep — even, fixed, cheap, and exact on the cubic shape. */
const SIMPSON_PANELS = 64;

/**
 * Work done by one band over λ ∈ [bottom, top], in·lbf:
 *
 *     ∫ F dL = L0 · ∫ F(λ) dλ
 *
 * by composite Simpson's 1/3 — the method the workout domain already uses, kept
 * so the integral stays honest if the curve ever stops being smooth.
 */
function bandWorkBetween(band: BandForceBand, bottom: number, top: number): number {
  const h = (top - bottom) / SIMPSON_PANELS;
  let sum = bandForceAt(band, bottom) + bandForceAt(band, top);
  for (let i = 1; i < SIMPSON_PANELS; i++) {
    sum += bandForceAt(band, bottom + i * h) * (i % 2 === 1 ? 4 : 2);
  }
  return (band.restLengthIn * (sum * h)) / 3;
}

/**
 * One set's work, in·lbf: every band's force integrated over the rep's stretch
 * window (× 2 when doubled, × L0 for the length), summed across the stack, then
 * × reps. Zero reps or zero travel is zero work — a missed set did nothing.
 */
export function setWork(
  stack: ReadonlyArray<ForceStackBand>,
  romIn: number,
  reps: number,
  topLambda?: number,
): number {
  if (!(romIn > 0) || !(reps > 0)) return 0;
  let work = 0;
  for (const item of stack) {
    const { bottom, top } = strokeLambdas(item.band, romIn, topLambda);
    work += bandWorkBetween(item.band, bottom, top) * (item.doubled ? 2 : 1);
  }
  return work * reps;
}

/** The stack's mean force over the stroke, lbf — one number to compare band sets by. */
export function meanForceLbf(
  stack: ReadonlyArray<ForceStackBand>,
  romIn: number,
  topLambda?: number,
): number {
  if (!(romIn > 0)) return 0;
  return setWork(stack, romIn, 1, topLambda) / romIn;
}

/**
 * The stack's modelled force range, lbf — F(λ_lo) to F(λ_hi) summed across the
 * stack. This is the band card's "est. 20–40 lbf", and it reproduces the
 * published ladder row for row; it is *not* what a rep with a short ROM sees
 * (use `setWork`/`meanForceLbf` for that, which integrate the actual stroke).
 */
export function stackRatedRangeLbf(
  stack: ReadonlyArray<{ band: BandForceBand; doubled: boolean }>,
): { minLbf: number; maxLbf: number } {
  let minLbf = 0;
  let maxLbf = 0;
  for (const item of stack) {
    const copies = item.doubled ? 2 : 1;
    minLbf += bandForceAt(item.band, item.band.lambdaLo) * copies;
    maxLbf += bandForceAt(item.band, item.band.lambdaHi) * copies;
  }
  return { minLbf, maxLbf };
}

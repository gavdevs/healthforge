// The estimate line (§5.3, §12): one presenter for the number, and no fourth
// state that shows a number without a basis.
//
// Two callers, one answer. The set screen previews the interval *before* the
// write, and the session screen prints the interval a stored set already carries.
// Both must agree, or the owner sees one number, saves, and reads another — so
// this module runs the same shared model the API snapshots the set with
// (`apps/api/src/features/workouts/force.ts`), in the same order of precedence:
//
//   no stack at all        → spec_missing     (a "band set" with no bands)
//   a band with no curve   → model_missing    (the row carries no calibrated spec)
//   no range of motion     → rom_missing      (nothing to integrate over)
//   otherwise              → complete, with the interval and the work
//
// The API stores that basis on the set (`force_basis`), so a surface never has to
// guess why a number is absent: `estimateText` turns each state into the words of
// Appendix C, and `spec_missing`/`model_missing` both read "band spec missing" to
// the owner — the second is the one that actually happens on a real stack, and
// "spec" is what the calibrating row is missing.
//
// Units: the model speaks lbf and in·lbf; the surface speaks lbf and J (§9.3 —
// there is no imperial unit for work, so it is labelled `est. … J`). The
// conversion is the API's own, so a preview and a stored snapshot are the same
// number to the joule.

import type { EquipmentView, WorkoutSetForceView } from '@healthforge/shared/schemas';
import {
  BAND_FORCE_MODEL,
  type BandForceBand,
  bandForceAt,
  type ForceStackBand,
  NEWTONS_PER_LBF,
  setWork,
  strokeLambdas,
} from '@healthforge/shared/utils';

import { copy, setEstimate } from './copy';

/** Millimetres per inch, and joule per in·lbf — the API's two constants, restated once. */
const MM_PER_IN = 25.4;
const JOULES_PER_IN_LBF = 0.0254 * NEWTONS_PER_LBF;

/** Why a band set has — or has not — an interval. The API's stored enum, verbatim. */
export type EstimateBasis = 'complete' | 'rom_missing' | 'spec_missing' | 'model_missing';

/** What the estimate line can be: a modelled interval, or the reason there is none. */
export type Estimate =
  | {
      basis: 'complete';
      /** newtons, as stored — the surface converts for display */
      loN: number;
      hiN: number;
      /** the whole set's modelled work, joules */
      workJ: number;
      /** the elongation the interval was taken at, for the honesty line */
      lambdaLo: number;
      lambdaHi: number;
      method: string;
    }
  | { basis: Exclude<EstimateBasis, 'complete'> };

/**
 * A band row as the model needs it, or null when the row cannot be modelled: it
 * is not a band, or it carries no published rating to calibrate C from. A
 * hand-typed band is exactly this case, and it must report the gap rather than
 * borrow a curve from its neighbours.
 */
export function modelledBand(row: EquipmentView): BandForceBand | null {
  if (row.kind !== 'band') return null;
  const { stiffnessLbf, lambdaHi, lambdaLo, lengthIn } = row;
  if (stiffnessLbf == null || lambdaHi == null || lambdaLo == null || lengthIn == null) {
    return null;
  }
  return { stiffnessLbf, lambdaHi, lambdaLo, restLengthIn: lengthIn };
}

/**
 * The interval a stack sweeps at `romMm` for `reps` reps — the set screen's
 * preview, and the same arithmetic `forceSnapshot` does server-side.
 */
export function estimateSet(params: {
  equipment: ReadonlyArray<EquipmentView>;
  /** the stack's equipment ids, in reading order */
  stack: ReadonlyArray<number>;
  /** the remembered sweep, mm — null when nothing is known, which is a state, not a zero */
  romMm: number | null;
  reps: number;
  doubled: boolean;
}): Estimate {
  if (params.stack.length === 0) return { basis: 'spec_missing' };

  const byId = new Map(params.equipment.map((row) => [row.id, row] as const));
  const modelled: ForceStackBand[] = [];
  for (const equipmentId of params.stack) {
    const row = byId.get(equipmentId);
    const band = row === undefined ? null : modelledBand(row);
    if (band === null) return { basis: 'model_missing' };
    modelled.push({ band, doubled: params.doubled });
  }

  const { romMm } = params;
  if (romMm == null || !(romMm > 0)) return { basis: 'rom_missing' };

  const romIn = romMm / MM_PER_IN;
  let loLbf = 0;
  let hiLbf = 0;
  let lambdaLo = Number.POSITIVE_INFINITY;
  let lambdaHi = Number.NEGATIVE_INFINITY;
  for (const item of modelled) {
    const { bottom, top } = strokeLambdas(item.band, romIn);
    loLbf += bandForceAt(item.band, bottom) * (item.doubled ? 2 : 1);
    hiLbf += bandForceAt(item.band, top) * (item.doubled ? 2 : 1);
    lambdaLo = Math.min(lambdaLo, bottom);
    lambdaHi = Math.max(lambdaHi, top);
  }

  const workJ = setWork(modelled, romIn, Math.max(0, params.reps)) * JOULES_PER_IN_LBF;
  return {
    basis: 'complete',
    loN: loLbf * NEWTONS_PER_LBF,
    hiN: hiLbf * NEWTONS_PER_LBF,
    workJ,
    lambdaLo,
    lambdaHi,
    method: BAND_FORCE_MODEL,
  };
}

/** A stored snapshot, read back as the same `Estimate` the preview produces. */
export function storedEstimate(
  force: WorkoutSetForceView | null,
  basis: EstimateBasis | null,
): Estimate {
  if (force === null || basis !== 'complete') {
    return { basis: basis === null || basis === 'complete' ? 'spec_missing' : basis };
  }
  return {
    basis: 'complete',
    loN: force.loN,
    hiN: force.hiN,
    workJ: force.workJ,
    lambdaLo: force.lambdaLo ?? Number.NaN,
    lambdaHi: force.lambdaHi ?? Number.NaN,
    method: force.method,
  };
}

/**
 * A whole number of lbf, or one decimal when both ends would round to the same
 * integer — `21–21 lbf` is not a range, and `21.4–21.6` is the honest version of
 * it. Never a bare number: the caller prints this through `setEstimate`, which
 * owns the units.
 */
function forceBounds(loN: number, hiN: number): { lo: number; hi: number } {
  const loLbf = loN / NEWTONS_PER_LBF;
  const hiLbf = hiN / NEWTONS_PER_LBF;
  const lo = Math.round(loLbf);
  const hi = Math.round(hiLbf);
  if (hi - lo >= 1) return { lo, hi };
  return { lo: Math.round(loLbf * 10) / 10, hi: Math.round(hiLbf * 10) / 10 };
}

/** The work in joules, whole — a joule of band work is not a precision claim. */
export function workJoules(workJ: number): number {
  return Math.round(workJ);
}

/**
 * The line the owner reads. All three states of §5.3 come out of here, and there
 * is no branch that prints a number without a basis:
 *
 *   `est. 21–35 lbf · 208 J`
 *   `no estimate — ROM missing`
 *   `no estimate — band spec missing`
 *
 * `spec_missing` (no stack at all) is the set screen's blocked-save state rather
 * than a row, so it answers null and the caller prints the block instead.
 */
export function estimateText(estimate: Estimate): string | null {
  switch (estimate.basis) {
    case 'complete': {
      const { lo, hi } = forceBounds(estimate.loN, estimate.hiN);
      return setEstimate(lo, hi, workJoules(estimate.workJ));
    }
    case 'rom_missing':
      return copy.setErrorRomMissing;
    case 'model_missing':
      // a band on the stack carries no calibrated curve: the spec is what is missing
      return copy.setErrorSpecMissing;
    case 'spec_missing':
      return null;
  }
}

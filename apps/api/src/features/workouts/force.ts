// The force snapshot a band set stores — one pure module, two callers.
//
// Both the live write path (`sessions.ts`, `workouts.sets.upsert`) and the
// additive backfill (`db/migrate-workout-logs.ts`, §8.5) must produce the SAME
// interval from the same stack, or a migrated set and a newly logged one would
// read differently for identical inputs. So the model call lives here once, and
// both import it: the rule is the model card's, not each caller's.
//
// The rule in one paragraph: each band's stroke top is its own calibrated
// ceiling (λ_hi) and its bottom sits `romIn / L0` of λ earlier, so a short ROM
// reads a higher bottom force than the published range's minimum. A doubled band
// counts twice. `lambdaLo`/`lambdaHi` store the bracket of that window across the
// stack. Basis precedence is most-fundamental-gap-first: a stack entry that carries
// no calibrated curve (`model_missing`), then a missing ROM (`rom_missing`) — and a
// missing basis is a null, never a zero.
//
// `workJ` is the whole set's modelled work (reps × the work of one rep), which is
// why `reps` is an argument: the stored column is defined as exactly that, and
// letting a caller multiply afterwards is how the two sides would drift.

import {
  BAND_FORCE_MODEL,
  type BandForceBand,
  bandForceAt,
  type ForceStackBand,
  NEWTONS_PER_LBF,
  setWork,
  strokeLambdas,
} from '@healthforge/shared/utils';

/** Canonical-unit conversions. mm is the stored length, N the stored force, J the stored work. */
export const MM_PER_IN = 25.4;
export const JOULES_PER_IN_LBF = 0.0254 * NEWTONS_PER_LBF;

/**
 * Why a set has — or has not — a force interval. `complete` means the model ran;
 * the others name the missing piece, so "no estimate" is never silent.
 */
export type ForceBasis = 'complete' | 'rom_missing' | 'spec_missing' | 'model_missing';

/** The equipment columns the force model needs, in the schema's own field names. */
export interface BandModelColumns {
  kind: string;
  stiffnessLbf: number | null;
  lambdaHi: number | null;
  lambdaLo: number | null;
  restLengthIn: number | null;
}

/** A stack entry resolved against the equipment table, ready for the model. */
export interface ForceStackEntry {
  equipmentId: number;
  /** a doubled band pulls as two copies of the same curve */
  doubled: boolean;
  /** the calibrated curve, or null when the row exists but carries no model */
  band: BandForceBand | null;
}

/** The force snapshot one band set stores. */
export interface ForceSnapshot {
  forceLoN: number | null;
  forceHiN: number | null;
  /** the whole set's modelled work (reps included), joules */
  workJ: number | null;
  lambdaLo: number | null;
  lambdaHi: number | null;
  forceMethod: string | null;
  forceBasis: ForceBasis;
  computedAt: number | null;
}

/** A band the model can run on: calibrated C, the ceiling ratio and a rest length. */
export function modelledBand(row: BandModelColumns): BandForceBand | null {
  if (row.kind !== 'band') return null;
  const { stiffnessLbf, lambdaHi, lambdaLo, restLengthIn } = row;
  if (stiffnessLbf == null || lambdaHi == null || lambdaLo == null || restLengthIn == null) {
    return null;
  }
  return { stiffnessLbf, lambdaHi, lambdaLo, restLengthIn };
}

/**
 * The interval a stack sweeps at `romMm`, recomputed from the current model.
 *
 * `reps` is the recorded rep count and only scales the work; a set with no reps
 * cannot be logged, so callers pass the stored value (0 is legal and yields 0 J
 * on a complete basis — an honest zero, not a null).
 */
export function forceSnapshot(
  entries: ReadonlyArray<ForceStackEntry>,
  romMm: number | null | undefined,
  reps: number | null | undefined,
  now: number = Date.now(),
): ForceSnapshot {
  const empty: ForceSnapshot = {
    forceLoN: null,
    forceHiN: null,
    workJ: null,
    lambdaLo: null,
    lambdaHi: null,
    forceMethod: null,
    forceBasis: 'complete',
    computedAt: null,
  };

  const modelled: ForceStackEntry[] = [];
  let missingModel = false;
  for (const entry of entries) {
    if (entry.band === null) missingModel = true;
    else modelled.push(entry);
  }
  if (entries.length === 0) return { ...empty, forceBasis: 'spec_missing' };
  if (missingModel) return { ...empty, forceBasis: 'model_missing' };
  if (romMm == null || !(romMm > 0)) return { ...empty, forceBasis: 'rom_missing' };

  const romIn = romMm / MM_PER_IN;
  let forceLoLbf = 0;
  let forceHiLbf = 0;
  let lambdaLo = Number.POSITIVE_INFINITY;
  let lambdaHi = Number.NEGATIVE_INFINITY;
  const workStack: ForceStackBand[] = [];
  for (const entry of modelled) {
    // `modelled` holds only entries with a curve; the null case returned above
    const band = entry.band as BandForceBand;
    const { bottom, top } = strokeLambdas(band, romIn);
    const copies = entry.doubled ? 2 : 1;
    forceLoLbf += bandForceAt(band, bottom) * copies;
    forceHiLbf += bandForceAt(band, top) * copies;
    lambdaLo = Math.min(lambdaLo, bottom);
    lambdaHi = Math.max(lambdaHi, top);
    workStack.push({ band, doubled: entry.doubled });
  }

  const perRepJ = setWork(workStack, romIn, 1) * JOULES_PER_IN_LBF;
  return {
    forceLoN: forceLoLbf * NEWTONS_PER_LBF,
    forceHiN: forceHiLbf * NEWTONS_PER_LBF,
    workJ: perRepJ * (reps ?? 0),
    lambdaLo,
    lambdaHi,
    forceMethod: BAND_FORCE_MODEL,
    forceBasis: 'complete',
    computedAt: now,
  };
}

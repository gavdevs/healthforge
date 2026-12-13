// The effort index (plan §6D.1): one pure 0–100 calibration number from the
// session's strength work and heart-rate load, plus the comparison rows that
// put the owner's felt effort beside the measured estimate. Device strain is
// carried verbatim on its own 0–21 scale — it is never rescaled into ours.

export interface EffortConstants {
  /** reps × hardness that counts as a full strength session */
  effectiveRepsTarget: number;
  /** Edwards TRIMP units that count as a full aerobic session */
  hrLoadTarget: number;
  strengthWeight: number;
  aerobicWeight: number;
  /** documented assumption when a set has no RIR */
  missingRirHardness: number;
  zoneWeights: readonly number[];
}

export const EFFORT = {
  effectiveRepsTarget: 40,
  hrLoadTarget: 60,
  strengthWeight: 0.6,
  aerobicWeight: 0.4,
  missingRirHardness: 0.7,
  zoneWeights: [1, 2, 3, 4, 5] as const,
} as const satisfies EffortConstants;

export interface EffortSet {
  reps: number;
  rir?: number | null;
}

export interface EffortHr {
  durationMin: number | null;
  avgHr: number | null;
  restingHr: number | null;
  maxHr: number | null;
  zoneMinutes?: readonly number[] | null;
}

export interface EffortView {
  /** effective reps: Σ reps × hardness */
  strengthLoad: number;
  /** TRIMP, or null when the HR basis is missing */
  hrLoad: number | null;
  /** 0–100, one decimal */
  index: number;
  basis: 'full' | 'strength_only';
}

/** A session's own inputs for one comparison row. */
export interface ComparisonInput {
  sessionId: number;
  date: string;
  sets: readonly EffortSet[];
  hr?: EffortHr | null;
  sessionRpe?: number | null;
  deviceStrain?: number | null;
}

export interface ComparisonRow {
  sessionId: number;
  date: string;
  /** 0–100 felt effort: session RPE × 10, or the per-set hardness mean */
  felt: number | null;
  /** strength load normalized 0–100 */
  measuredStrength: number;
  /** HR load normalized 0–100, or null without an HR basis */
  measuredHr: number | null;
  /** device-reported Whoop/Edge 0–21 — copied, never normalized */
  deviceStrain: number | null;
  /** felt − index (signed), or null when felt is unknown */
  delta: number | null;
  /** the same 0–100 index effortIndex returns, carried for auditability */
  index: number;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** 1 − RIR/10, with the documented default when the set has no RIR. */
export function hardness(set: EffortSet, constants: EffortConstants = EFFORT): number {
  return set.rir == null ? constants.missingRirHardness : 1 - set.rir / 10;
}

/** Effective reps: Σ reps × hardness. */
export function strengthLoad(
  sets: readonly EffortSet[],
  constants: EffortConstants = EFFORT,
): number {
  let total = 0;
  for (const set of sets) total += set.reps * hardness(set, constants);
  return total;
}

/**
 * Edwards TRIMP from zone minutes when present, else duration × average HR
 * reserve. The average-HR branch needs a usable reserve: `maxHr <= restingHr`
 * is a missing basis (null), not a divide-by-zero and not a 0.
 */
export function hrLoad(
  hr: EffortHr | null | undefined,
  constants: EffortConstants = EFFORT,
): number | null {
  if (hr == null) return null;
  const zones = hr.zoneMinutes;
  if (zones != null && zones.length > 0) {
    let total = 0;
    for (let i = 0; i < zones.length && i < constants.zoneWeights.length; i++) {
      total += (zones[i] ?? 0) * (constants.zoneWeights[i] ?? 0);
    }
    return total;
  }
  const { durationMin, avgHr, restingHr, maxHr } = hr;
  if (durationMin == null || avgHr == null || restingHr == null || maxHr == null) return null;
  if (maxHr <= restingHr) return null;
  return (durationMin * (avgHr - restingHr)) / (maxHr - restingHr);
}

/** The 0–100 index and its basis — the number the comparison row carries. */
export function effortIndex(
  sets: readonly EffortSet[],
  hr?: EffortHr | null,
  constants: EffortConstants = EFFORT,
): EffortView {
  const strength = strengthLoad(sets, constants);
  const aerobicLoad = hrLoad(hr, constants);
  const strengthPart = Math.min(1, strength / constants.effectiveRepsTarget);
  if (aerobicLoad === null) {
    return {
      strengthLoad: strength,
      hrLoad: null,
      index: round1(100 * strengthPart),
      basis: 'strength_only',
    };
  }
  const aerobicPart = Math.min(1, aerobicLoad / constants.hrLoadTarget);
  return {
    strengthLoad: strength,
    hrLoad: aerobicLoad,
    index: round1(
      100 * (constants.strengthWeight * strengthPart + constants.aerobicWeight * aerobicPart),
    ),
    basis: 'full',
  };
}

/**
 * One row per session: felt (0–100) beside the measured strength/HR estimate.
 * `felt` is null only when there is neither a session RPE nor any set to
 * derive hardness from; `delta` is null exactly when `felt` is.
 */
export function comparisonRows(
  rows: readonly ComparisonInput[],
  constants: EffortConstants = EFFORT,
): ComparisonRow[] {
  return rows.map((row) => {
    const effort = effortIndex(row.sets, row.hr, constants);
    const strength = effort.strengthLoad;
    const measuredStrength = round1(100 * Math.min(1, strength / constants.effectiveRepsTarget));
    const measuredHr =
      effort.hrLoad === null
        ? null
        : round1(100 * Math.min(1, effort.hrLoad / constants.hrLoadTarget));
    let felt: number | null;
    if (row.sessionRpe != null) {
      felt = round1(row.sessionRpe * 10);
    } else if (row.sets.length > 0) {
      let total = 0;
      for (const set of row.sets) total += hardness(set, constants);
      felt = round1(100 * (total / row.sets.length));
    } else {
      felt = null;
    }
    return {
      sessionId: row.sessionId,
      date: row.date,
      felt,
      measuredStrength,
      measuredHr,
      deviceStrain: row.deviceStrain ?? null,
      delta: felt === null ? null : round1(felt - effort.index),
      index: effort.index,
    };
  });
}

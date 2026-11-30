// The micronutrient coverage reference (spec §2.6): a small, shipped table of
// FDA Daily Values for adults (21 CFR §101.9, the labels' own reference), so
// the day/week coverage view can state "260 mg = 20% of the calcium DV"
// without hosting a lab database. Reference values, not medical claims —
// informational only, never plan-driving (§2.6's closing stance).
//
// Units deliberately match the canonical micro keys (nutrientKeys.ts) and the
// core per-100g columns, so a coverage row never converts anything.

import type { MacroTotals, MicroVector } from './nutrition';

export interface DailyValueRef {
  /** canonical micro key, or a core alias when core is set */
  key: string;
  name: string;
  unit: string;
  /** the Daily Value per day (for adults) */
  dv: number;
  /** goal nutrients are aimed at; limits are ceilings, not targets */
  kind: 'goal' | 'limit';
  /** when set, the amount comes from the day's macro totals, not micros */
  core?: 'protein' | 'fiber' | 'sodium';
}

// The shipped reference table. Key → (unit, FDA DV, kind):
//   minerals:      calcium 1300 mg · phosphorus 1250 mg · magnesium 420 mg ·
//                  iron 18 mg · zinc 11 mg · copper 0.9 mg · manganese 2.3 mg ·
//                  selenium 85 µg · potassium 4700 mg
//   vitamins:      D 20 µg · E 15 mg · K 120 µg · C 90 mg · thiamin 1.2 mg ·
//                  riboflavin 1.3 mg · niacin 16 mg · B6 1.7 mg ·
//                  folate 400 µg DFE · B12 2.4 µg · pantothenic acid 5 mg
//   limits:        sodium 2300 mg · saturated fat 20 g · cholesterol 300 mg
//   core macros:   protein 50 g · fiber 28 g
export const DAILY_VALUES: readonly DailyValueRef[] = [
  { key: 'protein', name: 'Protein', unit: 'g', dv: 50, kind: 'goal', core: 'protein' },
  { key: 'fiber', name: 'Fiber', unit: 'g', dv: 28, kind: 'goal', core: 'fiber' },
  { key: 'calcium', name: 'Calcium', unit: 'mg', dv: 1300, kind: 'goal' },
  { key: 'potassium', name: 'Potassium', unit: 'mg', dv: 4700, kind: 'goal' },
  { key: 'iron', name: 'Iron', unit: 'mg', dv: 18, kind: 'goal' },
  { key: 'magnesium', name: 'Magnesium', unit: 'mg', dv: 420, kind: 'goal' },
  { key: 'phosphorus', name: 'Phosphorus', unit: 'mg', dv: 1250, kind: 'goal' },
  { key: 'zinc', name: 'Zinc', unit: 'mg', dv: 11, kind: 'goal' },
  { key: 'copper', name: 'Copper', unit: 'mg', dv: 0.9, kind: 'goal' },
  { key: 'manganese', name: 'Manganese', unit: 'mg', dv: 2.3, kind: 'goal' },
  { key: 'selenium', name: 'Selenium', unit: 'µg', dv: 85, kind: 'goal' },
  { key: 'vitamin-c', name: 'Vitamin C', unit: 'mg', dv: 90, kind: 'goal' },
  { key: 'thiamin', name: 'Thiamin (B1)', unit: 'mg', dv: 1.2, kind: 'goal' },
  { key: 'riboflavin', name: 'Riboflavin (B2)', unit: 'mg', dv: 1.3, kind: 'goal' },
  { key: 'niacin', name: 'Niacin (B3)', unit: 'mg', dv: 16, kind: 'goal' },
  { key: 'vitamin-b6', name: 'Vitamin B6', unit: 'mg', dv: 1.7, kind: 'goal' },
  { key: 'folate', name: 'Folate (DFE)', unit: 'µg', dv: 400, kind: 'goal' },
  { key: 'vitamin-b12', name: 'Vitamin B12', unit: 'µg', dv: 2.4, kind: 'goal' },
  { key: 'vitamin-d', name: 'Vitamin D', unit: 'µg', dv: 20, kind: 'goal' },
  { key: 'vitamin-e', name: 'Vitamin E', unit: 'mg', dv: 15, kind: 'goal' },
  { key: 'vitamin-k', name: 'Vitamin K', unit: 'µg', dv: 120, kind: 'goal' },
  { key: 'pantothenic-acid', name: 'Pantothenic acid', unit: 'mg', dv: 5, kind: 'goal' },
  // limits: ceilings to stay under, not numbers to reach
  { key: 'sodium', name: 'Sodium', unit: 'mg', dv: 2300, kind: 'limit', core: 'sodium' },
  { key: 'saturated-fat', name: 'Saturated fat', unit: 'g', dv: 20, kind: 'limit' },
  { key: 'cholesterol', name: 'Cholesterol', unit: 'mg', dv: 300, kind: 'limit' },
] as const;

export const DAILY_VALUES_BY_KEY: ReadonlyMap<string, DailyValueRef> = new Map(
  DAILY_VALUES.map((r) => [r.key, r]),
);

export interface CoverageRow {
  key: string;
  name: string;
  unit: string;
  dv: number;
  kind: 'goal' | 'limit';
  /** the tracked amount (day total, or avg/day over a week window) */
  amount: number;
  /** 0–n × 100, unrounded — the UI decides display */
  pct: number;
  /**
   * true when at least one contributing entry actually carried the nutrient
   * — the §2.6 honesty rule: label-tier foods show only what the label
   * carried, so an uncarried nutrient reports "not tracked", never a fake 0%
   */
  carried: boolean;
}

export interface CoverageInput {
  /** macro totals over the window (protein/fiber/sodium core coverage) */
  totals: MacroTotals;
  /** summed micro vector over the window (canonical keys) */
  micros: MicroVector;
  /** canonical micro keys any contributing entry carried (value irrelevant) */
  carriedMicroKeys: ReadonlySet<string>;
  /** whether any contributing entry carried each core field (non-null) */
  carriedCore: { protein: boolean; fiber: boolean; sodium: boolean };
}

/**
 * Pure coverage math: one row per reference nutrient, carried-flagged. The
 * day and week services assemble CoverageInput; this function never touches
 * a DB, so the hand-check test pins it directly.
 */
export function computeCoverage(input: CoverageInput): CoverageRow[] {
  return DAILY_VALUES.map((ref) => {
    const amount =
      ref.core === 'protein'
        ? input.totals.proteinG
        : ref.core === 'fiber'
          ? input.totals.fiberG
          : ref.core === 'sodium'
            ? input.totals.sodiumMg
            : (input.micros[ref.key]?.value ?? 0);
    const carried =
      ref.core === 'protein'
        ? input.carriedCore.protein
        : ref.core === 'fiber'
          ? input.carriedCore.fiber
          : ref.core === 'sodium'
            ? input.carriedCore.sodium
            : input.carriedMicroKeys.has(ref.key);
    return {
      key: ref.key,
      name: ref.name,
      unit: ref.unit,
      dv: ref.dv,
      kind: ref.kind,
      amount,
      pct: ref.dv > 0 ? (amount / ref.dv) * 100 : 0,
      carried,
    };
  });
}

/** How many reference nutrients the logged foods actually carried. */
export function carriedCount(rows: readonly CoverageRow[]): number {
  return rows.filter((r) => r.carried).length;
}

export const COVERAGE_HONESTY_NOTE =
  'Coverage counts only what your foods carried — label-tier entries contribute just their label fields, so an untracked nutrient shows "not tracked", not a false 0%.';

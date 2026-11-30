// Per-100g nutrient math shared by the API's diary service and the web's
// live grams preview. Missing/null fields are treated as 0 — label-tier foods
// legitimately lack fiber/micros (spec §2.6's honest two-tier model).

export interface Per100gValues {
  kcal?: number | null;
  proteinG?: number | null;
  carbsG?: number | null;
  fatG?: number | null;
  fiberG?: number | null;
  sugarG?: number | null;
  sodiumMg?: number | null;
}

export interface MacroTotals {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  sugarG: number;
  sodiumMg: number;
}

export interface MicroEntry {
  name: string;
  unit: string;
  value: number;
}

/** Canonical key → nutrient (e.g. "calcium" → {name, unit, value}); per-100g values. */
export type MicroVector = Record<string, MicroEntry>;

const n = (v: number | null | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Scale per-100g values to a gram quantity. */
export function scalePer100g(per100g: Per100gValues, grams: number): MacroTotals {
  const f = grams / 100;
  return {
    kcal: n(per100g.kcal) * f,
    proteinG: n(per100g.proteinG) * f,
    carbsG: n(per100g.carbsG) * f,
    fatG: n(per100g.fatG) * f,
    fiberG: n(per100g.fiberG) * f,
    sugarG: n(per100g.sugarG) * f,
    sodiumMg: n(per100g.sodiumMg) * f,
  };
}

export function sumTotals(items: readonly MacroTotals[]): MacroTotals {
  const out: MacroTotals = {
    kcal: 0,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
    fiberG: 0,
    sugarG: 0,
    sodiumMg: 0,
  };
  for (const it of items) {
    out.kcal += it.kcal;
    out.proteinG += it.proteinG;
    out.carbsG += it.carbsG;
    out.fatG += it.fatG;
    out.fiberG += it.fiberG;
    out.sugarG += it.sugarG;
    out.sodiumMg += it.sodiumMg;
  }
  return out;
}

/** Scale a whole micro vector to a gram quantity. */
export function scaleMicros(micros: MicroVector, grams: number): MicroVector {
  const f = grams / 100;
  const out: MicroVector = {};
  for (const [key, m] of Object.entries(micros)) {
    out[key] = { name: m.name, unit: m.unit, value: m.value * f };
  }
  return out;
}

/**
 * Sum already-scaled micro vectors (day totals for the micronutrient panel).
 * Keys are canonical by construction, so matching keys carry the same unit.
 */
export function sumMicroVectors(vectors: readonly MicroVector[]): MicroVector {
  const out: MicroVector = {};
  for (const vec of vectors) {
    for (const [key, m] of Object.entries(vec)) {
      const acc = out[key];
      if (acc) {
        acc.value += m.value;
      } else {
        out[key] = { name: m.name, unit: m.unit, value: m.value };
      }
    }
  }
  return out;
}

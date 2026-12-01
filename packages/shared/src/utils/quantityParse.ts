// The mapping screen's grams guess (FR-11): parse a mealforge ingredient
// quantity into grams **where a mass unit parses** — "2 lbs" → 907.18 g.
//
// Client-side convenience only, by design (spec §8): the parser never
// invents densities (no cups, no cans, no "an egg is 50 g" tables — those are
// food-dependent guesses the owner makes himself), never persists anything,
// and never blocks a save. Unparseable lines leave the grams field empty.
//
// This is deliberately NOT a matching engine: there is no alias table, no
// food-name heuristics, no confidence score — just unit arithmetic.

import { G_PER_KG, G_PER_LB, G_PER_OZ } from './units';

/** Honest conversions: units whose grams-per-unit are physical constants. */
const MASS_UNITS_GRAMS: Record<string, number> = {
  lb: G_PER_LB,
  oz: G_PER_OZ,
  g: 1,
  kg: G_PER_KG,
  // a garlic clove is the one count-unit with a near-universal weight
  clove: 3,
};

const UNIT_ALIASES: Record<string, string> = {
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  oz: 'oz',
  ounce: 'oz',
  ounces: 'oz',
  g: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilo: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  clove: 'clove',
  cloves: 'clove',
};

function normalizeUnit(unit: string): string {
  return unit.trim().toLowerCase().replace(/\.$/, ''); // "lb." → "lb" — plurals fold via the aliases table
}

/**
 * Grams for a mealforge quantity, or null when the quantity is not a mass
 * (or is missing/implausible). Callers treat null as "no guess — ask".
 */
export function parseQuantityToGrams(
  quantity: number | null | undefined,
  unit: string | null | undefined,
): number | null {
  if (quantity === null || quantity === undefined) return null;
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  if (unit === null || unit === undefined) return null; // bare counts ("2 eggs") are food-dependent

  const key = UNIT_ALIASES[normalizeUnit(unit)];
  if (key === undefined) return null; // cups/cans/tbsp/etc: no invented densities
  const gramsPer = MASS_UNITS_GRAMS[key];
  if (gramsPer === undefined) return null;

  const grams = quantity * gramsPer;
  if (!Number.isFinite(grams) || grams <= 0) return null;
  return Math.round(grams * 100) / 100; // 907.18, not 907.18474…
}

// Display units (P12): storage stays metric — grams and ml and cm and kg are
// the truth — and only the *rendering* changes. The owner's rule is
// "I don't use metric except for when weighing things. I do like to use
// grams": grams in, US customary out.
//
// One module for every conversion and every label, so no screen invents its
// own rounding. Constants are the exact physical definitions (the international
// avoirdupois pound is 0.45359237 kg exactly; a US fluid ounce is 29.5735295625 ml
// exactly).

import type { UnitsDisplay } from '../schemas/settings';

// ---- exact physical constants ----

export const G_PER_LB = 453.59237;
export const G_PER_OZ = 28.349523125;
export const G_PER_KG = 1000;
export const ML_PER_FL_OZ = 29.5735295625;
export const ML_PER_CUP = 236.5882365;
export const ML_PER_TBSP = 14.78676478125;
export const ML_PER_TSP = 4.92892159375;
export const CM_PER_IN = 2.54;

// ---- raw conversions (pure arithmetic, no rounding) ----

export function gramsToLb(grams: number): number {
  return grams / G_PER_LB;
}
export function lbToGrams(lb: number): number {
  return lb * G_PER_LB;
}
export function gramsToOz(grams: number): number {
  return grams / G_PER_OZ;
}
export function ozToGrams(oz: number): number {
  return oz * G_PER_OZ;
}
export function kgToLb(kg: number): number {
  return (kg * G_PER_KG) / G_PER_LB;
}
export function lbToKg(lb: number): number {
  return (lb * G_PER_LB) / G_PER_KG;
}
export function mlToFlOz(ml: number): number {
  return ml / ML_PER_FL_OZ;
}
export function flOzToMl(flOz: number): number {
  return flOz * ML_PER_FL_OZ;
}
export function mlToCups(ml: number): number {
  return ml / ML_PER_CUP;
}
export function cupsToMl(cups: number): number {
  return cups * ML_PER_CUP;
}
export function mlToTbsp(ml: number): number {
  return ml / ML_PER_TBSP;
}
export function tbspToMl(tbsp: number): number {
  return tbsp * ML_PER_TBSP;
}
export function mlToTsp(ml: number): number {
  return ml / ML_PER_TSP;
}
export function tspToMl(tsp: number): number {
  return tsp * ML_PER_TSP;
}
export function cmToIn(cm: number): number {
  return cm / CM_PER_IN;
}
export function inToCm(inches: number): number {
  return inches * CM_PER_IN;
}

// ---- display formatting ----

/** Round to `dp` decimals without binary-noise trailing digits. */
export function roundTo(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round((n + Number.EPSILON) * f) / f;
}

/** "1,588" / "85.5" — a number for a label, trailing ".0" trimmed. */
export function formatNumber(n: number, dp = 1): string {
  if (!Number.isFinite(n)) return '—';
  const rounded = roundTo(n, dp);
  return rounded.toLocaleString('en-US', {
    maximumFractionDigits: dp,
    minimumFractionDigits: 0,
  });
}

/** Grams as the owner's scale reads them: whole grams above 10, one below. */
export function formatGrams(grams: number): string {
  if (!Number.isFinite(grams)) return '—';
  return formatNumber(grams, grams >= 10 ? 0 : 1);
}

function fmtOne(n: number): string {
  return formatNumber(n, 1);
}

/** "1 cup" vs "2 cups" — the number decides the word. */
function unitLabel(n: number, singular: string, plural: string): string {
  return roundTo(n, 2) === 1 ? singular : plural;
}

/**
 * A mass, in the preference's units, with the exact grams alongside — the
 * scale reading is never lost to rounding. US: "3.5 lb (1,588 g)",
 * "5.3 oz (151 g)". Metric: "1.59 kg (1,588 g)" / "151 g".
 */
export function formatWeightGrams(grams: number, pref: UnitsDisplay): string {
  if (!Number.isFinite(grams)) return '—';
  const exact = `${formatGrams(grams)} g`;
  if (pref === 'metric') {
    return grams >= G_PER_KG ? `${formatNumber(grams / G_PER_KG, 2)} kg (${exact})` : exact;
  }
  // below half an ounce the ounce readout is noise ("0 oz") — grams alone
  if (grams < G_PER_OZ / 2) return exact;
  if (grams >= G_PER_LB) return `${fmtOne(gramsToLb(grams))} lb (${exact})`;
  return `${fmtOne(gramsToOz(grams))} oz (${exact})`;
}

/** A body weight stored in kg: "176.4 lb (80 kg)" / "80 kg". */
export function formatWeightKg(kg: number, pref: UnitsDisplay): string {
  if (!Number.isFinite(kg)) return '—';
  if (pref === 'metric') return `${fmtOne(kg)} kg`;
  return `${fmtOne(kgToLb(kg))} lb (${fmtOne(kg)} kg)`;
}

/** A weekly rate, signed: "+0.4 lb/week" / "-0.2 kg/week". */
export function formatRateKgPerWeek(kgPerWeek: number, pref: UnitsDisplay): string {
  if (!Number.isFinite(kgPerWeek)) return '—';
  const value = pref === 'metric' ? roundTo(kgPerWeek, 2) : roundTo(kgToLb(kgPerWeek), 2);
  const unit = pref === 'metric' ? 'kg' : 'lb';
  return `${value > 0 ? '+' : ''}${value} ${unit}/week`;
}

/** Water, canonical ml: "84.5 fl oz (2,500 ml)" / "2,500 ml". */
export function formatWaterMl(ml: number, pref: UnitsDisplay): string {
  if (!Number.isFinite(ml)) return '—';
  const exact = `${formatNumber(ml, 0)} ml`;
  return pref === 'metric' ? exact : `${fmtOne(mlToFlOz(ml))} fl oz (${exact})`;
}

/**
 * A volume in the US kitchen's own units — cup, then tbsp, then tsp — with the
 * canonical ml alongside. Metric is ml.
 */
export function formatVolumeMl(ml: number, pref: UnitsDisplay): string {
  if (!Number.isFinite(ml)) return '—';
  const exact = `${formatNumber(ml, 0)} ml`;
  if (pref === 'metric') return exact;
  if (ml >= ML_PER_CUP / 4) {
    const cups = mlToCups(ml);
    return `${formatNumber(cups, 2)} ${unitLabel(cups, 'cup', 'cups')} (${exact})`;
  }
  if (ml >= ML_PER_TBSP) {
    const tbsp = mlToTbsp(ml);
    return `${fmtOne(tbsp)} ${unitLabel(tbsp, 'tbsp', 'tbsp')} (${exact})`;
  }
  const tsp = mlToTsp(ml);
  return `${fmtOne(tsp)} ${unitLabel(tsp, 'tsp', 'tsp')} (${exact})`;
}

/** A tape measurement stored in cm: "38 in (96.5 cm)" / "96.5 cm". */
export function formatLengthCm(cm: number, pref: UnitsDisplay): string {
  if (!Number.isFinite(cm)) return '—';
  const exact = `${formatNumber(cm, 1)} cm`;
  return pref === 'metric' ? exact : `${fmtOne(cmToIn(cm))} in (${exact})`;
}

/** True when a portion name already carries a US/kitchen unit of its own. */
const NAMED_US_UNIT_RE =
  /\b(oz|ounce|ounces|lb|lbs|pound|pounds|cup|cups|tbsp|tablespoon|tablespoons|tsp|teaspoon|teaspoons|fl\.?\s*oz|fluid ounce|fluid ounces)\b/i;

/**
 * A named portion's label. The grams are the truth; the name is display —
 * a source's own "3 oz" keeps its wording and shows the exact grams, while a
 * bare "1 chop" gains the US weight: "1 chop (5.3 oz · 151 g)".
 */
export function formatPortionLabel(
  portion: { name: string; grams: number },
  pref: UnitsDisplay,
): string {
  const name = portion.name.trim();
  const exact = `${formatGrams(portion.grams)} g`;
  if (pref === 'metric' || NAMED_US_UNIT_RE.test(name)) return `${name} (${exact})`;
  const converted =
    portion.grams >= G_PER_LB
      ? `${fmtOne(gramsToLb(portion.grams))} lb`
      : `${fmtOne(gramsToOz(portion.grams))} oz`;
  return `${name} (${converted} · ${exact})`;
}

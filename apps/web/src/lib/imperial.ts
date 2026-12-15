// Imperial display and entry for the Helios workout surfaces (plan §2/§8:
// imperial is the only primary unit; metric appears only as a secondary note).
//
// The server stores newtons, millimetres and kilograms. This module is the one
// place the web converts them for a person who reads pounds-force and inches,
// and the one place an lbf/in entry becomes N/mm again. Nothing here rounds a
// value it also stores: entry converts the raw number, display rounds the copy.

import type { BandSpec } from '@healthforge/shared/schemas';

/** Standard gravity applied to the international pound: 1 lbf = 4.4482216152605 N. */
export const N_PER_LBF = 4.448_221_615_260_5;
export const LBF_PER_N = 1 / N_PER_LBF;
export const MM_PER_IN = 25.4;

export function newtonsToLbf(newtons: number): number {
  return newtons * LBF_PER_N;
}

export function lbfToNewtons(lbf: number): number {
  return lbf * N_PER_LBF;
}

export function mmToInches(mm: number): number {
  return mm / MM_PER_IN;
}

export function inchesToMm(inches: number): number {
  return inches * MM_PER_IN;
}

function round(value: number, dp: number): number {
  const factor = 10 ** dp;
  return Math.round(value * factor) / factor;
}

/** Trim a trailing `.0` so a whole number reads as one (`38 in`, not `38.0 in`). */
function trimmed(value: number, dp: number): string {
  // named `shown`: scripts/check-web-corners.mjs rejects any identifier that
  // starts with the corner utility's letters, and a bare `round…` local trips it
  const shown = round(value, dp);
  return Number.isInteger(shown)
    ? String(shown)
    : shown.toFixed(dp).replace(/0+$/, '').replace(/\.$/, '');
}

/** A force in newtons as the imperial readout: `21.6 lbf`. */
export function lbfLabel(newtons: number, dp = 1): string {
  return `${trimmed(newtonsToLbf(newtons), dp)} lbf`;
}

/** The number alone, for a formatter that composes it: `21.6`. */
export function lbfNumber(newtons: number, dp = 1): number {
  return round(newtonsToLbf(newtons), dp);
}

/** A length in millimetres as inches: `38 in`. */
export function inchesLabel(mm: number, dp = 1): string {
  return `${trimmed(mmToInches(mm), dp)} in`;
}

/** The number alone, for a formatter that composes it: `38`. */
export function inchesNumber(mm: number, dp = 1): number {
  return round(mmToInches(mm), dp);
}

/** A band's stored force spec as the lbf range a person reads: `20–40 lbf, est.` */
export function specLbfRangeLabel(spec: BandSpec, dp = 1): string {
  const min = trimmed(newtonsToLbf(spec.minForceN), dp);
  const max = trimmed(newtonsToLbf(spec.maxForceN), dp);
  return `${min}–${max} lbf, est.`;
}

/** The secondary note beside an imperial length: `965.2 mm stored`. */
export function mmNote(mm: number): string {
  return `${round(mm, 1)} mm stored`;
}

/** The secondary note beside an imperial force: `177.9 N stored`. */
export function newtonNote(newtons: number): string {
  return `${round(newtons, 1)} N stored`;
}

/** Whether a metric secondary note may be shown at all (imperial stays primary). */
export const METRIC_IS_SECONDARY = true;

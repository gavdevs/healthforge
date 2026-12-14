// The sweep a set is estimated at — remembered, not typed (§12).
//
// The owner's correction of 2026-12-14 removed the per-set range-of-motion
// control: "the room and the cadence: we don't need, so let's get rid of the room
// and the cadence". ROM did not stop existing — the band force model integrates
// over the stroke, so a set without one has no estimate at all — it stopped being
// an input. So the set uses a value the owner already gave, in this order:
//
//   1. `last`    — the ROM on the last set logged for this exercise (the server's
//                  own record, read from the session tree);
//   2. `device`  — the value this browser remembered for the exercise, which is
//                  the same key the retired logger used, so the owner's existing
//                  memory keeps working across the rebuild;
//   3. `default` — `DEFAULT_ROM_MM`, the body-height-derived 300 mm.
//
// Whichever one answers, the estimate line says which (`strokeRemembered` /
// `strokeDefault`, §12: "so a number is never silently invented"). That is the
// whole reason this module returns a `source` as well as a number: a caller that
// only takes the millimetres would print a confident figure with no basis, which
// is the failure the honesty rule exists to prevent.
//
// Millimetres are the stored unit everywhere (canonical storage, §2); inches are
// the readout.

import { inchesToMm, mmToInches } from '../../lib/imperial';
import { strokeDefault, strokeRemembered } from './copy';

/** The body-height-derived default the owner corrects once per exercise. */
export const DEFAULT_ROM_MM = 300;

/** Where a set's sweep came from. `last` and `device` are the owner's own values. */
export type RomSource = 'last' | 'device' | 'default';

export interface RememberedRom {
  mm: number;
  source: RomSource;
}

/** A usable sweep: a finite, positive length. Anything else is "nothing remembered". */
function usableRom(mm: number | null | undefined): number | null {
  if (mm == null) return null;
  if (!Number.isFinite(mm) || mm <= 0) return null;
  return mm;
}

/**
 * The sweep for this set, and where it came from. Never null: the chain ends at a
 * named default rather than at a blank, because "no estimate — ROM missing" from
 * a bare default would hide the fact that a default exists.
 */
export function chooseRom(
  lastRomMm: number | null | undefined,
  deviceRomMm: number | null | undefined,
): RememberedRom {
  const last = usableRom(lastRomMm);
  if (last !== null) return { mm: last, source: 'last' };
  const device = usableRom(deviceRomMm);
  if (device !== null) return { mm: device, source: 'device' };
  return { mm: DEFAULT_ROM_MM, source: 'default' };
}

/**
 * The storage key the retired logger wrote (`healthforge:rom:<name>`), kept
 * verbatim: the owner corrected this value once per exercise, and the rebuild
 * must not throw that correction away.
 */
export function deviceRomKey(name: string): string {
  return `healthforge:rom:${name.trim().toLowerCase()}`;
}

/** The browser's remembered sweep for an exercise, or null when there is none. */
export function readDeviceRom(name: string): number | null {
  try {
    const raw = localStorage.getItem(deviceRomKey(name));
    if (raw === null) return null;
    const parsed = Number(raw);
    return usableRom(parsed);
  } catch {
    // a browser with storage disabled is not an error: it just remembers nothing
    return null;
  }
}

/**
 * Remember this set's sweep for the next time. Called only after the server
 * confirms the write, so the device never remembers a value the log does not have.
 */
export function writeDeviceRom(name: string, mm: number): void {
  const usable = usableRom(mm);
  if (usable === null) return;
  try {
    localStorage.setItem(deviceRomKey(name), String(usable));
  } catch {
    // as above — remembering is a convenience, not part of the record
  }
}

/** `11.8 in` — the sweep as the owner reads it (imperial primary, §9.3). */
export function romInches(mm: number): number {
  return Math.round(mmToInches(mm) * 10) / 10;
}

/** The stored millimetres, for the secondary note: `304 mm stored`. */
export function romMmFromInches(inches: number): number {
  return Math.round(inchesToMm(inches));
}

/**
 * The line under the estimate that names the stroke it was taken at, in the
 * plan's own words: `per 11.8 in stroke — remembered` / `… — model default`.
 */
export function strokeLine(rom: RememberedRom): string {
  const inches = romInches(rom.mm);
  return rom.source === 'default' ? strokeDefault(inches) : strokeRemembered(inches);
}

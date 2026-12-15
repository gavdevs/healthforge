// The sweep a set is estimated at — remembered, not typed (§12, §13).
//
// The owner's correction of 2026-12-14 removed the per-set range-of-motion
// control: "the room and the cadence: we don't need, so let's get rid of the room
// and the cadence". ROM did not stop existing — the band force model integrates
// over the stroke, so a set without one has no estimate at all — it stopped being
// an input. So the set uses a value the owner already gave, in this order:
//
//   1. `remembered`   — the sweep of the last set logged for this movement *in
//                       this rig*: the previous logged set of the same exercise
//                       slot, then this browser's memory keyed by movement + rig.
//                       Rig means the bands and their doubling (how many strands
//                       pull); orientation and spacers change the force, not the
//                       travel, so they do not split the memory;
//   2. `last`         — the ROM on the last set logged for this exercise, any rig
//                       (the server's own record, read from the session tree);
//   3. `from_exercise`— the value this browser remembered for the movement, which
//                       is the same key the retired logger used, so the owner's
//                       existing correction keeps working across the rebuild;
//   4. `default`      — `DEFAULT_ROM_MM`, the body-height-derived 300 mm.
//
// Whichever one answers, the estimate line says which (`strokeRemembered` /
// `strokeDefault`, §12: "so a number is never silently invented"). That is the
// whole reason this module returns a `source` as well as a number: a caller that
// only takes the millimetres would print a confident figure with no basis, which
// is the failure the honesty rule exists to prevent.
//
// A set that is already logged does not go through that chain at all: it keeps
// the sweep it was recorded at, including none (`savedRom`). Re-opening a log must
// never rewrite history with a later memory.
//
// Millimetres are the stored unit everywhere (canonical storage, §2); inches are
// the readout.

import type { SetupEquipmentRef } from '@healthforge/shared/utils';
import { setupSignature } from '@healthforge/shared/utils';

import { inchesToMm, mmToInches } from '../../lib/imperial';
import { strokeDefault, strokeLogged, strokeRemembered } from './copy';

/** The body-height-derived default the owner corrects once per exercise. */
export const DEFAULT_ROM_MM = 300;

/**
 * Where a set's sweep came from.
 *
 * - `logged` — the set is saved; this is the sweep it was recorded at (null when
 *   it recorded none, which is a stated gap, not a substitution)
 * - `remembered` — the last sweep logged for this movement in this rig
 * - `last` — the server's last set for this movement, whatever the rig
 * - `from_exercise` — this browser's memory for the movement, another rig
 * - `default` — the model default, because nothing has been remembered yet
 */
export type RomSource = 'logged' | 'remembered' | 'last' | 'from_exercise' | 'default';

export interface RememberedRom {
  /** the sweep, mm — null only for a saved set that recorded none */
  readonly mm: number | null;
  readonly source: RomSource;
}

/** A usable sweep: a finite, positive length. Anything else is "nothing remembered". */
function usableRom(mm: number | null | undefined): number | null {
  if (mm == null) return null;
  if (!Number.isFinite(mm) || mm <= 0) return null;
  return mm;
}

/**
 * The sweep for a set that has not been saved, and where it came from. Never
 * null: the chain ends at a named default rather than at a blank, because "no
 * estimate — ROM missing" from a bare default would hide the fact that a default
 * exists.
 */
export function chooseRom(
  rigRomMm: number | null | undefined,
  lastRomMm: number | null | undefined,
  exerciseRomMm: number | null | undefined,
): RememberedRom {
  const rig = usableRom(rigRomMm);
  if (rig !== null) return { mm: rig, source: 'remembered' };
  const last = usableRom(lastRomMm);
  if (last !== null) return { mm: last, source: 'last' };
  const exercise = usableRom(exerciseRomMm);
  if (exercise !== null) return { mm: exercise, source: 'from_exercise' };
  return { mm: DEFAULT_ROM_MM, source: 'default' };
}

/**
 * A saved set's own sweep — what it was recorded at. Never the remembered value:
 * re-opening a log shows the log, including a sweep it never had.
 */
export function savedRom(romMm: number | null | undefined): RememberedRom {
  return { mm: usableRom(romMm), source: 'logged' };
}

/**
 * The storage key the retired logger wrote (`healthforge:rom:<name>`), kept
 * verbatim: the owner corrected this value once per exercise, and the rebuild
 * must not throw that correction away.
 */
export function deviceRomKey(name: string): string {
  return `healthforge:rom:${name.trim().toLowerCase()}`;
}

/** A short, stable fingerprint of a rig, so a key stays readable. djb2. */
function fingerprint(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0;
  }
  return hash.toString(16);
}

/**
 * The key one movement + one rig remembers its sweep under.
 *
 * The rig is the band stack with its doubling, built through the shared
 * `setupSignature` so band order never changes the signature (a White + Yellow
 * stack is the same rig read either way) and so this memory agrees with the rest
 * of the app about what "the same setup" means. The ROM itself is stripped: it is
 * the value being remembered, not part of the question.
 */
export function rigRomKey(name: string, stack: ReadonlyArray<number>, doubled: boolean): string {
  const rig: SetupEquipmentRef = {
    romMm: null,
    stack: stack.map((equipmentId) => ({ equipmentId, doubled })),
  };
  return `${deviceRomKey(name)}:rig:${fingerprint(setupSignature(rig))}`;
}

function readKey(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    return usableRom(Number(raw));
  } catch {
    // a browser with storage disabled is not an error: it just remembers nothing
    return null;
  }
}

function writeKey(key: string, mm: number): void {
  const usable = usableRom(mm);
  if (usable === null) return;
  try {
    localStorage.setItem(key, String(usable));
  } catch {
    // as above — remembering is a convenience, not part of the record
  }
}

/** This browser's remembered sweep for one movement + rig, or null when there is none. */
export function readRigRom(
  name: string,
  stack: ReadonlyArray<number>,
  doubled: boolean,
): number | null {
  return readKey(rigRomKey(name, stack, doubled));
}

/** Remember a set's sweep for the next set of the same movement + rig. */
export function writeRigRom(
  name: string,
  stack: ReadonlyArray<number>,
  doubled: boolean,
  mm: number,
): void {
  writeKey(rigRomKey(name, stack, doubled), mm);
}

/** The browser's remembered sweep for an exercise, or null when there is none. */
export function readDeviceRom(name: string): number | null {
  return readKey(deviceRomKey(name));
}

/**
 * Remember this set's sweep for the next time — under the rig, and under the
 * movement so a rig that has never been saved still has a starting point. Called
 * only after the server confirms the write, so the device never remembers a value
 * the log does not have.
 */
export function writeDeviceRom(
  name: string,
  mm: number,
  rig?: { stack: ReadonlyArray<number>; doubled: boolean },
): void {
  if (rig !== undefined) writeRigRom(name, rig.stack, rig.doubled, mm);
  writeKey(deviceRomKey(name), mm);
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
 * Null for a saved set that recorded no sweep: there is no stroke to name.
 */
export function strokeLine(rom: RememberedRom): string | null {
  if (rom.mm === null) return null;
  const inches = romInches(rom.mm);
  if (rom.source === 'default') return strokeDefault(inches);
  // a saved set is estimated at the sweep it recorded, not at a memory of one
  if (rom.source === 'logged') return strokeLogged(inches);
  return strokeRemembered(inches);
}

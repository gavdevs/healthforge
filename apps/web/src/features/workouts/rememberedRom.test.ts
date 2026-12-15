import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  chooseRom,
  DEFAULT_ROM_MM,
  deviceRomKey,
  readDeviceRom,
  readRigRom,
  rigRomKey,
  romInches,
  romMmFromInches,
  savedRom,
  strokeLine,
  writeDeviceRom,
  writeRigRom,
} from './rememberedRom';

/**
 * ROM is remembered, not typed (§12). The chain is rig → last → movement →
 * default, plus a saved set that keeps its own row; and the line that names which
 * one answered, because a figure with no stated basis is the failure the honesty
 * rule exists to prevent.
 */
describe('the remembered sweep', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('prefers the sweep of the last set of this movement in this rig', () => {
    expect(chooseRom(260, 300, 320)).toEqual({ mm: 260, source: 'remembered' });
  });

  it('falls back to the movement’s last set, whatever its rig', () => {
    expect(chooseRom(null, 300, 320)).toEqual({ mm: 300, source: 'last' });
    expect(chooseRom(undefined, 300, 320)).toEqual({ mm: 300, source: 'last' });
  });

  it('falls back to this browser’s memory for the movement, another rig', () => {
    expect(chooseRom(null, null, 320)).toEqual({ mm: 320, source: 'from_exercise' });
  });

  it('falls back to the model default — and says so rather than staying silent', () => {
    expect(chooseRom(null, null, null)).toEqual({ mm: DEFAULT_ROM_MM, source: 'default' });
    expect(DEFAULT_ROM_MM).toBe(300);
  });

  it('refuses a stored zero, negative or non-finite sweep: that is "nothing remembered"', () => {
    expect(chooseRom(0, 0, 0).source).toBe('default');
    expect(chooseRom(-40, -40, -40).source).toBe('default');
    expect(chooseRom(Number.NaN, Number.NaN, Number.NaN).source).toBe('default');
    expect(chooseRom(undefined, undefined, undefined).source).toBe('default');
    // a broken link is skipped, not fatal: the next one still answers
    expect(chooseRom(0, 300, null)).toEqual({ mm: 300, source: 'last' });
  });

  it('keeps a saved set’s own sweep, including the one it never had', () => {
    // a log is not an occasion to re-derive: this set was recorded at 260 mm
    expect(savedRom(260)).toEqual({ mm: 260, source: 'logged' });
    // no sweep recorded is a stated gap, not a substitution with a memory
    expect(savedRom(null)).toEqual({ mm: null, source: 'logged' });
    expect(savedRom(undefined)).toEqual({ mm: null, source: 'logged' });
    expect(savedRom(0)).toEqual({ mm: null, source: 'logged' });
  });

  it('keeps the retired logger’s storage key, so a correction survives the rebuild', () => {
    expect(deviceRomKey('Z Press')).toBe('healthforge:rom:z press');
    expect(deviceRomKey('  Z Press ')).toBe('healthforge:rom:z press');
  });

  it('round-trips a value through the browser’s memory', () => {
    expect(readDeviceRom('Z Press')).toBeNull();
    writeDeviceRom('Z Press', 304.8);
    expect(readDeviceRom('Z Press')).toBe(304.8);
  });

  it('remembers a sweep per rig — another stack does not inherit it', () => {
    writeRigRom('Z Press', [1], false, 260);
    writeRigRom('Z Press', [1], true, 340);

    expect(readRigRom('Z Press', [1], false)).toBe(260);
    expect(readRigRom('Z Press', [1], true)).toBe(340);
    // a rig that was never saved has no memory of one
    expect(readRigRom('Z Press', [2], false)).toBeNull();
    expect(readRigRom('Floor Press', [1], false)).toBeNull();
  });

  it('does not care in which order the bands were read, or what case the name has', () => {
    writeRigRom('Z Press', [1, 2], false, 400);

    expect(readRigRom('Z Press', [2, 1], false)).toBe(400);
    expect(readRigRom('  z press ', [1, 2], false)).toBe(400);
  });

  it('keys the rig and the movement separately, so neither shadows the other', () => {
    expect(rigRomKey('Z Press', [1], false)).not.toBe(deviceRomKey('Z Press'));
    expect(readRigRom('Z Press', [1], false)).toBeNull();
  });

  it('never remembers a value it would not use', () => {
    writeDeviceRom('Z Press', 0);
    writeRigRom('Z Press', [1], false, 0);
    writeRigRom('Z Press', [1], false, -10);

    expect(readDeviceRom('Z Press')).toBeNull();
    expect(readRigRom('Z Press', [1], false)).toBeNull();
  });

  it('writes both memories in one call when given a rig', () => {
    writeDeviceRom('Z Press', 260, { stack: [1], doubled: false });

    expect(readDeviceRom('Z Press')).toBe(260);
    expect(readRigRom('Z Press', [1], false)).toBe(260);
    expect(readRigRom('Z Press', [1], true)).toBeNull();
  });

  it('names the source on the estimate line, in the plan’s words', () => {
    expect(strokeLine({ mm: 300, source: 'remembered' })).toBe('per 11.8 in stroke — remembered');
    expect(strokeLine({ mm: 300, source: 'last' })).toBe('per 11.8 in stroke — remembered');
    expect(strokeLine({ mm: 300, source: 'from_exercise' })).toBe(
      'per 11.8 in stroke — remembered',
    );
    expect(strokeLine({ mm: 300, source: 'logged' })).toBe('per 11.8 in stroke — remembered');
    expect(strokeLine({ mm: 300, source: 'default' })).toBe('per 11.8 in stroke — model default');
    // a saved set with no sweep has no stroke to name
    expect(strokeLine({ mm: null, source: 'logged' })).toBeNull();
  });

  it('reads the sweep in inches and stores it in millimetres', () => {
    expect(romInches(304.8)).toBe(12);
    expect(romInches(300)).toBe(11.8);
    expect(romMmFromInches(12)).toBe(305);
  });
});

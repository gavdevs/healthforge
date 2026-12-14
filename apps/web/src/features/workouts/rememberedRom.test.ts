import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  chooseRom,
  DEFAULT_ROM_MM,
  deviceRomKey,
  readDeviceRom,
  romInches,
  strokeLine,
  writeDeviceRom,
} from './rememberedRom';

/**
 * ROM is remembered, not typed (§12). Three sources, in order, and the line that
 * names which one answered — because a figure with no stated basis is the failure
 * the honesty rule exists to prevent.
 */
describe('the remembered sweep', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('prefers the last set’s own sweep', () => {
    expect(chooseRom(300, 400)).toEqual({ mm: 300, source: 'last' });
  });

  it('falls back to what this browser remembers for the movement', () => {
    expect(chooseRom(null, 250)).toEqual({ mm: 250, source: 'device' });
    expect(chooseRom(undefined, 250)).toEqual({ mm: 250, source: 'device' });
  });

  it('falls back to the model default — and says so rather than staying silent', () => {
    expect(chooseRom(null, null)).toEqual({ mm: DEFAULT_ROM_MM, source: 'default' });
    expect(DEFAULT_ROM_MM).toBe(300);
  });

  it('refuses a stored zero or negative sweep: that is "nothing remembered"', () => {
    expect(chooseRom(0, null).source).toBe('default');
    expect(chooseRom(-40, null).source).toBe('default');
    expect(chooseRom(Number.NaN, null).source).toBe('default');
    expect(chooseRom(0, -1).source).toBe('default');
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

  it('never remembers a value it would not use', () => {
    writeDeviceRom('Z Press', 0);
    expect(readDeviceRom('Z Press')).toBeNull();
  });

  it('names the source on the estimate line, in the plan’s words', () => {
    expect(strokeLine({ mm: 300, source: 'last' })).toBe('per 11.8 in stroke — remembered');
    expect(strokeLine({ mm: 300, source: 'device' })).toBe('per 11.8 in stroke — remembered');
    expect(strokeLine({ mm: 300, source: 'default' })).toBe('per 11.8 in stroke — model default');
  });

  it('reads the sweep in inches and stores it in millimetres', () => {
    expect(romInches(304.8)).toBe(12);
    expect(romInches(300)).toBe(11.8);
  });
});

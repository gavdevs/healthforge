import { describe, expect, it } from 'vitest';

import {
  formatClock,
  formatDurationMin,
  formatElapsedClock,
  formatMl,
  toLocalInputValue,
} from './trackers';

describe('tracker display helpers', () => {
  it('the live timer ticks in whole seconds and never runs negative', () => {
    const start = Date.UTC(2026, 10, 29, 20, 0, 0);
    // 16 h 4 m 32 s later
    expect(formatElapsedClock(start, start + ((16 * 60 + 4) * 60 + 32) * 1000)).toBe('16:04:32');
    // hours exceed 24 for multi-day fasts — the clock stays honest
    expect(formatElapsedClock(start, start + 36 * 3_600_000)).toBe('36:00:00');
    // a future start renders zero, never negative
    expect(formatElapsedClock(start, start - 5_000)).toBe('00:00:00');
  });

  it('durations render minutes, hours, and days', () => {
    expect(formatDurationMin(42)).toBe('42m');
    expect(formatDurationMin(60)).toBe('1h');
    expect(formatDurationMin(984)).toBe('16h 24m');
    expect(formatDurationMin(36 * 60)).toBe('1d 12h');
    expect(formatDurationMin(48 * 60)).toBe('2d');
  });

  it('clock readouts and datetime-local values round-trip a local timestamp', () => {
    // 2026-11-29 20:04 local time in the test runner's timezone
    const ms = new Date(2026, 10, 29, 20, 4, 0).getTime();
    expect(formatClock(ms)).toBe('20:04');
    expect(toLocalInputValue(ms)).toBe('2026-11-29T20:04');
    // the input value is a naked local ISO — what the API's LocalIsoSchema takes
    expect(toLocalInputValue(ms)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });

  it('water totals render as whole milliliters', () => {
    expect(formatMl(0)).toBe('0 ml');
    expect(formatMl(1250)).toBe('1,250 ml');
    expect(formatMl(2499.6)).toBe('2,500 ml');
  });
});

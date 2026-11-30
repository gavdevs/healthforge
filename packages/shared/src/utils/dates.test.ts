import { describe, expect, it } from 'vitest';

import {
  addDays,
  dateKeyToUtcMs,
  diffDays,
  isValidDateKey,
  todayKey,
  utcMsToDateKey,
} from './dates';

describe('date keys', () => {
  it('accepts real calendar dates only', () => {
    expect(isValidDateKey('2026-11-29')).toBe(true);
    expect(isValidDateKey('2024-02-29')).toBe(true); // leap year
    expect(isValidDateKey('2026-02-29')).toBe(false);
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(isValidDateKey('2026-00-10')).toBe(false);
    expect(isValidDateKey('2026-1-01')).toBe(false); // zero-padded only
    expect(isValidDateKey('20261129')).toBe(false);
    expect(isValidDateKey('2026-11-31')).toBe(false); // November has 30 days
    expect(isValidDateKey('')).toBe(false);
  });

  it('round-trips through UTC ms', () => {
    for (const key of ['2026-11-29', '2024-02-29', '1999-12-31', '2027-01-01']) {
      expect(utcMsToDateKey(dateKeyToUtcMs(key))).toBe(key);
    }
  });

  it('diffs and adds days across month and year boundaries', () => {
    expect(diffDays('2026-12-01', '2026-11-29')).toBe(2);
    expect(diffDays('2027-01-01', '2026-12-31')).toBe(1);
    expect(diffDays('2026-11-29', '2026-12-01')).toBe(-2);
    expect(addDays('2026-11-29', 3)).toBe('2026-12-02');
    expect(addDays('2026-11-29', -30)).toBe('2026-10-30');
    expect(addDays('2023-02-28', 1)).toBe('2023-03-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29'); // leap year
  });

  it('todayKey yields a valid key in the local timezone', () => {
    expect(isValidDateKey(todayKey())).toBe(true);
    expect(isValidDateKey(todayKey('Pacific/Auckland'))).toBe(true);
    expect(isValidDateKey(todayKey('America/Denver'))).toBe(true);
  });
});

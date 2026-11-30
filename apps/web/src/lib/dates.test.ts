import { describe, expect, it } from 'vitest';

import { addDaysKey, formatDateLabel, isValidDateKey, localToday } from './dates';

describe('web date helpers', () => {
  it('localToday is a valid key', () => {
    expect(isValidDateKey(localToday())).toBe(true);
  });

  it('addDaysKey crosses month and year boundaries', () => {
    expect(addDaysKey('2026-11-29', 3)).toBe('2026-12-02');
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysKey('2026-11-29', -31)).toBe('2026-10-29');
  });

  it('formatDateLabel labels today, yesterday, and tomorrow relative to local time', () => {
    const today = localToday();
    expect(formatDateLabel(today)).toBe('Today');
    expect(formatDateLabel(addDaysKey(today, -1))).toBe('Yesterday');
    expect(formatDateLabel(addDaysKey(today, 1))).toBe('Tomorrow');
  });

  it('isValidDateKey rejects malformed keys', () => {
    expect(isValidDateKey('2026-02-29')).toBe(false);
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(isValidDateKey('not-a-date')).toBe(false);
  });
});

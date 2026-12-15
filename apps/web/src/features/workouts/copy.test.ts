import { describe, expect, it } from 'vitest';

import {
  type CopyKey,
  copy,
  dayStamp,
  EXAMPLES,
  FORMATTER_SCREENS,
  lapseLine,
  REGISTER,
  ROW_CHAR_CAP,
  ROW_WORD_CAP,
  STATEMENT_WORD_CAP,
  UNKNOWN_DURATION,
  words,
} from './copy';

/**
 * The copy budget, as a gate (§9.2) and the voice rules as a gate (§9.1).
 *
 * These are the numbers the old `/workouts` route failed: 55 standing-copy
 * nodes, 204 words, 10 nodes longer than 8 words, longest 14 — prose where a row
 * should be. A budget in a document erodes in two cards; a failing test does
 * not. Nothing here asserts taste: word counts, character counts, the number of
 * page statements per screen, and a small banned vocabulary.
 */

const ENTRIES = Object.entries(copy) as [CopyKey, string][];
const ROW_KINDS = new Set(['row', 'heading', 'action', 'status', 'error', 'unit']);

describe('the register cannot go stale', () => {
  it('classifies every string, and no string twice', () => {
    // The `satisfies Record<keyof typeof copy, CopySlot>` on REGISTER makes a
    // missing or extra key a type error; this is the runtime half, so a
    // `as any` or a refactor cannot slip past it.
    expect(Object.keys(REGISTER).sort()).toEqual(Object.keys(copy).sort());
  });

  it('has at least the sixteen Appendix C slots and the state strings of §6', () => {
    expect(ENTRIES.length).toBeGreaterThanOrEqual(16);
    for (const key of ['todayLapsed', 'todayNoPlan', 'sessionKeptHere', 'setUnsent']) {
      expect(Object.keys(copy)).toContain(key);
    }
  });
});

describe('the copy budget', () => {
  it('holds every row to ten words and sixty characters', () => {
    for (const [key, text] of ENTRIES) {
      const slot = REGISTER[key];
      if (!ROW_KINDS.has(slot.kind)) continue;
      expect(words(text).length, `${key}: ${text}`).toBeLessThanOrEqual(ROW_WORD_CAP);
      expect([...text].length, `${key}: ${text}`).toBeLessThanOrEqual(ROW_CHAR_CAP);
    }
  });

  it('holds every page statement to sixteen words', () => {
    for (const [key, text] of ENTRIES) {
      if (REGISTER[key].kind !== 'statement') continue;
      expect(words(text).length, `${key}: ${text}`).toBeLessThanOrEqual(STATEMENT_WORD_CAP);
    }
  });

  it('allows one statement per screen, counting variants as one slot', () => {
    const slots = new Map<string, Set<string>>();
    for (const [key] of ENTRIES) {
      const slot = REGISTER[key];
      if (slot.kind !== 'statement') continue;
      // a statement must name its slot, or "one per screen" is not countable
      expect(slot.slot, `${key} is a statement without a slot`).toBeTruthy();
      const named = slots.get(slot.screen) ?? new Set<string>();
      named.add(slot.slot as string);
      slots.set(slot.screen, named);
    }
    for (const [screen, named] of slots) {
      expect(named.size, `${screen} has ${named.size} statement slots`).toBe(1);
    }
  });

  it('holds every composed row — the formatters — to the same budget', () => {
    const rows = Object.entries(EXAMPLES) as [keyof typeof EXAMPLES, string][];
    expect(rows.length).toBeGreaterThanOrEqual(10);
    for (const [name, text] of rows) {
      expect(words(text).length, `${name}: ${text}`).toBeLessThanOrEqual(ROW_WORD_CAP);
      expect([...text].length, `${name}: ${text}`).toBeLessThanOrEqual(ROW_CHAR_CAP);
    }
    // every formatter is placed on one of the six screens
    expect(Object.keys(FORMATTER_SCREENS).sort()).toEqual(rows.map(([n]) => n).sort());
  });
});

describe('the voice', () => {
  it('never encourages, judges, or counts a streak', () => {
    const banned = [
      /\bmissed\b/i,
      /\bstreaks?\b/i,
      /\bchain\b/i,
      /\bbadges?\b/i,
      /\bpoints\b/i,
      /\bleaderboards?\b/i,
      /\bgreat job\b/i,
      /\bbehind\b/i,
      /!/,
    ];
    for (const [key, text] of ENTRIES) {
      for (const pattern of banned) {
        expect(pattern.test(text), `${key}: ${text} matches ${String(pattern)}`).toBe(false);
      }
    }
  });

  it('calls the effort block calibration and not a score', () => {
    expect(copy.historyEffortHeading).toBe('Calibration, not a score');
  });

  it('names the retry on every error line', () => {
    for (const [key, text] of ENTRIES) {
      if (REGISTER[key].kind !== 'error') continue;
      expect(/retry/i.test(text), `${key}: ${text}`).toBe(true);
    }
  });

  it('prints an em dash, never a zero, where a duration is unknown', () => {
    expect(UNKNOWN_DURATION).toBe('—');
  });
});

describe('the lapse line', () => {
  it('is a statement, not a row: within the statement cap and stating both facts', () => {
    const line = lapseLine(9, dayStamp('2026-12-02'));
    expect(words(line).length).toBeLessThanOrEqual(STATEMENT_WORD_CAP);
    expect(line).toContain('Last trained 9 days ago');
    expect(line).toContain('one set counts as a session');
  });
});

describe('the units', () => {
  it('carries a unit on every composed value', () => {
    for (const text of [
      EXAMPLES.measuredMinutes,
      EXAMPLES.estimatedMinutes,
      EXAMPLES.restBlock,
      EXAMPLES.loggedSetRow,
    ]) {
      expect(text).toMatch(/\b(min|reps)\b/);
    }
    expect(EXAMPLES.setEstimate).toMatch(/\blbf\b/);
    expect(EXAMPLES.setEstimate).toMatch(/\bJ\b/);
    expect(EXAMPLES.rangeOfMotion).toMatch(/\bin\b/);
    // millimetres only ever appear as the stored, secondary note (§9.3)
    expect(EXAMPLES.romNote).toMatch(/\bmm remembered$/);
  });

  it('prefixes a model output with est.', () => {
    expect(EXAMPLES.setEstimate.startsWith('est. ')).toBe(true);
    expect(EXAMPLES.estimatedMinutes.startsWith('est. ')).toBe(true);
    // a measured duration is not an estimate and must not claim to be one
    expect(EXAMPLES.measuredMinutes).not.toMatch(/\best\./);
  });

  it('never leads with a metric unit while the display is US', () => {
    for (const [key, text] of ENTRIES) {
      expect(text.startsWith('kg'), `${key}: ${text}`).toBe(false);
      expect(text.startsWith('N '), `${key}: ${text}`).toBe(false);
    }
    expect(EXAMPLES.rangeOfMotion).not.toMatch(/\bmm\b/);
  });
});

// P9: merged live-list ordering — source first (FatSecret, then USDA, then
// OFF), then rows that carry nutrition before empty ones, then the source's own
// order. Provenance is a badge, not a sort key. Rows are never merged.

import type { LiveFood, LiveSourceResult } from '@healthforge/shared/schemas';
import { describe, expect, it } from 'vitest';

import { rankLive } from './rankLive';

function row(
  source: LiveFood['source'],
  sourceRef: string,
  provenance: LiveFood['provenance'],
  opts: { name?: string; cached?: boolean; nutrientCount?: number } = {},
): LiveFood {
  const nutrientCount = opts.nutrientCount ?? 5;
  return {
    source,
    sourceRef,
    name: opts.name ?? `food ${sourceRef}`,
    brand: null,
    barcode: null,
    provenance,
    nutrientCount,
    per100g: nutrientCount > 0 ? { kcal: 100 } : {},
    portions: [],
    cached: opts.cached ?? false,
  };
}

function section(
  source: LiveFood['source'],
  results: LiveFood[],
  available = true,
): LiveSourceResult {
  return { source, available, unavailableReason: available ? null : 'HTTP 429', results };
}

describe('rankLive (P9 source order)', () => {
  it('ranks FatSecret first, then USDA, then OFF — the owner’s source order', () => {
    // arrival order is deliberately the OLD order, so the sort has to do the work
    const ranked = rankLive([
      section('usda', [row('usda', 'u1', 'label', { name: 'usda chicken' })]),
      section('off', [row('off', 'o1', 'label', { name: 'off chicken' })]),
      section('fatsecret', [row('fatsecret', 'f1', 'label', { name: 'fs chicken' })]),
    ]);
    expect(ranked.map((r) => `${r.source}:${r.sourceRef}`)).toEqual([
      'fatsecret:f1',
      'usda:u1',
      'off:o1',
    ]);
  });

  it('keeps provenance as a badge: a FatSecret label row outranks a USDA lab row', () => {
    // the inversion this card exists for — tier (lab < label) used to win
    const ranked = rankLive([
      section('usda', [row('usda', 'u2', 'lab', { name: 'chicken breast, raw' })]),
      section('fatsecret', [row('fatsecret', 'f1', 'label', { name: 'fs chicken' })]),
    ]);
    expect(ranked.map((r) => `${r.source}:${r.sourceRef}/${r.provenance}`)).toEqual([
      'fatsecret:f1/label',
      'usda:u2/lab',
    ]);
  });

  it('sinks a nutrient-empty row below a populated one from the same source', () => {
    // USDA-branded rows are frequently nutrient-empty; the empty one arrives
    // first and must still end up last
    const ranked = rankLive([
      section('usda', [
        row('usda', 'u-empty', 'label', { nutrientCount: 0 }),
        row('usda', 'u-full', 'label', { nutrientCount: 9 }),
      ]),
      section('fatsecret', [
        row('fatsecret', 'f-full', 'label', { nutrientCount: 9 }),
        row('fatsecret', 'f-empty', 'label', { nutrientCount: 0 }),
      ]),
    ]);
    expect(ranked.map((r) => `${r.source}:${r.sourceRef}`)).toEqual([
      'fatsecret:f-full',
      'fatsecret:f-empty',
      'usda:u-full',
      'usda:u-empty',
    ]);
  });

  it('keeps a populated FatSecret row above a nutrient-empty USDA row', () => {
    // both keys agree here: the source order, then the empty-row tiebreak
    const ranked = rankLive([
      section('usda', [row('usda', 'u-empty', 'lab', { nutrientCount: 0 })]),
      section('fatsecret', [row('fatsecret', 'f-full', 'label', { nutrientCount: 12 })]),
    ]);
    expect(ranked.map((r) => `${r.source}:${r.sourceRef}`)).toEqual([
      'fatsecret:f-full',
      'usda:u-empty',
    ]);
  });

  it('keeps same-name rows from different sources — no cross-source dedupe', () => {
    const ranked = rankLive([
      section('usda', [row('usda', 'u1', 'lab', { name: 'chicken breast' })]),
      section('fatsecret', [row('fatsecret', 'f1', 'label', { name: 'chicken breast' })]),
    ]);
    expect(ranked).toHaveLength(2);
    expect(ranked.map((r) => r.source)).toEqual(['fatsecret', 'usda']);
  });

  it("surfaces a failing source's cached rows and hides an available source's cached duplicates", () => {
    const ranked = rankLive([
      section('usda', [row('usda', 'u1', 'lab', { name: 'cached one', cached: true })]),
      section('off', [row('off', 'o1', 'label', { name: 'off fallback', cached: true })], false),
    ]);
    expect(ranked.map((r) => `${r.source}:${r.sourceRef}`)).toEqual(['off:o1']);
    expect(ranked[0]?.cached).toBe(true);
  });

  it('places bundled on-device rows at the USDA rank position, collapsing the same fdcId', () => {
    const bundled = {
      ...row('usda', 'u1', 'lab', { name: 'chicken breast (bundled)', nutrientCount: 9 }),
      bundled: true,
    };
    const ranked = rankLive(
      [
        section('off', [row('off', 'o1', 'label', { name: 'off chicken' })]),
        section('usda', [row('usda', 'u1', 'lab', { name: 'chicken breast (live)' })]),
        section('fatsecret', [row('fatsecret', 'f1', 'label', { name: 'fs chicken' })]),
      ],
      [bundled],
    );
    // FatSecret still first; the bundled USDA row answers for its own fdcId
    // instead of the live duplicate; OFF still last.
    expect(ranked.map((r) => `${r.source}:${r.sourceRef}`)).toEqual([
      'fatsecret:f1',
      'usda:u1',
      'off:o1',
    ]);
    expect(ranked[1]?.bundled).toBe(true);
  });

  it('tolerates an empty/undefined result set', () => {
    expect(rankLive(undefined)).toEqual([]);
    expect(rankLive([])).toEqual([]);
  });
});

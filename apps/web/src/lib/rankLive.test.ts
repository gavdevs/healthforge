// P11: merged live-list ordering — provenance tier first, then source quality,
// then the source's own order. Rows are never merged across sources.

import type { LiveFood, LiveSourceResult } from '@healthforge/shared/schemas';
import { describe, expect, it } from 'vitest';

import { rankLive } from './rankLive';

function row(
  source: LiveFood['source'],
  sourceRef: string,
  provenance: LiveFood['provenance'],
  opts: { name?: string; cached?: boolean } = {},
): LiveFood {
  return {
    source,
    sourceRef,
    name: opts.name ?? `food ${sourceRef}`,
    brand: null,
    barcode: null,
    provenance,
    nutrientCount: 5,
    per100g: { kcal: 100 },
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

describe('rankLive (P11 provenance weighting)', () => {
  it('orders lab above label across sources, then USDA > FatSecret > OFF', () => {
    const ranked = rankLive([
      section('usda', [
        row('usda', 'u1', 'label', { name: 'branded chicken' }),
        row('usda', 'u2', 'lab', { name: 'chicken breast, raw' }),
      ]),
      section('off', [row('off', 'o1', 'label', { name: 'off chicken' })]),
      section('fatsecret', [row('fatsecret', 'f1', 'label', { name: 'fs chicken' })]),
    ]);
    expect(ranked.map((r) => `${r.source}:${r.sourceRef}`)).toEqual([
      'usda:u2', // lab wins outright
      'usda:u1', // label, USDA first within the tier
      'fatsecret:f1', // label, curated above crowdsourced
      'off:o1', // label, crowdsourced last
    ]);
  });

  it('keeps same-name rows from different sources — no cross-source dedupe', () => {
    const ranked = rankLive([
      section('usda', [row('usda', 'u1', 'lab', { name: 'chicken breast' })]),
      section('fatsecret', [row('fatsecret', 'f1', 'label', { name: 'chicken breast' })]),
    ]);
    expect(ranked).toHaveLength(2);
    expect(ranked.map((r) => r.source)).toEqual(['usda', 'fatsecret']);
  });

  it("surfaces a failing source's cached rows and hides an available source's cached duplicates", () => {
    const ranked = rankLive([
      section('usda', [row('usda', 'u1', 'lab', { name: 'cached one', cached: true })]),
      section('off', [row('off', 'o1', 'label', { name: 'off fallback', cached: true })], false),
    ]);
    expect(ranked.map((r) => `${r.source}:${r.sourceRef}`)).toEqual(['off:o1']);
    expect(ranked[0]?.cached).toBe(true);
  });

  it('tolerates an empty/undefined result set', () => {
    expect(rankLive(undefined)).toEqual([]);
    expect(rankLive([])).toEqual([]);
  });
});

// P9: how the merged live list is ordered.
//
// The owner's law (2026-12-01): FatSecret is the first source of truth, USDA
// and the others are backups. So the primary key is the SOURCE, not the
// provenance badge: fatsecret → usda → off. Provenance stays a badge on the row
// (lab/label/user/recipe) — it is transparency, not the sort.
//
// Second key: rows that actually carry nutrient data before empty ones. A row
// with real macros must never sit below an empty one (USDA-branded rows are
// frequently nutrient-empty; an empty row cannot be logged). Third key: the
// API's own relevance order, i.e. arrival.
//
// Rows are never merged across sources — the same product can legitimately
// differ between databases, and the snapshot rule depends on knowing which
// source wrote the number.
//
// Cached rows: an available source's already-cached rows belong to "your
// foods" already, so they are left out of the live list. A FAILING source's
// rows are the recovery path — they are shown, marked cached, so a rate limit
// never makes a food vanish from the sheet.

import type { LiveFood, LiveSourceResult } from '@healthforge/shared/schemas';

/** Source rank — FatSecret first, USDA and OFF as backups (P9 owner decision). */
const SOURCE_RANK: Record<string, number> = { fatsecret: 0, usda: 1, off: 2 };

interface Ranked {
  food: LiveFood;
  index: number;
}

/** 0 = carries nutrition, 1 = carries none (empty rows sink inside a source). */
function nutritionRank(food: LiveFood): number {
  return food.nutrientCount > 0 ? 0 : 1;
}

/**
 * P14: bundled (on-device) rows join the same merged list and obey the same
 * law — they are USDA rows, so they present at the USDA rank position, ahead
 * of live USDA rows. A live USDA row of the same `sourceRef` is the same food
 * identity and collapses into the bundled row; cross-source rows never merge.
 */
export function rankLive(
  sections: LiveSourceResult[] | undefined,
  bundled: LiveFood[] = [],
): LiveFood[] {
  const bundledRefs = new Set(bundled.map((f) => f.sourceRef));
  const rows: Ranked[] = bundled.map((food, index) => ({ food, index }));
  for (const section of sections ?? []) {
    for (const food of section.results) {
      if (section.available && food.cached) continue; // already in "your foods"
      if (section.source === 'usda' && bundledRefs.has(food.sourceRef)) continue; // collapsed
      rows.push({ food, index: rows.length });
    }
  }
  rows.sort(
    (a, b) =>
      (SOURCE_RANK[a.food.source] ?? 9) - (SOURCE_RANK[b.food.source] ?? 9) ||
      nutritionRank(a.food) - nutritionRank(b.food) ||
      a.index - b.index,
  );
  return rows.map((r) => r.food);
}

/** Rows recovered from the local cache because their source is failing. */
export function fallbackRows(sections: LiveSourceResult[] | undefined): LiveFood[] {
  return (sections ?? []).filter((s) => !s.available).flatMap((s) => s.results);
}

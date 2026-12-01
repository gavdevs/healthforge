// P11: how the merged live list is ordered.
//
// Provenance beats arrival order: lab (USDA analytic) → label → user → recipe.
// Within a tier, source quality decides (the weighting decision in
// docs/sources-and-weighting.md: USDA > FatSecret > OFF on equal footing), and
// within a source the API's own relevance order stands. Rows are never merged
// across sources — the same product can legitimately differ between databases,
// and the snapshot rule depends on knowing which source wrote the number.
//
// Cached rows: an available source's already-cached rows belong to "your
// foods" already, so they are left out of the live list. A FAILING source's
// rows are the recovery path — they are shown, marked cached, so a rate limit
// never makes a food vanish from the sheet.

import type { FoodProvenance, LiveFood, LiveSourceResult } from '@healthforge/shared/schemas';

export const TIER: Record<FoodProvenance, number> = { lab: 0, label: 1, user: 2, recipe: 3 };

const SOURCE_RANK: Record<string, number> = { usda: 0, fatsecret: 1, off: 2 };

interface Ranked {
  food: LiveFood;
  index: number;
}

export function rankLive(sections: LiveSourceResult[] | undefined): LiveFood[] {
  const rows: Ranked[] = [];
  for (const section of sections ?? []) {
    for (const food of section.results) {
      if (section.available && food.cached) continue; // already in "your foods"
      rows.push({ food, index: rows.length });
    }
  }
  rows.sort(
    (a, b) =>
      TIER[a.food.provenance] - TIER[b.food.provenance] ||
      (SOURCE_RANK[a.food.source] ?? 9) - (SOURCE_RANK[b.food.source] ?? 9) ||
      a.index - b.index,
  );
  return rows.map((r) => r.food);
}

/** Rows recovered from the local cache because their source is failing. */
export function fallbackRows(sections: LiveSourceResult[] | undefined): LiveFood[] {
  return (sections ?? []).filter((s) => !s.available).flatMap((s) => s.results);
}

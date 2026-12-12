// Custom-food form state helpers (FR-3) — pure functions so the edit path
// is unit-testable without component-render infrastructure.
//
// Regression guard (review round 1): the edit initial state hardcoded
// fiber/sugar/sodium to '', so saving an edit nulled those columns. Every
// numeric field must initialize from the food being edited.

import type { FoodCard } from '@healthforge/shared/schemas';

export interface NumState {
  kcal: string;
  proteinG: string;
  carbsG: string;
  fatG: string;
  fiberG: string;
  sugarG: string;
  sodiumMg: string;
}

function fieldOf(v: number | null | undefined): string {
  return v != null ? String(v) : '';
}

/** Initial per-100g form state — fully populated when editing, empty when creating. */
export function numStateFromEditing(editing: FoodCard | undefined): NumState {
  return {
    kcal: fieldOf(editing?.per100g.kcal),
    proteinG: fieldOf(editing?.per100g.proteinG),
    carbsG: fieldOf(editing?.per100g.carbsG),
    fatG: fieldOf(editing?.per100g.fatG),
    fiberG: fieldOf(editing?.per100g.fiberG),
    sugarG: fieldOf(editing?.per100g.sugarG),
    sodiumMg: fieldOf(editing?.per100g.sodiumMg),
  };
}

/** Form text → number | undefined ('' and invalid/negative → undefined → null on save). */
export function parseNum(v: string): number | undefined {
  const n = Number(v);
  return v.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** The source-URL field's initial text: the stored citation when editing. */
export function sourceUrlFromEditing(editing: FoodCard | undefined): string {
  return editing?.sourceUrl ?? '';
}

/**
 * Form text → the citation fields a save sends. A non-empty URL sends the URL
 * and `label` provenance (a cited vendor panel is label-tier data); empty sends
 * neither, so an uncited food stays today's `user` row.
 */
export function citationFromSourceUrl(url: string): {
  sourceUrl?: string;
  provenance?: 'label';
} {
  const trimmed = url.trim();
  return trimmed === '' ? {} : { sourceUrl: trimmed, provenance: 'label' };
}

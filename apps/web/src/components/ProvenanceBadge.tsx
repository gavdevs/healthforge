import type { FoodProvenance } from '@healthforge/shared/schemas';

// The provenance badge (spec §2.1): lab data gets the strong treatment,
// label data is visually de-emphasized but never blocked, user entries are
// plain. The nutrient count rides along so a 4-field label entry can never
// masquerade as a complete one (Cronometer's honest-tier pattern).

const STYLES: Record<FoodProvenance, { label: string; className: string }> = {
  lab: {
    label: 'LAB',
    className: 'bg-pulse/12 text-pulse-deep border-pulse/40 dark:text-pulse',
  },
  label: {
    label: 'LABEL',
    className: 'bg-ember-soft text-ember border-ember/40',
  },
  user: {
    label: 'YOU',
    className: 'bg-check/15 text-ink-soft border-line',
  },
  // a mapped mealforge recipe (P5): the owner's own ingredient math —
  // honest tier, visually quiet beside lab and label data (spec §2.1)
  recipe: {
    label: 'RECIPE',
    className: 'bg-check/15 text-ink-soft border-line',
  },
};

/**
 * The citation a custom food stored, rendered as a real link where the detail
 * already badges provenance. Link text names the host (or "source" when the
 * stored URL is not parseable); nothing renders when there is no citation.
 */
export function CitationLink({
  sourceUrl,
}: {
  sourceUrl: string | null | undefined;
}): React.ReactElement | null {
  if (!sourceUrl) return null;
  let label = 'source';
  try {
    label = new URL(sourceUrl).host;
  } catch {
    // a stored URL that no longer parses still links to what was saved
  }
  return (
    <a
      href={sourceUrl}
      target="_blank"
      rel="noreferrer"
      className="text-xs text-pulse-deep underline underline-offset-2"
    >
      {label}
    </a>
  );
}

export function ProvenanceBadge({
  provenance,
  nutrientCount,
}: {
  provenance: FoodProvenance;
  nutrientCount: number;
}): React.ReactElement {
  const style = STYLES[provenance];
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <span
        className={`rounded-ui border px-1.5 py-px text-[0.6rem] font-semibold tracking-wide ${style.className}`}
      >
        {style.label}
      </span>
      <span
        className="font-quant text-[0.65rem] text-ink-soft"
        title="nutrients tracked on this food"
      >
        {nutrientCount}n
      </span>
    </span>
  );
}

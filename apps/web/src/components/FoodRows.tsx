import type { FoodCard, LiveFood, Per100gValuesInput } from '@healthforge/shared/schemas';

import { ProvenanceBadge } from './ProvenanceBadge';

function kcalOf(per100g: Per100gValuesInput): string {
  return per100g.kcal != null ? `${Math.round(per100g.kcal)} kcal/100g` : 'kcal n/a';
}

function subtitleOf(food: { brand: string | null; barcode: string | null }): string {
  const parts = [food.brand, food.barcode].filter((p) => p !== null && p.length > 0);
  return parts.join(' · ');
}

/** A cached food row (instant, zero network). The pick target is a real
 *  <button> and the star/edit controls are its siblings inside the row
 *  box — a <button> cannot nest another <button> (review round 1: the
 *  nested star button made React flag invalid DOM nesting on every sheet
 *  render), and a real button beats div[role=button] semantics. */
export function CachedFoodRow({
  food,
  onPick,
  onToggleFavorite,
  onEdit,
}: {
  food: FoodCard;
  onPick: (food: FoodCard) => void;
  onToggleFavorite: (id: number, favorite: boolean) => void;
  /** rendered for user-source rows only: open the custom-food editor (FR-3) */
  onEdit?: (food: FoodCard) => void;
}): React.ReactElement {
  return (
    // :active matches the wrapper while the inner pick button is pressed
    <div className="flex items-center gap-3 rounded-xl border border-line bg-card px-3 py-2.5 active:bg-pulse/5">
      <button
        type="button"
        onClick={() => onPick(food)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{food.name}</p>
          <p className="truncate text-xs text-ink-soft">{subtitleOf(food) || 'in your foods'}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <ProvenanceBadge provenance={food.provenance} nutrientCount={food.nutrientCount} />
          <span className="font-quant text-xs text-ink-soft">{kcalOf(food.per100g)}</span>
        </div>
      </button>
      {onEdit && food.source === 'user' && (
        <button
          type="button"
          aria-label={`Edit ${food.name}`}
          onClick={() => onEdit(food)}
          className="shrink-0 rounded-full p-1 text-base leading-none text-pulse-deep"
        >
          ✎
        </button>
      )}
      <button
        type="button"
        aria-label={food.isFavorite ? 'Remove favorite' : 'Add favorite'}
        onClick={() => onToggleFavorite(food.id, !food.isFavorite)}
        className={`shrink-0 rounded-full p-1 text-lg leading-none ${
          food.isFavorite ? 'text-ember' : 'text-check'
        }`}
      >
        {food.isFavorite ? '★' : '☆'}
      </button>
    </div>
  );
}

/** A live (uncached) search result row. The source badge is always visible —
 *  the tier decides the order, the badge keeps the provenance honest. */
export function LiveFoodRow({
  food,
  sourceTag,
  onPick,
}: {
  food: LiveFood;
  sourceTag: string;
  onPick: (food: LiveFood) => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={() => onPick(food)}
      className="flex w-full items-center gap-3 rounded-xl border border-dashed border-line bg-card px-3 py-2.5 text-left active:bg-pulse/5"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {food.name}
          {food.cached && (
            <span className="ml-2 text-xs text-pulse-deep">cached — still pickable</span>
          )}
        </p>
        <p className="truncate text-xs text-ink-soft">
          <span className="mr-1.5 rounded border border-line bg-paper px-1 py-px text-[0.6rem] font-semibold tracking-wide text-ink-soft uppercase">
            {sourceTag}
          </span>
          {subtitleOf(food)}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <ProvenanceBadge provenance={food.provenance} nutrientCount={food.nutrientCount} />
        <span className="font-quant text-xs text-ink-soft">{kcalOf(food.per100g)}</span>
      </div>
    </button>
  );
}

export function SourceUnavailableNote({ reason }: { reason: string }): React.ReactElement {
  return (
    <p className="rounded-xl border border-ember/30 bg-ember-soft px-3 py-2 text-xs text-ink-soft">
      {reason} — cached, custom, and offline foods below still work.
    </p>
  );
}

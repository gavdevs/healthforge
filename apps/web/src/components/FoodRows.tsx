import type {
  FoodCard,
  LiveFood,
  PackBarcodeHit,
  Per100gValuesInput,
  Portion,
} from '@healthforge/shared/schemas';
import { formatPortionLabel } from '@healthforge/shared/utils';
import { useState } from 'react';

import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';
import { CitationLink, ProvenanceBadge } from './ProvenanceBadge';

function kcalOf(per100g: Per100gValuesInput): string {
  return per100g.kcal != null ? `${Math.round(per100g.kcal)} kcal/100g` : 'kcal n/a';
}

function subtitleOf(food: { brand: string | null; barcode: string | null }): string {
  const parts = [food.brand, food.barcode].filter((p) => p !== null && p.length > 0);
  return parts.join(' · ');
}

/** The "+ portions" affordance label — shared by cached and live rows. */
function PortionsToggle({
  open,
  onToggle,
  count,
}: {
  open: boolean;
  onToggle: () => void;
  count: number | null;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="shrink-0 rounded-ui border border-line bg-paper px-2 py-1 text-[0.65rem] font-medium text-pulse-deep"
    >
      {open ? '− portions' : count === null ? '+ portions' : `+ portions (${count})`}
    </button>
  );
}

/** A portion chip row: the label is display, the grams are the truth. */
function PortionChips({
  portions,
  onPick,
}: {
  portions: Portion[];
  onPick: (portion: Portion) => void;
}): React.ReactElement {
  const display = useUnitsDisplay();
  return (
    <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
      {portions.map((p) => (
        <button
          key={`${p.name}:${p.grams}`}
          type="button"
          onClick={() => onPick(p)}
          className="rounded-ui border border-line bg-paper px-2.5 py-1 text-xs text-ink active:bg-pulse/5"
        >
          {formatPortionLabel(p, display)}
        </button>
      ))}
    </div>
  );
}

/**
 * P12: the search row's portions, fetched lazily on first expand — one detail
 * call for the row the owner opened (then cached, so the pick and every later
 * expand are free). USDA's DEMO_KEY budget is why searchLive never carries
 * this. An empty answer is stated honestly: no invented portion sizes.
 */
function LiveRowPortions({
  food,
  onPick,
}: {
  food: LiveFood;
  onPick: (portion: Portion) => void;
}): React.ReactElement {
  const { data, isFetching, isError, error } = trpc.foods.portions.useQuery({
    source: food.source,
    sourceRef: food.sourceRef,
  });

  if (isFetching && data === undefined) {
    return <p className="px-3 pb-2.5 text-[0.7rem] text-ink-soft">asking the source…</p>;
  }
  if (isError) {
    return (
      <p className="px-3 pb-2.5 text-[0.7rem] text-ink-soft">
        portions unavailable — {error.message}. Type grams instead.
      </p>
    );
  }
  if (data === undefined) return <></>;
  if (data.portions.length === 0) {
    return (
      <p className="px-3 pb-2.5 text-[0.7rem] text-ink-soft">
        no household portions for this food — type grams.
      </p>
    );
  }
  return <PortionChips portions={data.portions} onPick={onPick} />;
}

/** A cached food row (instant, zero network). The pick target is a real
 *  <button> and the star/edit controls are its siblings inside the row
 *  box — a <button> cannot nest another <button> (review round 1: the
 *  nested star button made React flag invalid DOM nesting on every sheet
 *  render), and a real button beats div[role=button] semantics.
 *
 *  P12: a cached row already carries its portions, so the affordance costs
 *  no network and a portion can be picked without opening the quantity sheet. */
export function CachedFoodRow({
  food,
  onPick,
  onToggleFavorite,
  onEdit,
  onPickPortion,
}: {
  food: FoodCard;
  onPick: (food: FoodCard) => void;
  onToggleFavorite: (id: number, favorite: boolean) => void;
  /** rendered for user-source rows only: open the custom-food editor (FR-3) */
  onEdit?: (food: FoodCard) => void;
  /** P12: pick a named portion straight from the row */
  onPickPortion?: (food: FoodCard, portion: Portion) => void;
}): React.ReactElement {
  const [portionsOpen, setPortionsOpen] = useState(false);
  const showPortions = onPickPortion !== undefined && food.portions.length > 0;
  return (
    // :active matches the wrapper while the inner pick button is pressed
    <div className="flex flex-col rounded-ui border border-line bg-card active:bg-pulse/5">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <button
          type="button"
          onClick={() => onPick(food)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{food.name}</p>
            <p className="truncate text-xs text-ink-soft">{subtitleOf(food) || 'in your foods'}</p>
            {food.sourceUrl && <CitationLink sourceUrl={food.sourceUrl} />}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <ProvenanceBadge provenance={food.provenance} nutrientCount={food.nutrientCount} />
            <span className="font-quant text-xs text-ink-soft">{kcalOf(food.per100g)}</span>
          </div>
        </button>
        {showPortions && onPickPortion !== undefined && (
          <PortionsToggle
            open={portionsOpen}
            onToggle={() => setPortionsOpen(!portionsOpen)}
            count={food.portions.length}
          />
        )}
        {onEdit && food.source === 'user' && (
          <button
            type="button"
            aria-label={`Edit ${food.name}`}
            onClick={() => onEdit(food)}
            className="shrink-0 rounded-ui p-1 text-base leading-none text-pulse-deep"
          >
            ✎
          </button>
        )}
        <button
          type="button"
          aria-label={food.isFavorite ? 'Remove favorite' : 'Add favorite'}
          onClick={() => onToggleFavorite(food.id, !food.isFavorite)}
          className={`shrink-0 rounded-ui p-1 text-lg leading-none ${
            food.isFavorite ? 'text-ember' : 'text-check'
          }`}
        >
          {food.isFavorite ? '★' : '☆'}
        </button>
      </div>
      {portionsOpen && onPickPortion !== undefined && (
        <PortionChips portions={food.portions} onPick={(p) => onPickPortion(food, p)} />
      )}
    </div>
  );
}

/** A live (uncached) search result row. The source badge is always visible —
 *  the tier decides the order, the badge keeps the provenance honest.
 *
 *  P12: `onPickPortion` turns on the "+ portions" affordance; without it the
 *  row is exactly the P11 row (no extra hook, so plain renders stay network-free). */
export function LiveFoodRow({
  food,
  sourceTag,
  onPick,
  onPickPortion,
}: {
  food: LiveFood;
  sourceTag: string;
  onPick: (food: LiveFood) => void;
  onPickPortion?: (food: LiveFood, portion: Portion) => void;
}): React.ReactElement {
  const [portionsOpen, setPortionsOpen] = useState(false);
  return (
    <div className="flex flex-col rounded-ui border border-dashed border-line bg-card">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => onPick(food)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left active:bg-pulse/5"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {food.name}
              {food.cached && (
                <span className="ml-2 text-xs text-pulse-deep">cached — still pickable</span>
              )}
              {food.bundled === true && (
                <span className="ml-2 text-xs text-pulse-deep">bundled — on-device</span>
              )}
            </p>
            <p className="truncate text-xs text-ink-soft">
              <span className="mr-1.5 rounded-ui border border-line bg-paper px-1 py-px text-[0.6rem] font-semibold tracking-wide text-ink-soft uppercase">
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
        {onPickPortion !== undefined && (
          <PortionsToggle
            open={portionsOpen}
            onToggle={() => setPortionsOpen(!portionsOpen)}
            count={null}
          />
        )}
      </div>
      {portionsOpen && onPickPortion !== undefined && (
        <LiveRowPortions food={food} onPick={(p) => onPickPortion(food, p)} />
      )}
    </div>
  );
}

/**
 * P14: a barcode answered by the offline GTIN pack. It carries a name, a brand,
 * kcal per serving and the serving description — nothing else, and never zeros
 * for macros a label did not state. Two explicit exits: a quick entry with the
 * known numbers, or continuing the live chain for full macros.
 */
export function PackFoodRow({
  hit,
  onQuickEntry,
  onFetchMacros,
}: {
  hit: PackBarcodeHit;
  onQuickEntry: () => void;
  onFetchMacros?: () => void;
}): React.ReactElement {
  return (
    <div className="flex flex-col rounded-ui border border-dashed border-line bg-card">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{hit.name}</p>
          <p className="truncate text-xs text-ink-soft">
            <span className="mr-1.5 rounded-ui border border-line bg-paper px-1 py-px text-[0.6rem] font-semibold tracking-wide text-ink-soft uppercase">
              USDA pack
            </span>
            {[hit.brand, hit.servingDescription]
              .filter((p) => p !== null && p.length > 0)
              .join(' · ')}
          </p>
        </div>
        <span className="shrink-0 font-quant text-xs text-ink-soft">
          {Math.round(hit.kcalPerServing)} kcal/serving
        </span>
      </div>
      <p className="px-3 pb-2 text-[0.7rem] text-ember">kcal only — no macro data</p>
      <div className="flex flex-wrap gap-1.5 px-3 pb-2.5">
        <button
          type="button"
          onClick={onQuickEntry}
          className="rounded-ui border border-line bg-paper px-2.5 py-1 text-xs text-pulse-deep active:bg-pulse/5"
        >
          quick entry with these kcal
        </button>
        {onFetchMacros !== undefined && (
          <button
            type="button"
            onClick={onFetchMacros}
            className="rounded-ui border border-line bg-paper px-2.5 py-1 text-xs text-ink-soft active:bg-pulse/5"
          >
            fetch full macros
          </button>
        )}
      </div>
    </div>
  );
}

export function SourceUnavailableNote({ reason }: { reason: string }): React.ReactElement {
  return (
    <p className="rounded-ui border border-ember/30 bg-ember-soft px-3 py-2 text-xs text-ink-soft">
      {reason} — cached, custom, and offline foods below still work.
    </p>
  );
}

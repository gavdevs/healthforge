import type { FoodCard, Per100gValuesInput, Portion } from '@healthforge/shared/schemas';
import {
  formatPortionLabel,
  formatWeightGrams,
  type MacroTotals,
  type Per100gValues,
  scalePer100g,
} from '@healthforge/shared/utils';
import { useState } from 'react';

import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';

/** zod's nullish fields include undefined; shared math wants number|null|absent. */
function toPer100g(input: Per100gValuesInput): Per100gValues {
  const out: Per100gValues = {};
  for (const key of [
    'kcal',
    'proteinG',
    'carbsG',
    'fatG',
    'fiberG',
    'sugarG',
    'sodiumMg',
  ] as const) {
    const v = input[key];
    if (v !== undefined) out[key] = v;
  }
  return out;
}

// Grams-first quantity entry (spec §2.3): grams is the default input, named
// portions are the secondary option, and the kcal/macro preview updates live
// from the food's per-100g values.

function fmt(n: number): string {
  return String(Math.round(n * 10) / 10);
}

export function QuantitySheet({
  food,
  mealType,
  date,
  initialPortionName,
  onLogged,
  onBack,
}: {
  food: FoodCard;
  mealType: string;
  date: string;
  /** P12: a portion picked from the search row arrives preselected */
  initialPortionName?: string;
  onLogged: (entry: { id: number }) => void;
  onBack: () => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const display = useUnitsDisplay();
  const logFood = trpc.diary.logFood.useMutation({
    onSuccess: (entry) => {
      void utils.diary.getDay.invalidate({ date });
      void utils.foods.recents.invalidate();
      onLogged(entry);
    },
  });

  const [gramsText, setGramsText] = useState('100');
  const portions: Portion[] = food.portions;
  const [portionIndex, setPortionIndex] = useState<number | null>(() => {
    if (initialPortionName === undefined) return null;
    const i = food.portions.findIndex((p) => p.name === initialPortionName);
    return i >= 0 ? i : null;
  });

  const grams = portionIndex !== null ? (portions[portionIndex]?.grams ?? 0) : Number(gramsText);
  const preview: MacroTotals = scalePer100g(
    toPer100g(food.per100g),
    Number.isFinite(grams) && grams > 0 ? grams : 0,
  );

  const portion: Portion | null = portionIndex !== null ? (portions[portionIndex] ?? null) : null;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <button type="button" onClick={onBack} className="text-sm text-pulse-deep">
          ← back to results
        </button>
        <h2 className="mt-1 font-display text-lg font-semibold leading-tight">{food.name}</h2>
        <p className="text-xs text-ink-soft">
          {[
            food.brand,
            food.provenance === 'lab'
              ? 'lab-analyzed'
              : food.provenance === 'label'
                ? 'label data'
                : 'your entry',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>

      <div className="flex gap-2">
        <label className="flex-1">
          <span className="text-xs font-medium text-ink-soft">grams</span>
          <input
            type="number"
            inputMode="decimal"
            min={1}
            max={100000}
            step="any"
            value={gramsText}
            disabled={portionIndex !== null}
            onChange={(e) => {
              setPortionIndex(null);
              setGramsText(e.target.value);
            }}
            className="mt-1 w-full rounded-xl border border-line bg-card px-3 py-2.5 font-quant text-lg focus:border-pulse focus:outline-none disabled:opacity-50"
          />
        </label>
      </div>

      {portions.length > 0 && (
        <div>
          <span className="text-xs font-medium text-ink-soft">or a named portion</span>
          <div className="mt-1 flex flex-wrap gap-2">
            {portions.map((p, i) => (
              <button
                key={p.name}
                type="button"
                onClick={() => setPortionIndex(i === portionIndex ? null : i)}
                className={`rounded-full border px-3 py-1.5 text-xs ${
                  i === portionIndex
                    ? 'border-pulse bg-pulse/10 text-pulse-deep'
                    : 'border-line bg-card text-ink-soft'
                }`}
              >
                {formatPortionLabel(p, display)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-line bg-paper p-3">
        <div className="flex items-baseline justify-between">
          <span className="text-xs text-ink-soft">
            {portion
              ? `${portion.name} — ${formatWeightGrams(portion.grams, display)}`
              : grams > 0
                ? formatWeightGrams(grams, display)
                : '—'}
          </span>
          <span className="text-xs text-ink-soft">
            {food.per100g.kcal != null ? `at ${Math.round(food.per100g.kcal)} kcal/100g` : ''}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-quant">
          <span className="text-lg font-semibold">{Math.round(preview.kcal)} kcal</span>
          <span className="text-sm text-ink-soft">P {fmt(preview.proteinG)}g</span>
          <span className="text-sm text-ink-soft">C {fmt(preview.carbsG)}g</span>
          <span className="text-sm text-ink-soft">F {fmt(preview.fatG)}g</span>
        </div>
      </div>

      {logFood.isError && <p className="text-xs text-rose">{logFood.error.message}</p>}

      <button
        type="button"
        disabled={!(grams > 0) || logFood.isPending}
        onClick={() => {
          const quantity =
            portion !== null
              ? { kind: 'portion' as const, portionName: portion.name }
              : { kind: 'grams' as const, grams };
          if (portion === null && !(grams > 0)) return;
          logFood.mutate({ date, mealType: mealType as 'breakfast', foodId: food.id, quantity });
        }}
        className="rounded-xl bg-pulse px-4 py-3 font-medium text-white disabled:opacity-40"
      >
        {logFood.isPending ? 'logging…' : `Log to ${mealType}`}
      </button>
    </div>
  );
}

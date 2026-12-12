import type { FoodCard, Portion } from '@healthforge/shared/schemas';
import { useState } from 'react';

import { trpc } from '../lib/trpc';
import {
  citationFromSourceUrl,
  type NumState,
  numStateFromEditing,
  parseNum,
  sourceUrlFromEditing,
} from './customFoodFormState';

// Custom foods (FR-3): label-entry foods with named portions — save a
// restaurant meal once, log it forever. Also used for editing existing
// user-source foods.

function Per100Field({
  label,
  value,
  onChange,
  unit,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  unit: string;
}): React.ReactElement {
  return (
    <label className="flex items-center gap-2 rounded-ui border border-line bg-card px-3 py-2">
      <span className="w-20 shrink-0 text-xs font-medium text-ink-soft">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full bg-transparent text-right font-quant focus:outline-none"
      />
      <span className="shrink-0 text-xs text-ink-soft">{unit}</span>
    </label>
  );
}

export function CustomFoodForm({
  date,
  mealType,
  editing,
  onSaved,
  onBack,
}: {
  date: string;
  mealType: string;
  /** when set, edits this user-source food instead of creating */
  editing?: FoodCard | undefined;
  onSaved: (food: FoodCard) => void;
  onBack: () => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const create = trpc.foods.createCustom.useMutation();
  const update = trpc.foods.updateCustom.useMutation();

  const [name, setName] = useState(editing?.name ?? '');
  const [brand, setBrand] = useState(editing?.brand ?? '');
  const [sourceUrl, setSourceUrl] = useState(sourceUrlFromEditing(editing));
  // every numeric field initializes from the food being edited — the
  // saved edit must preserve fiber/sugar/sodium, not null them
  const [per100, setPer100] = useState<NumState>(numStateFromEditing(editing));
  const [portions, setPortions] = useState<Array<{ id: string; name: string; grams: string }>>(
    (editing?.portions ?? []).map((p) => ({
      id: crypto.randomUUID(),
      name: p.name,
      grams: String(p.grams),
    })),
  );

  const valid = name.trim().length > 0 && parseNum(per100.kcal) !== undefined;

  const payload = () => ({
    name: name.trim(),
    brand: brand.trim() === '' ? undefined : brand.trim(),
    ...citationFromSourceUrl(sourceUrl),
    per100g: {
      kcal: parseNum(per100.kcal),
      proteinG: parseNum(per100.proteinG),
      carbsG: parseNum(per100.carbsG),
      fatG: parseNum(per100.fatG),
      fiberG: parseNum(per100.fiberG),
      sugarG: parseNum(per100.sugarG),
      sodiumMg: parseNum(per100.sodiumMg),
    },
    portions: portions
      .filter((p) => p.name.trim() !== '' && Number(p.grams) > 0)
      .map((p): Portion => ({ name: p.name.trim(), grams: Number(p.grams) })),
  });

  const save = (): void => {
    if (!valid) return;
    const onDone = (food: FoodCard): void => {
      void utils.foods.searchLocal.invalidate();
      // an edit changes what the cached lists show — refresh them too
      void utils.foods.recents.invalidate();
      void utils.foods.favorites.invalidate();
      onSaved(food);
    };
    if (editing) {
      update.mutate({ id: editing.id, ...payload() }, { onSuccess: onDone });
    } else {
      create.mutate(payload(), { onSuccess: onDone });
    }
    void date; // the food lands in the diary via the quantity sheet that follows
    void mealType;
  };

  const saving = create.isPending || update.isPending;
  const error = create.error ?? update.error;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <button type="button" onClick={onBack} className="text-sm text-pulse-deep">
          ← back
        </button>
        <h2 className="mt-1 font-display text-lg font-semibold">
          {editing ? 'Edit custom food' : 'New custom food'}
        </h2>
        <p className="text-xs text-ink-soft">
          Label-entry per-100g values — from the label you're reading.
        </p>
      </div>

      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Food name (e.g. Thai green curry, restaurant)"
        maxLength={200}
        className="w-full rounded-ui border border-line bg-card px-3 py-2.5 text-sm focus:border-pulse focus:outline-none"
      />
      <input
        type="text"
        value={brand}
        onChange={(e) => setBrand(e.target.value)}
        placeholder="Brand (optional)"
        maxLength={120}
        className="w-full rounded-ui border border-line bg-card px-3 py-2.5 text-sm focus:border-pulse focus:outline-none"
      />
      <input
        type="url"
        value={sourceUrl}
        onChange={(e) => setSourceUrl(e.target.value)}
        placeholder="Source URL (the vendor's nutrition page, optional)"
        maxLength={500}
        className="w-full rounded-ui border border-line bg-card px-3 py-2.5 text-sm focus:border-pulse focus:outline-none"
      />

      <p className="text-xs font-medium text-ink-soft">per 100 g</p>
      <div className="grid gap-2">
        <Per100Field
          label="kcal"
          value={per100.kcal}
          onChange={(v) => setPer100({ ...per100, kcal: v })}
          unit="kcal"
        />
        <Per100Field
          label="protein"
          value={per100.proteinG}
          onChange={(v) => setPer100({ ...per100, proteinG: v })}
          unit="g"
        />
        <Per100Field
          label="carbs"
          value={per100.carbsG}
          onChange={(v) => setPer100({ ...per100, carbsG: v })}
          unit="g"
        />
        <Per100Field
          label="fat"
          value={per100.fatG}
          onChange={(v) => setPer100({ ...per100, fatG: v })}
          unit="g"
        />
        <Per100Field
          label="fiber"
          value={per100.fiberG}
          onChange={(v) => setPer100({ ...per100, fiberG: v })}
          unit="g"
        />
        <Per100Field
          label="sugar"
          value={per100.sugarG}
          onChange={(v) => setPer100({ ...per100, sugarG: v })}
          unit="g"
        />
        <Per100Field
          label="sodium"
          value={per100.sodiumMg}
          onChange={(v) => setPer100({ ...per100, sodiumMg: v })}
          unit="mg"
        />
      </div>

      <p className="text-xs font-medium text-ink-soft">named portions (optional)</p>
      {portions.map((p) => (
        <div key={p.id} className="flex gap-2">
          <input
            type="text"
            value={p.name}
            placeholder="1 bowl"
            onChange={(e) =>
              setPortions(portions.map((q) => (q.id === p.id ? { ...q, name: e.target.value } : q)))
            }
            className="flex-1 rounded-ui border border-line bg-card px-3 py-2 text-sm focus:border-pulse focus:outline-none"
          />
          <input
            type="number"
            inputMode="decimal"
            min={0}
            placeholder="g"
            value={p.grams}
            onChange={(e) =>
              setPortions(
                portions.map((q) => (q.id === p.id ? { ...q, grams: e.target.value } : q)),
              )
            }
            className="w-24 rounded-ui border border-line bg-card px-3 py-2 text-right font-quant text-sm focus:border-pulse focus:outline-none"
          />
          <button
            type="button"
            aria-label="Remove portion"
            onClick={() => setPortions(portions.filter((q) => q.id !== p.id))}
            className="rounded-ui border border-line px-3 text-ink-soft"
          >
            ✕
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => setPortions([...portions, { id: crypto.randomUUID(), name: '', grams: '' }])}
        className="self-start rounded-ui border border-dashed border-line px-3 py-1.5 text-xs text-ink-soft"
      >
        + add portion
      </button>

      {error && <p className="text-xs text-rose">{error.message}</p>}

      <button
        type="button"
        disabled={!valid || saving}
        onClick={save}
        className="rounded-ui bg-pulse px-4 py-3 font-medium text-white disabled:opacity-40"
      >
        {saving ? 'saving…' : editing ? 'Save changes' : 'Save & log it'}
      </button>
    </div>
  );
}

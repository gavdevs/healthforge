import { useState } from 'react';

import { trpc } from '../lib/trpc';

// Quick-add (FR-1): kcal + macros only, no food behind the entry — the
// restaurant-meal case.

function NumField({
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
    <label className="flex items-center gap-2 rounded-xl border border-line bg-card px-3 py-2">
      <span className="w-16 shrink-0 text-xs font-medium text-ink-soft">{label}</span>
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

export function QuickAddForm({
  date,
  mealType,
  onLogged,
  onBack,
  initialName,
  initialKcal,
}: {
  date: string;
  mealType: string;
  onLogged: () => void;
  onBack: () => void;
  /** P14: a kcal-only pack answer prefills the numbers it actually carries */
  initialName?: string;
  initialKcal?: number;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const logQuickAdd = trpc.diary.logQuickAdd.useMutation({
    onSuccess: () => {
      void utils.diary.getDay.invalidate({ date });
      void utils.coverage.invalidate();
      onLogged();
    },
  });

  const [name, setName] = useState(initialName ?? 'Quick add');
  const [kcal, setKcal] = useState(initialKcal === undefined ? '' : String(initialKcal));
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');

  const kcalNum = Number(kcal);
  const valid = Number.isFinite(kcalNum) && kcalNum > 0;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <button type="button" onClick={onBack} className="text-sm text-pulse-deep">
          ← back
        </button>
        <h2 className="mt-1 font-display text-lg font-semibold">Quick add to {mealType}</h2>
        <p className="text-xs text-ink-soft">
          kcal and macros only — for the meal you can't weigh.
          {initialKcal !== undefined && ' Leave a macro empty unless the label stated it.'}
        </p>
      </div>

      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="What was it?"
        maxLength={120}
        className="w-full rounded-xl border border-line bg-card px-3 py-2.5 text-sm focus:border-pulse focus:outline-none"
      />
      <NumField label="kcal" value={kcal} onChange={setKcal} unit="kcal" />
      <NumField label="protein" value={protein} onChange={setProtein} unit="g" />
      <NumField label="carbs" value={carbs} onChange={setCarbs} unit="g" />
      <NumField label="fat" value={fat} onChange={setFat} unit="g" />

      {logQuickAdd.isError && <p className="text-xs text-rose">{logQuickAdd.error.message}</p>}

      <button
        type="button"
        disabled={!valid || logQuickAdd.isPending}
        onClick={() =>
          logQuickAdd.mutate({
            date,
            mealType: mealType as 'breakfast',
            name: name.trim() || 'Quick add',
            kcal: kcalNum,
            proteinG: protein.trim() === '' ? undefined : Number(protein),
            carbsG: carbs.trim() === '' ? undefined : Number(carbs),
            fatG: fat.trim() === '' ? undefined : Number(fat),
          })
        }
        className="rounded-xl bg-pulse px-4 py-3 font-medium text-white disabled:opacity-40"
      >
        {logQuickAdd.isPending ? 'adding…' : 'Add entry'}
      </button>
    </div>
  );
}

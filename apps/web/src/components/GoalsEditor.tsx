import type { Goals } from '@healthforge/shared/schemas';
import { useState } from 'react';

import { trpc } from '../lib/trpc';

// The settings-level goal (FR-1): kcal + macro targets the day view measures
// against. The Coach-pushed plan lifecycle is P2 — until then this is the bar.

export function GoalsEditor({
  goals,
  onSaved,
}: {
  goals: Goals;
  onSaved: () => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const setGoals = trpc.settings.setGoals.useMutation({
    onSuccess: () => {
      void utils.diary.getDay.invalidate();
      void utils.settings.getGoals.invalidate();
      onSaved();
    },
  });

  const [kcal, setKcal] = useState(goals.kcal != null ? String(goals.kcal) : '');
  const [protein, setProtein] = useState(goals.proteinG != null ? String(goals.proteinG) : '');
  const [carbs, setCarbs] = useState(goals.carbsG != null ? String(goals.carbsG) : '');
  const [fat, setFat] = useState(goals.fatG != null ? String(goals.fatG) : '');

  const num = (v: string, minimum: number): number | undefined => {
    const n = Number(v);
    return v.trim() !== '' && Number.isFinite(n) && n >= minimum ? n : undefined;
  };

  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-display text-lg font-semibold">Daily goals</h2>
      <p className="-mt-2 text-xs text-ink-soft">
        These targets apply when no nutrition plan covers the date.
      </p>
      {[
        { label: 'kcal', value: kcal, set: setKcal, unit: 'kcal' },
        { label: 'protein', value: protein, set: setProtein, unit: 'g' },
        { label: 'carbs', value: carbs, set: setCarbs, unit: 'g' },
        { label: 'fat', value: fat, set: setFat, unit: 'g' },
      ].map((f) => (
        <label
          key={f.label}
          className="flex items-center gap-2 rounded-ui border border-line bg-card px-3 py-2"
        >
          <span className="w-16 shrink-0 text-xs font-medium text-ink-soft">{f.label}</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={f.value}
            onChange={(e) => f.set(e.target.value)}
            className="w-full bg-transparent text-right font-quant focus:outline-none"
          />
          <span className="shrink-0 text-xs text-ink-soft">{f.unit}</span>
        </label>
      ))}
      {setGoals.isError && <p className="text-xs text-rose">{setGoals.error.message}</p>}
      <button
        type="button"
        disabled={setGoals.isPending}
        onClick={() =>
          setGoals.mutate({
            kcal: num(kcal, Number.MIN_VALUE),
            proteinG: num(protein, 0),
            carbsG: num(carbs, 0),
            fatG: num(fat, 0),
          })
        }
        className="rounded-ui bg-pulse px-4 py-3 font-medium text-white disabled:opacity-40"
      >
        {setGoals.isPending ? 'saving…' : 'Save goals'}
      </button>
    </div>
  );
}

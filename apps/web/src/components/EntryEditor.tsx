import type { MealType } from '@healthforge/shared/schemas';
import { MEAL_TYPES } from '@healthforge/shared/schemas';
import { useState } from 'react';

import { trpc } from '../lib/trpc';

export function EntryEditor({
  entry,
  date,
  onDeleted,
}: {
  entry: {
    id: number;
    mealType: MealType;
    quantityKind: 'grams' | 'portion' | 'quick';
    grams: number | null;
    portionName: string | null;
  };
  date: string;
  onDeleted: () => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const invalidate = async (refetchType: 'active' | 'none'): Promise<void> => {
    await Promise.all([
      utils.diary.getDay.invalidate({ date }),
      utils.diary.getEntry.invalidate({ date, id: entry.id }, { refetchType }),
      utils.coverage.day.invalidate({ date }),
      utils.coverage.week.invalidate(),
    ]);
  };

  const update = trpc.diary.updateEntry.useMutation({ onSuccess: () => invalidate('active') });
  const remove = trpc.diary.deleteEntry.useMutation({ onSuccess: () => invalidate('none') });

  const [gramsText, setGramsText] = useState(entry.grams != null ? String(entry.grams) : '');

  const isQuick = entry.quantityKind === 'quick';
  const pending = update.isPending || remove.isPending;

  return (
    <fieldset disabled={pending} aria-label="Edit logged entry" className="flex flex-col gap-3">
      <div>
        <p className="text-xs text-ink-soft">
          {isQuick
            ? 'quick entry — kcal/macros captured directly'
            : entry.portionName != null
              ? `logged as ${entry.portionName}`
              : 'grams entry'}
        </p>
      </div>

      {!isQuick && (
        <label className="flex items-center gap-2 rounded-xl border border-line bg-card px-3 py-2">
          <span className="w-16 shrink-0 text-xs font-medium text-ink-soft">grams</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            max={100_000}
            step="any"
            value={gramsText}
            onChange={(e) => setGramsText(e.target.value)}
            className="w-full bg-transparent text-right font-quant focus:outline-none"
          />
          <span className="shrink-0 text-xs text-ink-soft">g</span>
        </label>
      )}

      <div>
        <span className="text-xs font-medium text-ink-soft">occasion</span>
        <div className="mt-1 flex flex-wrap gap-2">
          {MEAL_TYPES.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={m === entry.mealType}
              onClick={() => update.mutate({ id: entry.id, mealType: m })}
              className={`rounded-full border px-3 py-1.5 text-xs ${
                m === entry.mealType
                  ? 'border-pulse bg-pulse/10 text-pulse-deep'
                  : 'border-line bg-card text-ink-soft'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {update.isError && (
        <p role="alert" className="text-xs text-rose">
          {update.error.message}
        </p>
      )}
      {remove.isError && (
        <p role="alert" className="text-xs text-rose">
          {remove.error.message}
        </p>
      )}
      {pending && (
        <p role="status" className="text-xs text-ink-soft">
          Saving…
        </p>
      )}

      <div className="flex gap-2">
        {!isQuick && (
          <button
            type="button"
            disabled={!(Number(gramsText) > 0 && Number(gramsText) <= 100_000)}
            onClick={() =>
              update.mutate({
                id: entry.id,
                quantity: { kind: 'grams', grams: Number(gramsText) },
              })
            }
            className="flex-1 rounded-xl bg-pulse px-4 py-3 font-medium text-white disabled:opacity-40"
          >
            Update grams
          </button>
        )}
        <button
          type="button"
          onClick={() => remove.mutate({ id: entry.id }, { onSuccess: onDeleted })}
          className="rounded-xl border border-rose/50 px-4 py-3 font-medium text-rose disabled:opacity-40"
        >
          Delete
        </button>
      </div>
    </fieldset>
  );
}

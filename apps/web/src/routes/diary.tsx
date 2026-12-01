import { MEAL_TYPES, type MealType, type UnitsDisplay } from '@healthforge/shared/schemas';
import { formatWeightGrams } from '@healthforge/shared/utils';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { CoveragePanel } from '../components/CoveragePanel';
import { EntryEditSheet } from '../components/EntryEditSheet';
import { FoodSearchSheet, SheetFrame } from '../components/FoodSearchSheet';
import { GoalsEditor } from '../components/GoalsEditor';
import { MicroPanel } from '../components/MicroPanel';
import { ProvenanceBadge } from '../components/ProvenanceBadge';
import { FastCard, WaterCard } from '../components/TrackerCards';
import { addDaysKey, formatDateLabel, isValidDateKey, localToday } from '../lib/dates';
import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';

// The food diary (FR-1): a day divided into meal occasions, grams-first
// entries, live totals against the settings-level goal, copy-day/meal,
// quick-add, and the micronutrient day panel.

interface DiarySearch {
  date?: string;
}

export const Route = createFileRoute('/diary')({
  validateSearch: (search: Record<string, unknown>): DiarySearch => {
    const date =
      typeof search.date === 'string' && isValidDateKey(search.date) ? search.date : undefined;
    if (date !== undefined) return { date };
    return {};
  },
  component: DiaryPage,
});

function MacroBar({
  label,
  value,
  goal,
  unit,
}: {
  label: string;
  value: number;
  goal?: number | null;
  unit: string;
}): React.ReactElement {
  const pct = goal && goal > 0 ? Math.min(100, (value / goal) * 100) : null;
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-1">
        <span className="text-[0.65rem] font-medium tracking-wide text-ink-soft uppercase">
          {label}
        </span>
        <span className="font-quant text-[0.7rem]">
          {Math.round(value)}
          {goal != null && goal > 0 && <span className="text-ink-soft">/{Math.round(goal)}</span>}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
        <div
          className={`h-full rounded-full ${pct != null && pct >= 100 ? 'bg-ember' : 'bg-pulse'}`}
          style={pct != null ? { width: `${pct}%` } : { width: '0%' }}
          aria-hidden
        />
      </div>
      <span className="sr-only">{`${label}: ${Math.round(value)} of ${goal ?? '—'} ${unit}`}</span>
    </div>
  );
}

function quantityText(
  entry: {
    quantityKind: string;
    grams: number | null;
    portionName: string | null;
  },
  display: UnitsDisplay,
): string {
  if (entry.quantityKind === 'quick') return 'quick add';
  if (entry.portionName != null && entry.grams != null)
    return `${entry.portionName} · ${formatWeightGrams(entry.grams, display)}`;
  if (entry.grams != null) return formatWeightGrams(entry.grams, display);
  return '—';
}

function DiaryPage(): React.ReactElement {
  const date = Route.useSearch().date ?? localToday();
  const utils = trpc.useUtils();
  const display = useUnitsDisplay();

  const day = trpc.diary.getDay.useQuery({ date });
  const copyDay = trpc.diary.copyDay.useMutation({
    onSuccess: () => utils.diary.getDay.invalidate({ date }),
  });
  const copyMeal = trpc.diary.copyMeal.useMutation({
    onSuccess: () => utils.diary.getDay.invalidate({ date }),
  });

  const [addSheet, setAddSheet] = useState<MealType | null>(null);
  const [editEntry, setEditEntry] = useState<number | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);

  const totals = day.data?.totals;
  const goals = day.data?.goals;

  return (
    <div className="px-5 pt-6 pb-4">
      {/* date nav */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Link
            to="/diary"
            search={{ date: addDaysKey(date, -1) }}
            aria-label="Previous day"
            className="rounded-full border border-line px-2.5 py-1 text-sm text-ink-soft"
          >
            ←
          </Link>
          <h1 className="px-1 font-display text-xl font-semibold">{formatDateLabel(date)}</h1>
          <Link
            to="/diary"
            search={{ date: addDaysKey(date, 1) }}
            aria-label="Next day"
            className="rounded-full border border-line px-2.5 py-1 text-sm text-ink-soft"
          >
            →
          </Link>
        </div>
        <div className="flex items-center gap-2 text-xs">
          {date !== localToday() && (
            <Link to="/diary" className="rounded-full border border-line px-3 py-1.5 text-ink-soft">
              today
            </Link>
          )}
          <button
            type="button"
            onClick={() => copyDay.mutate({ fromDate: addDaysKey(date, -1), toDate: date })}
            disabled={copyDay.isPending}
            className="rounded-full border border-line px-3 py-1.5 text-ink-soft disabled:opacity-40"
            title="Copy yesterday's entries into this day"
          >
            copy yesterday
          </button>
        </div>
      </div>

      {/* totals vs goals — the active plan's targets when one covers the day
          (FR-8), else the settings-level goals */}
      <button
        type="button"
        onClick={() => setGoalsOpen(true)}
        className="mt-4 block w-full rounded-2xl border border-line bg-card p-4 text-left"
      >
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">today</span>
          <span className="text-[0.65rem] text-ink-soft">
            {day.data?.goalSource === 'plan'
              ? `plan: ${day.data.planName} · tap for fallback goals`
              : 'tap to set goals'}
          </span>
        </div>
        <div className="mt-1 flex items-baseline gap-2">
          <span className="font-quant text-3xl font-semibold">{Math.round(totals?.kcal ?? 0)}</span>
          <span className="text-sm text-ink-soft">
            {goals?.kcal != null ? `of ${Math.round(goals.kcal)} kcal` : 'kcal logged'}
          </span>
        </div>
        <div className="mt-3 flex gap-3">
          <MacroBar
            label="protein"
            value={totals?.proteinG ?? 0}
            goal={goals?.proteinG ?? null}
            unit="g"
          />
          <MacroBar
            label="carbs"
            value={totals?.carbsG ?? 0}
            goal={goals?.carbsG ?? null}
            unit="g"
          />
          <MacroBar label="fat" value={totals?.fatG ?? 0} goal={goals?.fatG ?? null} unit="g" />
        </div>
      </button>

      {/* the P6 small trackers — one tap each from the dashboard (FR-6/FR-7) */}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <WaterCard date={date} />
        <FastCard />
      </div>

      {/* occasions */}
      <div className="mt-4 flex flex-col gap-4">
        {MEAL_TYPES.map((mealType) => {
          const entries = day.data?.meals[mealType] ?? [];
          const mealTotals = day.data?.mealTotals[mealType];
          return (
            <section key={mealType}>
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold capitalize">
                  {mealType}
                  <span className="ml-2 font-quant text-xs font-normal text-ink-soft">
                    {Math.round(mealTotals?.kcal ?? 0)} kcal
                  </span>
                </h2>
                <button
                  type="button"
                  onClick={() => setAddSheet(mealType)}
                  aria-label={`Add food to ${mealType}`}
                  className="rounded-full bg-pulse px-3.5 py-1.5 text-sm font-medium text-white"
                >
                  +
                </button>
              </div>

              {entries.length === 0 ? (
                <p className="mt-2 rounded-xl border border-dashed border-line px-3 py-3 text-center text-xs text-ink-soft">
                  nothing logged
                </p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {entries.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => setEditEntry(entry.id)}
                        className="flex w-full items-center gap-3 rounded-xl border border-line bg-card px-3 py-2.5 text-left active:bg-pulse/5"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{entry.name}</p>
                          <p className="truncate text-xs text-ink-soft">
                            {quantityText(entry, display)}
                            {entry.brand != null && ` · ${entry.brand}`}
                          </p>
                        </div>
                        <ProvenanceBadge
                          provenance={entry.provenance}
                          nutrientCount={entry.nutrientCount}
                        />
                        <div className="shrink-0 text-right">
                          <p className="font-quant text-sm font-semibold">
                            {Math.round(entry.kcal)}
                          </p>
                          <p className="font-quant text-[0.65rem] text-ink-soft">
                            P{Math.round(entry.proteinG)} C{Math.round(entry.carbsG)} F
                            {Math.round(entry.fatG)}
                          </p>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {entries.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    copyMeal.mutate({ fromDate: date, mealType, toDate: addDaysKey(date, 1) })
                  }
                  disabled={copyMeal.isPending}
                  className="mt-1.5 text-[0.7rem] text-ink-soft underline decoration-dotted disabled:opacity-40"
                >
                  copy this meal → tomorrow
                </button>
              )}
            </section>
          );
        })}
      </div>

      {/* micronutrient day panel + the P6 coverage view (§2.6) */}
      <div className="mt-5 space-y-3">
        {day.data && <MicroPanel micros={day.data.microTotals} />}
        {day.data && <CoveragePanel date={date} />}
      </div>

      {/* sheets */}
      {addSheet !== null && (
        <FoodSearchSheet
          date={date}
          mealType={addSheet}
          onDone={() => {
            setAddSheet(null);
            void utils.diary.getDay.invalidate({ date });
          }}
        />
      )}

      {editEntry !== null &&
        day.data &&
        (() => {
          const entry = MEAL_TYPES.flatMap((m) => day.data?.meals[m] ?? []).find(
            (e) => e.id === editEntry,
          );
          if (!entry) return null;
          return (
            <EntryEditSheet
              entry={entry}
              date={date}
              onClose={() => {
                setEditEntry(null);
                void utils.diary.getDay.invalidate({ date });
              }}
            />
          );
        })()}

      {goalsOpen && (
        <SheetFrame title="Daily goals" onClose={() => setGoalsOpen(false)}>
          <GoalsEditor goals={goals ?? {}} onSaved={() => setGoalsOpen(false)} />
        </SheetFrame>
      )}
    </div>
  );
}

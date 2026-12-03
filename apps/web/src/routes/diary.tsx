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
import {
  CarbBreakdown,
  formatAmount,
  type NutritionRead,
  partialCoverage,
  reportedAmount,
  TargetLine,
} from '../components/TargetLine';
import { FastCard, WaterCard } from '../components/TrackerCards';
import { addDaysKey, isValidDateKey, localToday } from '../lib/dates';
import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';

const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});
const shareFormat = new Intl.NumberFormat(undefined, { style: 'percent' });

const MEAL_LABEL: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};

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

function macroSummary(read: NutritionRead | undefined): string {
  const fields = [
    ['proteinG', 'protein'],
    ['carbsG', 'carbs'],
    ['fiberG', 'fiber'],
    ['fatG', 'fat'],
  ] as const;
  return fields
    .map(([key, label]) => {
      const coverage = partialCoverage(read, key);
      return `${formatAmount(reportedAmount(read, key), 'g')} ${label}${coverage ? ` (${coverage})` : ''}`;
    })
    .join(' · ');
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
  return <DiaryDay key={date} date={date} />;
}

function DiaryDay({ date }: { date: string }): React.ReactElement {
  const utils = trpc.useUtils();
  const display = useUnitsDisplay();
  const tomorrow = addDaysKey(date, 1);
  const day = trpc.diary.getDay.useQuery({ date });
  const [addSheet, setAddSheet] = useState<MealType | null>(null);
  const [editEntry, setEditEntry] = useState<number | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [selected, setSelected] = useState<MealType | null>(null);

  const usingPlan = day.data?.goalSource === 'plan';
  const settings = trpc.settings.getGoals.useQuery(undefined, { enabled: goalsOpen && usingPlan });
  const invalidateCoverage = (changedDate: string): void => {
    void utils.coverage.day.invalidate({ date: changedDate });
    void utils.coverage.week.invalidate();
  };
  const invalidateDay = (changedDate: string): void => {
    void utils.diary.getDay.invalidate({ date: changedDate });
    invalidateCoverage(changedDate);
  };
  const copyDay = trpc.diary.copyDay.useMutation({ onSuccess: () => invalidateDay(date) });
  const copyMeal = trpc.diary.copyMeal.useMutation({ onSuccess: () => invalidateDay(tomorrow) });

  const mealRead = (meal: MealType): NutritionRead | undefined =>
    day.data && {
      entryCount: day.data.meals[meal].length,
      reportedTotals: day.data.mealReportedTotals?.[meal],
      carbDetails: day.data.mealCarbDetails?.[meal],
      knownNutrition: day.data.mealKnownNutrition?.[meal],
    };
  const activeMeal = selected === null ? undefined : mealRead(selected);
  const activeLabel = selected === null ? undefined : MEAL_LABEL[selected];
  const activeEntries = selected === null ? undefined : day.data?.meals[selected];
  const mealCalories = reportedAmount(activeMeal, 'kcal');
  const dayCalories = reportedAmount(day.data, 'kcal');
  const entryToEdit =
    editEntry === null
      ? undefined
      : MEAL_TYPES.flatMap((meal) => day.data?.meals[meal] ?? []).find(
          (entry) => entry.id === editEntry,
        );

  return (
    <div className="target-dashboard">
      <div className="target-intro">
        <div>
          <h1>Daily nutrition</h1>
          <p>What you logged against your daily targets.</p>
        </div>
        <div className="target-calendar">
          <time dateTime={date}>{dateFormat.format(new Date(`${date}T00:00:00`))}</time>
          <div className="target-actions">
            <Link
              to="/diary"
              search={{ date: addDaysKey(date, -1) }}
              aria-label="Previous day"
              className="target-button"
            >
              ←
            </Link>
            {date !== localToday() && (
              <Link to="/diary" className="target-button">
                Today
              </Link>
            )}
            <Link
              to="/diary"
              search={{ date: tomorrow }}
              aria-label="Next day"
              className="target-button"
            >
              →
            </Link>
            <button
              type="button"
              onClick={() => copyDay.mutate({ fromDate: addDaysKey(date, -1), toDate: date })}
              disabled={copyDay.isPending}
              className="target-button"
            >
              Copy yesterday
            </button>
          </div>
          {copyDay.isError && <p role="alert">{copyDay.error.message}</p>}
          {copyDay.isSuccess && <p role="status">Yesterday’s entries copied.</p>}
        </div>
      </div>

      {!day.data && (
        <p className="target-query-status" role={day.isError ? 'alert' : 'status'}>
          {day.isError ? 'Could not load the diary.' : 'Loading diary…'}
        </p>
      )}

      <div className="target-board">
        <section className="target-plot" aria-labelledby="target-line-title">
          <div className="target-plot-head">
            <h2 id="target-line-title">The target line</h2>
            <div className="target-legend" aria-hidden="true">
              <span>
                <i />
                Logged
              </span>
              <span>
                <i />
                Target
              </span>
              <span>
                <i />
                Meal trace
              </span>
            </div>
          </div>
          <TargetLine day={day.data} goals={day.data?.goals} meal={activeMeal} />
          <CarbBreakdown read={day.data} label="Day carbs" />
          <div className="target-selection">
            <p role="status" data-active={activeMeal !== undefined || undefined}>
              {activeLabel && activeMeal
                ? `${activeLabel} trace · ${mealCalories == null ? 'calories not reported' : formatAmount(mealCalories, 'kcal')}${
                    mealCalories != null && dayCalories != null && dayCalories > 0
                      ? ` · ${shareFormat.format(mealCalories / dayCalories)} of logged calories`
                      : ''
                  }`
                : 'Day view · No meal selected'}
            </p>
          </div>
          <div className="target-goals">
            {usingPlan && <span>Plan targets: {day.data?.planName}</span>}
            <button
              type="button"
              className="target-button"
              onClick={() => setGoalsOpen(true)}
              disabled={!day.data}
            >
              {usingPlan ? 'Edit fallback goals' : 'Edit daily goals'}
            </button>
          </div>
        </section>

        <section className="target-meals" aria-labelledby="target-meals-title">
          <h2 id="target-meals-title">Meal log</h2>
          <p>Select a meal to trace it against the day.</p>
          <div>
            {MEAL_TYPES.map((meal) => {
              const read = mealRead(meal);
              return (
                <div
                  key={meal}
                  className="target-meal-row"
                  data-selected={selected === meal || undefined}
                >
                  <button
                    type="button"
                    id={`trace-${meal}`}
                    className="target-meal"
                    aria-label={MEAL_LABEL[meal]}
                    aria-describedby={`trace-${meal}-energy trace-${meal}-macros`}
                    aria-pressed={selected === meal}
                    aria-controls="target-line-chart target-meal-foods"
                    disabled={!read}
                    onClick={() => setSelected(selected === meal ? null : meal)}
                  >
                    <strong>{MEAL_LABEL[meal]}</strong>
                    <span id={`trace-${meal}-energy`}>
                      {formatAmount(reportedAmount(read, 'kcal'), 'kcal')}
                    </span>
                    <small id={`trace-${meal}-macros`}>
                      {read?.entryCount === 0 ? 'Nothing logged' : macroSummary(read)}
                    </small>
                  </button>
                  <button
                    type="button"
                    className="target-meal-add"
                    aria-label={`Add food to ${meal}`}
                    onClick={() => setAddSheet(meal)}
                  >
                    +
                  </button>
                </div>
              );
            })}
          </div>
          <div className="target-foods" id="target-meal-foods">
            {activeEntries && activeLabel ? (
              <>
                <div className="target-foods-head">
                  <h3>{activeLabel} foods</h3>
                  <button
                    type="button"
                    className="target-button"
                    onClick={() => {
                      if (selected !== null) document.getElementById(`trace-${selected}`)?.focus();
                      setSelected(null);
                    }}
                  >
                    Clear meal trace
                  </button>
                </div>
                {activeEntries.length === 0 ? (
                  <p>Nothing logged for this meal.</p>
                ) : (
                  <ul>
                    {activeEntries.map((entry) => {
                      const nutrition = {
                        entryCount: 1,
                        reportedTotals: entry.reportedTotals,
                        carbDetails: entry.carbDetails,
                      };
                      return (
                        <li key={entry.id}>
                          <button
                            type="button"
                            onClick={() => setEditEntry(entry.id)}
                            className="target-food"
                          >
                            <strong>{entry.name}</strong>
                            <span>{formatAmount(reportedAmount(nutrition, 'kcal'), 'kcal')}</span>
                            <small>
                              {quantityText(entry, display)}
                              {entry.brand && ` · ${entry.brand}`}
                            </small>
                            <small>{macroSummary(nutrition)}</small>
                            <ProvenanceBadge
                              provenance={entry.provenance}
                              nutrientCount={entry.nutrientCount}
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <CarbBreakdown key={selected} read={activeMeal} label={`${activeLabel} carbs`} />
                {activeEntries.length > 0 && selected !== null && (
                  <button
                    type="button"
                    onClick={() =>
                      copyMeal.mutate({ fromDate: date, mealType: selected, toDate: tomorrow })
                    }
                    disabled={copyMeal.isPending}
                    className="target-button"
                  >
                    Copy this meal → tomorrow
                  </button>
                )}
                {copyMeal.variables?.mealType === selected && copyMeal.isError && (
                  <p role="alert">{copyMeal.error.message}</p>
                )}
                {copyMeal.variables?.mealType === selected && copyMeal.isSuccess && (
                  <p role="status">Meal copied to tomorrow.</p>
                )}
              </>
            ) : (
              <p>No meal selected. Select a meal to see its foods and portions.</p>
            )}
          </div>
        </section>
      </div>

      <CoveragePanel date={date} />

      <div className="target-trackers">
        <WaterCard date={date} />
        <FastCard />
      </div>
      {day.data && <MicroPanel micros={day.data.microTotals} />}

      {addSheet !== null && (
        <FoodSearchSheet
          date={date}
          mealType={addSheet}
          onDone={(logged) => {
            if (logged) {
              setSelected(addSheet);
              invalidateCoverage(date);
            }
            setAddSheet(null);
          }}
        />
      )}

      {entryToEdit && (
        <EntryEditSheet entry={entryToEdit} date={date} onClose={() => setEditEntry(null)} />
      )}

      {goalsOpen && (
        <SheetFrame title="Daily goals" onClose={() => setGoalsOpen(false)}>
          {usingPlan && !settings.data ? (
            <p role={settings.isError ? 'alert' : 'status'}>
              {settings.isError ? 'Could not load fallback goals.' : 'Loading fallback goals…'}
            </p>
          ) : (
            <GoalsEditor
              goals={(usingPlan ? settings.data : day.data?.goals) ?? {}}
              onSaved={() => setGoalsOpen(false)}
            />
          )}
        </SheetFrame>
      )}
    </div>
  );
}

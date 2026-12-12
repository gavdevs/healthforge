import type { FoodSource, MealType } from '@healthforge/shared/schemas';
import {
  type CarbDetails,
  type CarbohydrateBasis,
  SUGAR_ALCOHOLS_KEY,
} from '@healthforge/shared/utils';
import { useLayoutEffect, useRef } from 'react';
import { trpc } from '../lib/trpc';
import { EntryEditor } from './EntryEditor';
import { CitationLink, ProvenanceBadge } from './ProvenanceBadge';

const amountFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const tinyAmountFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
const diaryDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
const captureDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const sourceLabels: Record<FoodSource, string> = {
  usda: 'USDA FoodData Central',
  off: 'Open Food Facts',
  fatsecret: 'FatSecret',
  user: 'Custom food',
  recipe: 'Mealforge recipe',
};
const controls =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-ui border border-line px-3 text-sm font-medium hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-2';
const nutrientRows = 'grid gap-x-5 sm:grid-cols-2';

function amount(value: number, unit: string): string {
  const format = value > 0 && value < 0.001 ? tinyAmountFormat : amountFormat;
  return `${format.format(value)} ${unit === 'ug' ? 'µg' : unit}`;
}

function Nutrient({ label, value, unit }: { label: string; value: number | null; unit: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-line py-2.5">
      <dt className="min-w-0 wrap-anywhere">{label}</dt>
      <dd className="shrink-0 text-right font-quant tabular-nums">
        {value === null ? (
          <span className="font-sans text-ink-soft">Not reported</span>
        ) : (
          amount(value, unit)
        )}
      </dd>
    </div>
  );
}

function basisText(component: string, included: boolean | undefined): string {
  if (included === undefined) return `${component} inclusion unknown`;
  return `${component} ${included ? 'included' : 'excluded'}`;
}

function unavailableReason(component: string, value: number | null, included: boolean | undefined) {
  if (value === null) return `${component} not reported.`;
  if (included === undefined)
    return `The source does not say whether total carbs include ${component.toLowerCase()}.`;
  return 'Source values do not reconcile.';
}

function Carbohydrates({ carbs, basis }: { carbs: CarbDetails; basis: CarbohydrateBasis | null }) {
  const { totalCarbsG, fiberG, sugarAlcoholG, beforeSugarAlcoholsG, netCarbsG } = carbs;
  const unresolvedPolyols = sugarAlcoholG === null || basis?.includesSugarAlcohols === undefined;
  const reason =
    netCarbsG !== null
      ? null
      : totalCarbsG === null
        ? 'Total carbs not reported.'
        : beforeSugarAlcoholsG === null
          ? unavailableReason('Fiber', fiberG, basis?.includesFiber)
          : unavailableReason('Sugar alcohols', sugarAlcoholG, basis?.includesSugarAlcohols);
  return (
    <section
      aria-labelledby="logged-food-carbs"
      className="rounded-ui border border-line bg-card p-4"
    >
      <h3 id="logged-food-carbs" className="font-semibold">
        Carbohydrates
      </h3>
      <dl className={nutrientRows}>
        <Nutrient label="Total carbs" value={totalCarbsG} unit="g" />
        <Nutrient label="Fiber" value={fiberG} unit="g" />
        <Nutrient label="Sugar alcohols" value={sugarAlcoholG} unit="g" />
        {netCarbsG === null ? (
          <div className="flex justify-between gap-3 border-b border-line py-2.5">
            <dt>Net carbs</dt>
            <dd className="text-ink-soft" aria-describedby="logged-food-net-reason">
              Unavailable
            </dd>
          </div>
        ) : (
          <Nutrient label="Net carbs" value={netCarbsG} unit="g" />
        )}
        {netCarbsG === null && beforeSugarAlcoholsG !== null && unresolvedPolyols && (
          <Nutrient label="Before sugar alcohols" value={beforeSugarAlcoholsG} unit="g" />
        )}
      </dl>
      {reason && (
        <p id="logged-food-net-reason" className="mt-2 text-sm">
          {reason}
        </p>
      )}
      {totalCarbsG !== null && (
        <p className="mt-2 text-sm text-ink-soft">
          Total carbs as listed · {basisText('Fiber', basis?.includesFiber)} ·{' '}
          {basisText('Sugar alcohols', basis?.includesSugarAlcohols)}.
        </p>
      )}
    </section>
  );
}

export function LoggedFoodDialog({
  id,
  date,
  mealLabels,
  editing,
  onEdit,
  onCloseEditor,
  onClose,
}: {
  id: number;
  date: string;
  mealLabels: Record<MealType, string>;
  editing: boolean;
  onEdit: () => void;
  onCloseEditor: () => void;
  onClose: () => void;
}): React.ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const query = trpc.diary.getEntry.useQuery({ id, date }, { retry: false });
  const entry = query.data;
  const missing = query.error?.data?.code === 'NOT_FOUND';

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    if (editing) backRef.current?.focus();
    else if (wasEditing.current) editRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const back = editing ? onCloseEditor : onClose;

  const micros =
    entry && !editing && !missing
      ? Object.entries(entry.micros)
          .filter(([key]) => key !== SUGAR_ALCOHOLS_KEY)
          .sort(([, a], [, b]) => a.name.localeCompare(b.name))
      : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="logged-food-title"
      className="fixed inset-0 h-dvh max-h-dvh w-full max-w-none overflow-y-auto overscroll-contain bg-paper text-ink backdrop:bg-black/50 sm:m-auto sm:h-fit sm:max-h-[calc(100dvh-3rem)] sm:max-w-xl rounded-ui sm:border sm:border-line sm:shadow-xl"
      onCancel={(event) => {
        event.preventDefault();
        back();
      }}
    >
      <div className="sticky top-0 z-10 flex min-w-0 items-center justify-between gap-3 border-b border-line bg-paper px-4 py-2 sm:px-6">
        <button ref={backRef} type="button" onClick={back} className={controls}>
          {editing ? '← Back to nutrition' : '← Back to diary'}
        </button>
        {!editing && entry && !missing && (
          <button ref={editRef} type="button" onClick={onEdit} className={controls}>
            Edit entry
          </button>
        )}
      </div>
      <div className="space-y-5 px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
        <header className="space-y-1 wrap-anywhere">
          <p className="text-sm font-medium text-ink-soft">
            {editing ? 'Edit logged entry' : 'Logged nutrition'}
          </p>
          <h2 id="logged-food-title" className="font-display text-2xl font-semibold leading-tight">
            {entry && !missing ? entry.name : 'Logged food'}
          </h2>
          {entry?.brand && !missing && <p className="text-ink-soft">{entry.brand}</p>}
          <p className="text-sm text-ink-soft">
            <time dateTime={date}>{diaryDate.format(new Date(`${date}T00:00:00`))}</time>
            {entry && !missing && ` · ${mealLabels[entry.mealType]}`}
          </p>
        </header>
        {query.isPending ? (
          <p role="status">Loading saved nutrition…</p>
        ) : missing ? (
          <p role="alert">This entry was not found on this day.</p>
        ) : !entry ? (
          <div>
            <p role="alert">Could not load the saved nutrition.</p>
            <button className={controls} type="button" onClick={() => void query.refetch()}>
              Retry
            </button>
          </div>
        ) : editing ? (
          <EntryEditor entry={entry} date={date} onDeleted={onClose} />
        ) : (
          <>
            <section aria-labelledby="logged-food-portion">
              <h3 id="logged-food-portion" className="text-sm font-medium text-ink-soft">
                Logged portion
              </h3>
              <p className="mt-1 wrap-anywhere font-semibold">
                {entry.quantityKind === 'quick'
                  ? 'Manually logged · no weight'
                  : entry.grams === null
                    ? 'Weight not recorded'
                    : `${entry.portionName ? `${entry.portionName} · ` : ''}${amount(entry.grams, 'g')}`}
              </p>
              <dl className={nutrientRows}>
                <Nutrient label="Calories" value={entry.reportedTotals.kcal} unit="kcal" />
                <Nutrient label="Protein" value={entry.reportedTotals.proteinG} unit="g" />
                <Nutrient label="Fat" value={entry.reportedTotals.fatG} unit="g" />
              </dl>
            </section>
            <Carbohydrates carbs={entry.carbDetails} basis={entry.carbohydrateBasis} />
            <section aria-labelledby="logged-food-other">
              <h3 id="logged-food-other" className="font-semibold">
                Other reported nutrients
              </h3>
              {entry.sugarsG === null && entry.sodiumReportedMg === null && !micros?.length ? (
                <p className="mt-1 text-sm text-ink-soft">
                  No other nutrients reported for this entry.
                </p>
              ) : (
                <dl className={nutrientRows}>
                  {entry.sugarsG !== null && (
                    <Nutrient label="Sugars" value={entry.sugarsG} unit="g" />
                  )}
                  {entry.sodiumReportedMg !== null && (
                    <Nutrient label="Sodium" value={entry.sodiumReportedMg} unit="mg" />
                  )}
                  {micros?.map(([key, nutrient]) => (
                    <Nutrient
                      key={key}
                      label={nutrient.name}
                      value={nutrient.value}
                      unit={nutrient.unit}
                    />
                  ))}
                </dl>
              )}
            </section>
            <section
              aria-labelledby="logged-food-source"
              className="space-y-1 border-t border-line pt-3 wrap-anywhere"
            >
              <h3 id="logged-food-source" className="font-semibold">
                Source
              </h3>
              {entry.quantityKind !== 'quick' && (
                <ProvenanceBadge
                  provenance={entry.provenance}
                  nutrientCount={entry.nutrientCount}
                />
              )}
              {entry.quantityKind !== 'quick' && <CitationLink sourceUrl={entry.sourceUrl} />}
              <p className="text-sm">
                {entry.source
                  ? sourceLabels[entry.source.provider]
                  : entry.quantityKind === 'quick'
                    ? 'Manual entry'
                    : 'Provider not recorded'}
                {entry.source?.reference && ` · ${entry.source.reference}`}
              </p>
              <p className="text-sm text-ink-soft">
                Nutrition saved when logged.
                {entry.capturedAt && (
                  <>
                    {' '}
                    <time dateTime={entry.capturedAt}>
                      {captureDate.format(new Date(entry.capturedAt))}
                    </time>
                  </>
                )}
              </p>
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}

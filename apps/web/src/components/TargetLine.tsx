import type { Goals } from '@healthforge/shared/schemas';
import type { KnownNutrition } from '@healthforge/shared/types';
import type { CarbDetails } from '@healthforge/shared/utils';

type ReportedKey = Exclude<keyof KnownNutrition, 'netCarbs'>;

export interface NutritionRead {
  entryCount: number;
  reportedTotals?: Readonly<Record<keyof Goals, number | null>> | undefined;
  carbDetails?: Readonly<CarbDetails> | undefined;
  knownNutrition?: Readonly<Partial<KnownNutrition>> | undefined;
}

const amountPrecision = { maximumFractionDigits: 1 } as const;
const amountFormat = new Intl.NumberFormat(undefined, amountPrecision);
const decimalFormat = new Intl.NumberFormat('en-US', { ...amountPrecision, useGrouping: false });
const signedFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});

export function formatAmount(value: number | null | undefined, unit: string): string {
  return value == null ? '—' : `${amountFormat.format(value)} ${unit}`;
}

export function reportedAmount(read: NutritionRead | undefined, key: ReportedKey): number | null {
  if (read?.entryCount === 0 && key !== 'fiberG' && key !== 'sugarAlcoholG') return 0;
  const known = read?.knownNutrition?.[key];
  if (known) return known.amount;
  switch (key) {
    case 'carbsG':
      return read?.carbDetails
        ? read.carbDetails.totalCarbsG
        : (read?.reportedTotals?.carbsG ?? null);
    case 'fiberG':
    case 'sugarAlcoholG':
      return read?.carbDetails?.[key] ?? null;
    default:
      return read?.reportedTotals?.[key] ?? null;
  }
}

function partialEntryCount(read: NutritionRead, key: ReportedKey): number {
  const count = read.knownNutrition?.[key]?.count ?? 0;
  return count < read.entryCount ? count : 0;
}

export function partialCoverage(read: NutritionRead | undefined, key: ReportedKey): string | null {
  if (!read) return null;
  const count = partialEntryCount(read, key);
  return count ? `${count} of ${read.entryCount} entries` : null;
}

function displayedTenths(value: number): number {
  // Match display rounding, including decimal ties, then subtract in integer tenths.
  return Math.round(Number(decimalFormat.format(value)) * 10);
}

function netCarbs(read: NutritionRead | undefined): number | null {
  const carbs = reportedAmount(read, 'carbsG');
  const fiber = reportedAmount(read, 'fiberG');
  if (carbs === null || fiber === null) return null;
  return (displayedTenths(carbs) - displayedTenths(fiber)) / 10;
}

function netCoverage(read: NutritionRead | undefined, net: number | null): string | null {
  if (!read || net === null) return null;
  return partialEntryCount(read, 'carbsG') || partialEntryCount(read, 'fiberG')
    ? 'Partial inputs'
    : null;
}

function trackPosition(value: number, target: number): string {
  // 100% of the daily target is at 100/130 of the track; reserve space for overage.
  return `${Math.min(100, (value / target / 1.3) * 100)}%`;
}

/** A goal counts as a denominator only when it is a positive number. */
export function countsAsTarget(value: number | null | undefined): boolean {
  return value != null && value > 0;
}

export function TargetLine({
  day,
  goals,
  meal,
  onSetGoals,
}: {
  day: NutritionRead | undefined;
  goals: Goals | undefined;
  meal: NutritionRead | undefined;
  /** opens the goals editor; rendered only in the no-goals state */
  onSetGoals?: (() => void) | undefined;
}): React.ReactElement {
  const metrics = [
    { key: 'kcal', name: 'Calories' },
    { key: 'proteinG', name: 'Protein' },
    { key: 'carbsG', name: 'Total carbs' },
    { key: 'fiberG', name: 'Fiber' },
    { key: 'netCarbs', name: 'Net carbs' },
    { key: 'fatG', name: 'Fat' },
  ] as const;

  // No denominator anywhere means the table has nothing to compare against.
  // Say so in one row and draw no scale: an empty track reads as zero
  // progress, and a missing goal is not a zero (2026-12-14, owner's blank
  // diary). Partial goals stay on the table — a row without a target says
  // "No target" on its own.
  if (![goals?.kcal, goals?.proteinG, goals?.carbsG, goals?.fatG].some(countsAsTarget)) {
    return (
      <table id="target-line-chart" aria-label="Daily nutrition comparison">
        <tbody>
          <tr className="target-row target-row-empty">
            <td colSpan={5}>
              <p className="target-no-goals">No active goals — set them</p>
              {onSetGoals && (
                <button type="button" className="target-button" onClick={onSetGoals}>
                  Set goals
                </button>
              )}
            </td>
          </tr>
        </tbody>
      </table>
    );
  }

  return (
    <table id="target-line-chart" aria-label="Daily nutrition comparison">
      <colgroup>
        <col />
        <col />
        <col />
        <col />
        <col />
      </colgroup>
      <thead>
        <tr className="target-row target-labels">
          <th scope="col">Nutrient</th>
          <th scope="col" aria-label="Percent of target">
            <span className="target-axis" aria-hidden="true">
              <span>0</span>
              <span>50%</span>
              <span>100%</span>
            </span>
          </th>
          <th scope="col">Logged</th>
          <th scope="col">Target</th>
          <th scope="col">vs target</th>
        </tr>
      </thead>
      <tbody>
        {metrics.map(({ key, name }) => {
          const unit = key === 'kcal' ? 'kcal' : 'g';
          const inset = key === 'netCarbs' || key === 'fiberG';
          const target = key === 'fiberG' || key === 'netCarbs' ? undefined : goals?.[key];
          const value = key === 'netCarbs' ? netCarbs(day) : reportedAmount(day, key);
          const trace = key === 'netCarbs' ? null : reportedAmount(meal, key);
          const coverage = key === 'netCarbs' ? netCoverage(day, value) : partialCoverage(day, key);
          const traceCoverage = key === 'netCarbs' ? null : partialCoverage(meal, key);
          const positiveTarget = target != null && target > 0 ? target : null;
          const pct =
            positiveTarget != null && value != null
              ? Math.round((value / positiveTarget) * 100)
              : null;
          const tracePct =
            positiveTarget != null && trace != null
              ? Math.round((trace / positiveTarget) * 100)
              : null;
          const delta = value != null && target != null && !coverage ? value - target : null;
          return (
            <tr className="target-row" data-energy={unit === 'kcal' || undefined} key={name}>
              <th className={inset ? 'target-metric-inset' : 'target-metric'} scope="row">
                {name}
              </th>
              <td
                aria-label={`${pct == null ? 'No percentage comparison' : `${pct}% of daily target${coverage ? ' from reported entries' : ''}`}${
                  tracePct == null
                    ? ''
                    : `; meal trace ${tracePct}% of daily target${traceCoverage ? ' from reported entries' : ''}`
                }`}
              >
                <span className="target-track" data-has-scale={positiveTarget != null || undefined}>
                  {positiveTarget != null && value != null && value > 0 && (
                    <i
                      className="target-bar"
                      style={{ width: trackPosition(value, positiveTarget) }}
                      aria-hidden="true"
                    />
                  )}
                  {positiveTarget != null && trace != null && (
                    <i
                      className="target-meal-trace"
                      style={{ width: trackPosition(trace, positiveTarget) }}
                      aria-hidden="true"
                    />
                  )}
                </span>
              </td>
              <td aria-label={value == null ? 'Not reported' : undefined}>
                {formatAmount(value, unit)}
                {coverage && <small className="target-amount-note">{coverage}</small>}
                {key === 'fiberG' && trace != null && (
                  <small className="target-amount-note target-fiber-trace">
                    Meal: {formatAmount(trace, unit)}
                    {traceCoverage && ` · ${traceCoverage}`}
                  </small>
                )}
              </td>
              <td aria-label={target == null ? 'No target' : undefined}>
                {formatAmount(target, unit)}
              </td>
              <td aria-label={delta == null ? 'Not comparable' : undefined}>
                {delta == null ? '—' : `${signedFormat.format(delta)} ${unit}`}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function CarbBreakdown({
  read,
  label,
}: {
  read: NutritionRead | undefined;
  label: string;
}): React.ReactElement {
  const net = netCarbs(read);
  const coverage = netCoverage(read, net);
  const fields = [
    ['carbsG', 'Total carbs'],
    ['fiberG', 'Fiber'],
    ['sugarAlcoholG', 'Reported sugar alcohols'],
  ] as const;
  return (
    <div className="target-carbs">
      <p>
        <strong>{label}:</strong>{' '}
        {net === null ? 'Net carbs unavailable' : `${formatAmount(net, 'g')} net carbs`}
        {coverage && ` · ${coverage}`}
      </p>
      <details>
        <summary>
          Carbohydrate detail<span className="sr-only"> for {label}</span>
        </summary>
        <dl>
          {fields.map(([key, title]) => {
            const value = reportedAmount(read, key);
            const coverage = partialCoverage(read, key);
            return (
              <div key={key}>
                <dt>{title}</dt>
                <dd>
                  {value == null ? 'Not reported' : formatAmount(value, 'g')}
                  {coverage && <small className="target-amount-note">{coverage}</small>}
                </dd>
              </div>
            );
          })}
          <div className="target-carb-net">
            <dt>Net carbs</dt>
            <dd>
              <strong>{net === null ? 'Not available' : formatAmount(net, 'g')}</strong>
              {coverage && <small className="target-amount-note">{coverage}</small>}
            </dd>
          </div>
        </dl>
        <p>
          Net carbs are the displayed total carbs minus the displayed fiber. Sugar alcohols are
          shown for information only. If either amount is missing, net carbs are unavailable. When
          reporting is partial, total carbs and fiber may come from different entries.
        </p>
      </details>
    </div>
  );
}

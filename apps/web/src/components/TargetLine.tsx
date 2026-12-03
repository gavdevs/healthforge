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

const amountFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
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

export function partialCoverage(read: NutritionRead | undefined, key: ReportedKey): string | null {
  const count = read?.knownNutrition?.[key]?.count;
  return read && count && count < read.entryCount ? `${count} of ${read.entryCount} entries` : null;
}

function netRead(read: NutritionRead | undefined): {
  amount: number | null;
  qualifier: string;
  chartNote?: string;
} {
  const known = read?.knownNutrition?.netCarbs;
  if (known?.amount != null && read) {
    const qualifiers = [];
    const partial = known.count < read.entryCount;
    const estimated = known.beforeSugarAlcoholsCount > 0;
    if (partial) qualifiers.push(`Subtotal · ${known.count} of ${read.entryCount} entries`);
    if (estimated) {
      qualifiers.push(
        known.beforeSugarAlcoholsCount === known.count
          ? 'Before sugar alcohols'
          : 'Before sugar alcohols where unresolved',
      );
    }
    return {
      amount: known.amount,
      qualifier: qualifiers.join(' · ') || 'Exact',
      chartNote: estimated ? (partial ? 'Est. subtotal' : 'Estimated') : partial ? 'Subtotal' : '',
    };
  }
  if (!known && read?.carbDetails) {
    const { netCarbsG, beforeSugarAlcoholsG } = read.carbDetails;
    if (netCarbsG !== null) return { amount: netCarbsG, qualifier: 'Exact' };
    if (beforeSugarAlcoholsG !== null)
      return {
        amount: beforeSugarAlcoholsG,
        qualifier: 'Before sugar alcohols',
        chartNote: 'Estimated',
      };
  }
  return {
    amount: null,
    qualifier: 'Missing or unresolved carbs, fiber, sugar alcohols, or source basis',
  };
}

function trackPosition(value: number, target: number): string {
  // 100% of the daily target is at 100/130 of the track; reserve space for overage.
  return `${Math.min(100, (value / target / 1.3) * 100)}%`;
}

export function TargetLine({
  day,
  goals,
  meal,
}: {
  day: NutritionRead | undefined;
  goals: Goals | undefined;
  meal: NutritionRead | undefined;
}): React.ReactElement {
  const metrics = [
    { key: 'kcal', name: 'Calories' },
    { key: 'proteinG', name: 'Protein' },
    { key: 'carbsG', name: 'Total carbs' },
    { key: 'fiberG', name: 'Fiber' },
    { key: 'netCarbs', name: 'Net carbs' },
    { key: 'fatG', name: 'Fat' },
  ] as const;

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
          const net = key === 'netCarbs' ? netRead(day) : undefined;
          const inset = key === 'netCarbs' || key === 'fiberG';
          const target = key === 'fiberG' || key === 'netCarbs' ? undefined : goals?.[key];
          const value = key === 'netCarbs' ? (net?.amount ?? null) : reportedAmount(day, key);
          const trace = key === 'netCarbs' ? null : reportedAmount(meal, key);
          const coverage = key === 'netCarbs' ? null : partialCoverage(day, key);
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
                {net?.chartNote && (
                  <small className="target-amount-note" title={net.qualifier}>
                    {net.chartNote}
                  </small>
                )}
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
  const net = netRead(read);
  const fields = [
    ['carbsG', 'Total carbs'],
    ['fiberG', 'Fiber'],
    ['sugarAlcoholG', 'Reported sugar alcohols'],
  ] as const;
  return (
    <div className="target-carbs">
      <p>
        <strong>{label}:</strong>{' '}
        {net.amount == null
          ? 'Exact net carbs unavailable'
          : `${formatAmount(net.amount, 'g')} net carbs${net.qualifier === 'Exact' ? '' : ` · ${net.qualifier}`}`}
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
              <strong>
                {net.amount == null ? 'Not available' : formatAmount(net.amount, 'g')}
              </strong>
              <small className="target-amount-note">{net.qualifier}</small>
            </dd>
          </div>
        </dl>
        <p>
          Net carbs deduct fiber and reported sugar alcohols only to the extent included in total
          carbs. Missing amounts are not treated as zero. Subtotals omit entries without a supported
          calculation. Before sugar alcohols means the amount or whether it is included is
          unresolved.
        </p>
      </details>
    </div>
  );
}

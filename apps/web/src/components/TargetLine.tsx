import type { Goals } from '@healthforge/shared/schemas';
import type { CarbDetails } from '@healthforge/shared/utils';

export interface NutritionRead {
  entryCount: number;
  reportedTotals?: Readonly<Record<keyof Goals, number | null>> | undefined;
  carbDetails?: Readonly<CarbDetails> | undefined;
}

const amountFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const signedFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});

export function formatAmount(value: number | null | undefined, unit: string): string {
  return value == null ? '—' : `${amountFormat.format(value)} ${unit}`;
}

export function reportedAmount(read: NutritionRead | undefined, key: keyof Goals): number | null {
  if (key === 'carbsG' && read?.carbDetails) return read.carbDetails.totalCarbsG;
  if (read?.entryCount === 0) return 0;
  return read?.reportedTotals?.[key] ?? null;
}

function carbAmount(read: NutritionRead | undefined, key: keyof CarbDetails): number | null {
  return read?.carbDetails?.[key] ?? null;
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
    {
      name: 'Calories',
      unit: 'kcal',
      value: reportedAmount(day, 'kcal'),
      target: goals?.kcal,
      trace: reportedAmount(meal, 'kcal'),
    },
    {
      name: 'Protein',
      unit: 'g',
      value: reportedAmount(day, 'proteinG'),
      target: goals?.proteinG,
      trace: reportedAmount(meal, 'proteinG'),
    },
    {
      name: 'Total carbs',
      unit: 'g',
      value: reportedAmount(day, 'carbsG'),
      target: goals?.carbsG,
      trace: reportedAmount(meal, 'carbsG'),
    },
    { name: 'Fiber', unit: 'g', value: carbAmount(day, 'fiberG'), inset: true },
    { name: 'Net carbs', unit: 'g', value: carbAmount(day, 'netCarbsG'), inset: true },
    {
      name: 'Fat',
      unit: 'g',
      value: reportedAmount(day, 'fatG'),
      target: goals?.fatG,
      trace: reportedAmount(meal, 'fatG'),
    },
  ];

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
        {metrics.map(({ name, unit, value, target, trace, inset }) => {
          const positiveTarget = target != null && target > 0 ? target : null;
          const pct =
            positiveTarget != null && value != null
              ? Math.round((value / positiveTarget) * 100)
              : null;
          const tracePct =
            positiveTarget != null && trace != null
              ? Math.round((trace / positiveTarget) * 100)
              : null;
          const delta = value != null && target != null ? value - target : null;
          return (
            <tr className="target-row" data-energy={unit === 'kcal' || undefined} key={name}>
              <th className={inset ? 'target-metric-inset' : 'target-metric'} scope="row">
                {name}
              </th>
              <td
                aria-label={`${pct == null ? 'No percentage comparison' : `${pct}% of daily target`}${
                  tracePct == null ? '' : `; meal trace ${tracePct}% of daily target`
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
  const total = reportedAmount(read, 'carbsG');
  const fiber = carbAmount(read, 'fiberG');
  const alcohol = carbAmount(read, 'sugarAlcoholG');
  const beforeAlcohol = carbAmount(read, 'beforeSugarAlcoholsG');
  const net = carbAmount(read, 'netCarbsG');
  return (
    <div className="target-carbs">
      <p>
        <strong>{label}:</strong>{' '}
        {net != null
          ? `${formatAmount(net, 'g')} net carbs`
          : beforeAlcohol != null
            ? `${formatAmount(beforeAlcohol, 'g')} before sugar alcohols · exact net carbs unavailable`
            : 'Exact net carbs unavailable'}
      </p>
      <details>
        <summary>
          Carbohydrate detail<span className="sr-only"> for {label}</span>
        </summary>
        <dl>
          <div>
            <dt>Total carbs</dt>
            <dd>{total == null ? 'Not reported' : formatAmount(total, 'g')}</dd>
          </div>
          <div>
            <dt>Fiber</dt>
            <dd>{fiber == null ? 'Not reported' : formatAmount(fiber, 'g')}</dd>
          </div>
          <div>
            <dt>Reported sugar alcohols</dt>
            <dd>{alcohol == null ? 'Not reported' : formatAmount(alcohol, 'g')}</dd>
          </div>
        </dl>
        <p>
          Net carbs deduct fiber and reported sugar alcohols only to the extent included in total
          carbs. Missing amounts are not treated as zero.
        </p>
      </details>
    </div>
  );
}

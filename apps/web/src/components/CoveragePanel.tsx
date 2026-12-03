import type { CoverageRow } from '@healthforge/shared/utils';
import { useState } from 'react';

import { trpc } from '../lib/trpc';
import { formatAmount } from './TargetLine';

const FEATURED = ['calcium', 'magnesium', 'potassium', 'iron', 'vitamin-c', 'vitamin-d'];

function CoverageItem({
  row,
  entryCount,
}: {
  row: CoverageRow & { reportCount?: number };
  entryCount: number | undefined;
}): React.ReactElement {
  const hasReportCounts = row.reportCount != null && entryCount != null && entryCount > 0;
  const partial = hasReportCounts && row.reportCount !== entryCount;
  return (
    <li className="target-nutrient">
      <h3>
        {row.name}
        {row.kind === 'limit' ? ' (limit)' : ''}
      </h3>
      <p>
        {row.carried ? formatAmount(row.amount, row.unit) : '—'}
        {' / '}
        {formatAmount(row.dv, row.unit)}
      </p>
      <div className="target-dv-meter" data-missing={!row.carried || undefined} aria-hidden="true">
        {row.carried && <i style={{ width: `${Math.min(100, row.pct)}%` }} />}
      </div>
      <p className="target-dv-progress">
        {row.carried ? `${Math.round(row.pct)}% DV` : 'No DV comparison'}
      </p>
      <p className="target-report-count">
        {row.carried
          ? hasReportCounts
            ? `Reported by ${row.reportCount}/${entryCount} entries${partial ? ' · subtotal' : ''}`
            : 'Reported'
          : hasReportCounts
            ? `Not reported (0/${entryCount} entries)`
            : 'Not reported'}
      </p>
    </li>
  );
}

export function CoveragePanel({ date }: { date: string }): React.ReactElement {
  const [basis, setBasis] = useState<'day' | 'week'>('day');
  const day = trpc.coverage.day.useQuery({ date });
  const week = trpc.coverage.week.useQuery({ endDate: date }, { enabled: basis === 'week' });
  const query = basis === 'day' ? day : week;
  const data = query.data;
  const entryCount = data?.entryCount;
  const fullCount =
    entryCount != null && entryCount > 0
      ? data?.rows.filter((row) => row.reportCount === entryCount).length
      : undefined;
  const featured =
    data && FEATURED.flatMap((key) => data.rows.find((row) => row.key === key) ?? []);

  return (
    <section className="target-micro" aria-labelledby="target-micro-title">
      <div className="target-micro-head">
        <h2 id="target-micro-title">Micronutrient coverage</h2>
        <fieldset className="target-actions" aria-label="Coverage period">
          <button
            type="button"
            className="target-button"
            aria-pressed={basis === 'day'}
            onClick={() => setBasis('day')}
          >
            This day
          </button>
          <button
            type="button"
            className="target-button"
            aria-pressed={basis === 'week'}
            onClick={() => setBasis('week')}
          >
            7-day avg
          </button>
        </fieldset>
      </div>
      {data && featured ? (
        <>
          <p className="target-coverage-summary">
            {data.carriedCount} of {data.referenceCount} reference nutrients reported
            {fullCount != null &&
              ` · ${fullCount} reported by all ${entryCount} ${entryCount === 1 ? 'entry' : 'entries'}`}
            {data.basis === 'week' && ' · amounts averaged per day'}
          </p>
          <ul className="target-micro-list" aria-label="Featured micronutrients">
            {featured.map((row) => (
              <CoverageItem key={row.key} row={row} entryCount={entryCount} />
            ))}
          </ul>
          <details className="target-micro-detail">
            <summary>More nutrients and coverage details</summary>
            <p>
              Report coverage counts entries that supplied an amount, even if zero. DV progress
              compares the reported amount with the FDA Daily Value; missing amounts are not zero.
            </p>
            <p>
              When not every entry supplies a value, the amount is only a logged subtotal. Daily
              Values are reference amounts, not personal goals.
            </p>
            <ul className="target-micro-list" aria-label="Additional reference nutrients">
              {data.rows
                .filter((row) => !FEATURED.includes(row.key))
                .map((row) => (
                  <CoverageItem key={row.key} row={row} entryCount={entryCount} />
                ))}
            </ul>
          </details>
        </>
      ) : (
        <p className="target-coverage-summary" role={query.isError ? 'alert' : 'status'}>
          {query.isError
            ? 'Could not load micronutrient coverage.'
            : 'Loading micronutrient coverage…'}
        </p>
      )}
    </section>
  );
}

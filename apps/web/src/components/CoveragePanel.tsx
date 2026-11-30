import type { CoverageRow } from '@healthforge/shared/utils';
import { useState } from 'react';

import { trpc } from '../lib/trpc';

// The micronutrient coverage view (spec §2.6, P6): the day's (or week's)
// tracked amounts against the shipped FDA Daily Values, with the honesty
// rule on display — an uncarried nutrient reads "not tracked", never a
// fake 0%, and the carried count says how much of the reference your
// foods actually covered.

function fmtAmount(row: CoverageRow): string {
  if (row.unit === 'µg') return `${Math.round(row.amount)} µg`;
  if (row.unit === 'mg') return `${Math.round(row.amount)} mg`;
  if (row.unit === 'g') return `${Math.round(row.amount * 10) / 10} g`;
  return `${Math.round(row.amount * 10) / 10} ${row.unit}`;
}

function CoverageRowLine({ row }: { row: CoverageRow }): React.ReactElement {
  const pct = Math.min(999, row.pct);
  return (
    <li className="border-b border-line/60 pb-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-xs">
          {row.name}
          {row.kind === 'limit' && <span className="ml-1 text-[0.6rem] text-ink-soft">limit</span>}
        </span>
        <span className="shrink-0 font-quant text-xs">
          {row.carried ? (
            <>
              {fmtAmount(row)}
              <span className="text-ink-soft">
                {' '}
                · {Math.round(pct)}%{row.kind === 'limit' ? '' : ' DV'}
              </span>
            </>
          ) : (
            <span className="text-ink-soft">not tracked</span>
          )}
        </span>
      </div>
      {row.carried && (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
          <div
            className={`h-full rounded-full ${row.kind === 'limit' ? 'bg-ember' : 'bg-pulse'}`}
            style={{ width: `${Math.min(100, pct)}%` }}
            aria-hidden
          />
        </div>
      )}
    </li>
  );
}

export function CoveragePanel({ date }: { date: string }): React.ReactElement {
  const [basis, setBasis] = useState<'day' | 'week'>('day');
  const day = trpc.coverage.day.useQuery({ date });
  const week = trpc.coverage.week.useQuery({ endDate: date });

  const data = basis === 'day' ? day.data : week.data;

  return (
    <details className="rounded-xl border border-line bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium">
        Micronutrient coverage — % of FDA Daily Values
        <span className="ml-2 text-xs font-normal text-ink-soft">
          {data
            ? `${data.carriedCount}/${data.referenceCount} reference nutrients tracked${
                data.basis === 'week' ? ' · avg/day this week' : ''
              }`
            : ''}
        </span>
      </summary>

      <div className="mt-3 flex gap-1 text-xs">
        {(['day', 'week'] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setBasis(option)}
            className={`rounded-full px-3 py-1 font-medium ${
              basis === option ? 'bg-pulse text-white' : 'border border-line text-ink-soft'
            }`}
          >
            {option === 'day' ? 'this day' : '7-day avg'}
          </button>
        ))}
      </div>

      {data === undefined ? (
        <p className="mt-3 text-xs text-ink-soft">loading…</p>
      ) : (
        <>
          <ul className="mt-3 space-y-1.5">
            {[...data.rows]
              .sort((a, b) => {
                // carried rows by coverage pct, then the uncarried rest
                if (a.carried !== b.carried) return a.carried ? -1 : 1;
                if (a.carried && b.carried) return b.pct - a.pct;
                return 0;
              })
              .map((row) => (
                <CoverageRowLine key={row.key} row={row} />
              ))}
          </ul>
          <p className="mt-3 text-[0.6rem] leading-relaxed text-ink-soft">{data.honestyNote}</p>
        </>
      )}
    </details>
  );
}

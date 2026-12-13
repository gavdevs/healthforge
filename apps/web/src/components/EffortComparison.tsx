import type { ComparisonRow } from '@healthforge/shared/utils';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import './effort-comparison.css';

// The effort comparison (plan §6D.2/§6D.3, design decisions 4 and 7):
// felt, our strength estimate, HR load and device strain stay in separate
// columns — no combined score. A missing input is a dash, never a zero, and
// device strain is shown on its own 0–21 scale, never rescaled.

const DASH = '—';

/** The design's floor: the Δ line is not drawn until five sessions are matched. */
const TREND_MIN_SESSIONS = 5;

const COLUMNS = [
  'Session',
  'Felt · your call (0–10)',
  'Strength · estimate (0–100)',
  'HR · Health Connect (0–100)',
  'Strain · Whoop/Edge (0–21)',
  'Δ · felt − strength/10',
] as const;

/** Session dates read MM/DD, the same shape the history list uses. */
function fmtDate(date: string): string {
  return date.slice(5).replace('-', '/');
}

/** Felt arrives 0–100 and reads 0–10 with one decimal (70 → 7.0). */
export function feltCell(felt: number | null): string {
  return felt === null ? DASH : (felt / 10).toFixed(1);
}

/** Up to one decimal, with the trailing `.0` dropped (62 → 62, 48.5 → 48.5). */
function oneDecimal(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** A strength estimate of 0 has no sets behind it, so it is missing, not zero. */
export function strengthCell(strength: number | null): string {
  return strength === null || strength === 0 ? DASH : oneDecimal(strength);
}

export function hrCell(hr: number | null): string {
  return hr === null ? DASH : oneDecimal(hr);
}

/** Device strain is copied verbatim on its own scale — never rescaled. */
export function strainCell(strain: number | null): string {
  return strain === null ? DASH : strain.toFixed(1);
}

/**
 * Δ is calibration of the strength estimate against the owner's felt number:
 * felt is 0–10 and the estimate 0–100, so round((felt/10) − (strength/10), 1).
 * HR and strain never enter Δ (design decision 4). This is deliberately
 * computed from the two columns instead of using `ComparisonRow.delta` — that
 * API field is felt − effort index, and the index mixes 40 % HR in.
 */
export function calibrationDelta(
  felt: number | null,
  measuredStrength: number | null,
): number | null {
  if (felt === null || measuredStrength === null) return null;
  return Math.round((felt / 10 - measuredStrength / 10) * 10) / 10;
}

function signedDelta(delta: number): string {
  const magnitude = Math.abs(delta).toFixed(1);
  if (delta > 0) return `+${magnitude}`;
  if (delta < 0) return `-${magnitude}`;
  return '0.0';
}

export function deltaCell(felt: number | null, measuredStrength: number | null): string {
  const delta = calibrationDelta(felt, measuredStrength);
  return delta === null ? DASH : signedDelta(delta);
}

export function EffortComparison({ rows }: { rows: readonly ComparisonRow[] }): React.ReactElement {
  // The API returns newest first; the trend reads oldest → newest.
  const points: { date: string; delta: number }[] = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row === undefined) continue;
    const delta = calibrationDelta(row.felt, row.measuredStrength);
    if (delta !== null) points.push({ date: fmtDate(row.date), delta });
  }

  return (
    <section className="mt-2 rounded-ui border border-line bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-3 py-2">
        <h3 className="font-display text-sm font-semibold">Effort — three numbers, kept apart</h3>
        <p className="text-[0.65rem] text-ink-soft">no combined score</p>
      </div>

      {rows.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-ink-soft">
          No sessions in the last 28 days — the comparison fills in as you log and as Health Connect
          syncs.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="effort-table w-full text-xs" aria-label="Effort comparison">
              <thead>
                <tr className="border-b border-line text-left text-ink-soft">
                  {COLUMNS.map((label) => (
                    <th key={label} scope="col" className="px-3 py-2 font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.sessionId} className="border-b border-line last:border-0">
                    <td className="whitespace-nowrap px-3 py-1.5 tabular-nums" data-label="Session">
                      {fmtDate(row.date)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums" data-label="Felt">
                      {feltCell(row.felt)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums" data-label="Strength">
                      {strengthCell(row.measuredStrength)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums" data-label="HR">
                      {hrCell(row.measuredHr)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums" data-label="Strain">
                      {strainCell(row.deviceStrain)}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums" data-label="Δ">
                      {deltaCell(row.felt, row.measuredStrength)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-1.5 border-t border-line px-3 py-2">
            <p className="text-[0.65rem] text-ink-soft">
              A dash means the input does not exist — no phone session was matched, no sets were
              recorded, or Edge has not exported that day. It is never filled with a zero.
            </p>
            <p className="text-[0.65rem] text-ink-soft">
              Δ is calibration, not a grade. It puts the strength estimate on the same 0–10 scale as
              your felt number (62 reads as 6.2) and subtracts it, so you can learn your own RIR
              scale. HR and strain never enter Δ.
            </p>
          </div>

          <div className="border-t border-line px-3 py-2">
            <p className="text-[0.65rem] font-medium text-ink-soft">Δ calibration · last 28 days</p>
            {points.length >= TREND_MIN_SESSIONS ? (
              <>
                <div data-testid="effort-calibration-chart" className="h-52 w-full">
                  <ResponsiveContainer>
                    <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: -14 }}>
                      <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10, fill: 'var(--ink-soft)' }} />
                      <YAxis
                        domain={['dataMin - 1', 'dataMax + 1']}
                        tick={{ fontSize: 10, fill: 'var(--ink-soft)' }}
                        width={44}
                      />
                      <Tooltip
                        contentStyle={{
                          background: 'var(--card)',
                          border: '1px solid var(--line)',
                          borderRadius: 'var(--radius-ui)',
                          fontSize: 12,
                        }}
                        labelStyle={{ color: 'var(--ink-soft)' }}
                        formatter={(value) => [signedDelta(Number(value)), 'Δ']}
                      />
                      <ReferenceLine y={0} stroke="var(--ink-soft)" strokeDasharray="2 4" />
                      <Line
                        name="Δ"
                        dataKey="delta"
                        stroke="var(--pulse)"
                        strokeWidth={2.5}
                        dot={{ r: 3, fill: 'var(--pulse)' }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <p className="mt-1 text-[0.65rem] text-ink-soft">
                  {points.length} sessions with a Δ in the last 28 days.
                </p>
              </>
            ) : (
              <p className="mt-1 text-xs text-ink-soft">
                Δ trend needs five matched sessions — {points.length} so far. The table is the only
                view today.
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}

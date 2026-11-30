import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { trpc } from '../lib/trpc';

// Weight + trend (FR-4, spec §7 trend-weight only): one weigh-in per day,
// raw vs. interpolated-EWMA trend on one chart, rate-of-change in kg/week.
// The trend number — not the scale — is the canonical weight.

const KG_PER_LB = 1 / 2.20462;

function fmtRate(rate: number | null): string {
  if (rate === null) return '—';
  const r = Math.round(rate * 100) / 100;
  return `${r > 0 ? '+' : ''}${r} kg/week`;
}

function shortDate(key: string): string {
  return key.slice(5).replace('-', '/');
}

export const Route = createFileRoute('/progress')({
  component: ProgressPage,
});

function ProgressPage(): React.ReactElement {
  const utils = trpc.useUtils();
  const series = trpc.weight.series.useQuery({ days: 90 });
  const logWeight = trpc.weight.log.useMutation({
    onSuccess: () => {
      void utils.weight.series.invalidate();
      setKgText('');
    },
  });
  const setUnit = trpc.settings.setWeightUnit.useMutation({
    onSuccess: () => {
      void utils.weight.series.invalidate();
    },
  });

  const [kgText, setKgText] = useState('');

  const unit = series.data?.unit ?? 'kg';
  const toDisplay = (kg: number): number => (unit === 'lb' ? kg / KG_PER_LB : kg);
  const parseInput = (v: string): number | null => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    return unit === 'lb' ? n * KG_PER_LB : n;
  };

  const points =
    series.data?.trend.points.map((p) => ({
      date: p.date,
      label: shortDate(p.date),
      raw: p.rawKg != null ? Math.round(toDisplay(p.rawKg) * 10) / 10 : null,
      trend: Math.round(toDisplay(p.trendKg) * 10) / 10,
    })) ?? [];
  const rate = series.data?.trend.rateKgPerWeek ?? null;
  const latest = series.data?.latest ?? null;
  const latestTrend = points.length > 0 ? points[points.length - 1]?.trend : null;

  return (
    <div className="px-5 pt-6 pb-4">
      <h1 className="font-display text-xl font-semibold">Weight trend</h1>
      <p className="mt-1 text-xs text-ink-soft">
        interpolated EWMA · half-life 7 days (default) · the trend number is the canonical weight
      </p>

      {/* weigh-in */}
      <div className="mt-4 rounded-2xl border border-line bg-card p-4">
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
            today's weigh-in
          </span>
          <div className="flex gap-1 text-xs">
            {(['kg', 'lb'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setUnit.mutate({ unit: u })}
                className={`rounded-full border px-2.5 py-0.5 ${
                  unit === u
                    ? 'border-pulse bg-pulse/10 text-pulse-deep'
                    : 'border-line text-ink-soft'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2 flex gap-2">
          <input
            type="number"
            inputMode="decimal"
            min={20}
            max={500}
            step="any"
            placeholder={
              latest
                ? String(Math.round(toDisplay(latest.kg) * 10) / 10)
                : unit === 'lb'
                  ? '176'
                  : '80'
            }
            value={kgText}
            onChange={(e) => setKgText(e.target.value)}
            className="w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-right font-quant text-lg focus:border-pulse focus:outline-none"
          />
          <button
            type="button"
            disabled={parseInput(kgText) === null || logWeight.isPending}
            onClick={() => {
              const kg = parseInput(kgText);
              if (kg !== null) logWeight.mutate({ date: todayLocal(), kg });
            }}
            className="shrink-0 rounded-xl bg-pulse px-4 font-medium text-white disabled:opacity-40"
          >
            {logWeight.isPending ? '…' : 'Log'}
          </button>
        </div>
        {logWeight.isError && <p className="mt-1 text-xs text-rose">{logWeight.error.message}</p>}
        {latest && (
          <p className="mt-2 text-xs text-ink-soft">
            last: {Math.round(toDisplay(latest.kg) * 10) / 10} {unit} on {latest.date}
          </p>
        )}
      </div>

      {/* readouts */}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-line bg-card p-4">
          <p className="text-xs font-semibold tracking-wide text-ink-soft uppercase">trend now</p>
          <p className="mt-1 font-quant text-2xl font-semibold">
            {latestTrend != null ? `${latestTrend}` : '—'}
            <span className="ml-1 text-sm font-normal text-ink-soft">{unit}</span>
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-card p-4">
          <p className="text-xs font-semibold tracking-wide text-ink-soft uppercase">rate</p>
          <p
            className={`mt-1 font-quant text-2xl font-semibold ${
              rate != null && rate < 0
                ? 'text-pulse-deep'
                : rate != null && rate > 0
                  ? 'text-ember'
                  : ''
            }`}
          >
            {fmtRate(rate)}
          </p>
          <p className="text-[0.65rem] text-ink-soft">trailing 14 days of trend</p>
        </div>
      </div>

      {/* raw vs trend */}
      <div className="mt-3 rounded-2xl border border-line bg-card p-2 pt-4">
        {points.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-ink-soft">
            No weigh-ins yet — log one above and the trend starts building.
          </p>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer>
              <LineChart data={points} margin={{ top: 4, right: 12, bottom: 0, left: -14 }}>
                <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: 'var(--ink-soft)' }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  domain={['dataMin - 1', 'dataMax + 1']}
                  tick={{ fontSize: 10, fill: 'var(--ink-soft)' }}
                  width={44}
                />
                <Tooltip
                  contentStyle={{
                    background: 'var(--card)',
                    border: '1px solid var(--line)',
                    borderRadius: 12,
                    fontSize: 12,
                  }}
                  labelStyle={{ color: 'var(--ink-soft)' }}
                />
                <Line
                  name={`raw (${unit})`}
                  dataKey="raw"
                  stroke="var(--check)"
                  strokeWidth={1.5}
                  dot={{ r: 2, fill: 'var(--check)' }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
                <Line
                  name={`trend (${unit})`}
                  dataKey="trend"
                  stroke="var(--pulse)"
                  strokeWidth={2.5}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
        <div className="flex justify-center gap-4 pb-2 text-[0.65rem] text-ink-soft">
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-4 bg-check" aria-hidden /> raw
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-4 bg-pulse" aria-hidden /> trend
          </span>
        </div>
      </div>

      <p className="mt-4 px-1 text-xs text-ink-soft">
        Missing days are linearly interpolated before smoothing; workouts, photos, and macro history
        charts arrive with P3/P4.
      </p>
    </div>
  );
}

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

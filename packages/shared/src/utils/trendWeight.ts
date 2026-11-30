// Trend weight — master spec §7, trend only (the expenditure engine is P2).
//
// Scale weight is noise; the canonical number is a smoothed trend line:
//   1. fill missing weigh-in days by linear interpolation between the
//      bracketing weigh-ins (MacroFactor's approach, §2.4),
//   2. run an exponentially-weighted moving average over the daily series
//      with a configurable half-life (default 7 days),
//   3. read the rate of change off the trend, not the raw scale (kg/week over
//      a trailing window, default 14 days).
//
// Pure functions, no IO: the API server, the web, and the tests all import
// this exact implementation (spec §4 "engine module" pattern).
//
// Float determinism note: the recursion trend ← trend + α·(value − trend) is
// the definition; tests cross-check it against the closed form
// trendₙ = (1−α)ⁿ·v₀ + α·Σᵢ (1−α)ⁿ⁻ⁱ·vᵢ with a 1e-9 tolerance.

import { addDays, dateKeyToUtcMs, diffDays } from './dates';

export interface WeighIn {
  /** local calendar date, "YYYY-MM-DD" */
  date: string;
  kg: number;
}

export interface DailyKg {
  date: string;
  kg: number;
}

export interface WeightTrendPoint {
  date: string;
  trendKg: number;
  /** present only on days with an actual weigh-in */
  rawKg?: number;
}

export interface WeightTrend {
  points: WeightTrendPoint[];
  /** kg/week over the trailing window; null when there is not enough data */
  rateKgPerWeek: number | null;
}

/**
 * Fill missing weigh-in days by linear interpolation between bracketing
 * weigh-ins. The series spans first → last weigh-in day only (no forward
 * extrapolation into days that have not happened). Duplicate dates keep the
 * last entry (the service layer upserts per date, so this is defensive).
 */
export function interpolateWeighIns(weighIns: readonly WeighIn[]): DailyKg[] {
  if (weighIns.length === 0) return [];

  const byDate = new Map<string, number>();
  for (const w of weighIns) byDate.set(w.date, w.kg);
  const sorted = [...byDate.entries()]
    .map(([date, kg]) => ({ date, kg }))
    .sort((a, b) => dateKeyToUtcMs(a.date) - dateKeyToUtcMs(b.date));

  const out: DailyKg[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (!cur) continue;
    out.push({ date: cur.date, kg: cur.kg });
    const next = sorted[i + 1];
    if (!next) break;
    const gap = diffDays(next.date, cur.date);
    const step = (next.kg - cur.kg) / gap;
    for (let d = 1; d < gap; d++) {
      out.push({ date: addDays(cur.date, d), kg: cur.kg + step * d });
    }
  }
  return out;
}

/** EWMA over a daily series: trend₀ = v₀, then trend ← trend + α(v − trend). */
export function ewmaTrendSeries(series: readonly DailyKg[], halfLifeDays: number): number[] {
  const first = series[0];
  if (!first) return [];
  if (!(halfLifeDays > 0)) throw new Error('halfLifeDays must be positive');
  const alpha = 1 - 2 ** (-1 / halfLifeDays);
  const trend: number[] = [first.kg];
  for (let i = 1; i < series.length; i++) {
    const value = series[i];
    if (!value) break; // defensive: series is dense by construction
    const prev = trend[trend.length - 1];
    if (prev === undefined) break;
    trend.push(prev + alpha * (value.kg - prev));
  }
  return trend;
}

/**
 * The full trend: interpolated series → EWMA → one point per day from the
 * first to the last weigh-in, raw values attached on actual weigh-in days.
 */
export function computeWeightTrend(
  weighIns: readonly WeighIn[],
  halfLifeDays: number,
): WeightTrendPoint[] {
  const rawByDate = new Map<string, number>();
  for (const w of weighIns) rawByDate.set(w.date, w.kg);

  const series = interpolateWeighIns(weighIns);
  const trend = ewmaTrendSeries(series, halfLifeDays);
  const out: WeightTrendPoint[] = [];
  for (let i = 0; i < series.length; i++) {
    const daily = series[i];
    const trendKg = trend[i];
    if (!daily || trendKg === undefined) continue; // defensive: lengths match by construction
    const point: WeightTrendPoint = { date: daily.date, trendKg };
    const rawKg = rawByDate.get(daily.date);
    if (rawKg !== undefined) point.rawKg = rawKg;
    out.push(point);
  }
  return out;
}

/**
 * Rate of change of the trend in kg/week over the trailing `windowDays`.
 * With less than windowDays+1 of data the full span is used (a rate over a
 * shorter span is still honest; inventing a flat zero is not). Two points
 * minimum, otherwise null.
 */
export function trendRateKgPerWeek(
  points: readonly WeightTrendPoint[],
  windowDays: number,
): number | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || windowDays <= 0) return null;
  const spanDays = diffDays(last.date, first.date);
  if (spanDays <= 0) return null;

  let start: WeightTrendPoint | undefined;
  if (spanDays >= windowDays) {
    const wantDate = addDays(last.date, -windowDays);
    // the point exactly windowDays back, or the last point before it
    for (const p of points) {
      if (p.date <= wantDate) start = p;
    }
  }
  start ??= first;
  const days = diffDays(last.date, start.date);
  if (days <= 0) return null;
  return ((last.trendKg - start.trendKg) / days) * 7;
}

/** Convenience: trend + rate in one call. */
export function weightTrend(
  weighIns: readonly WeighIn[],
  halfLifeDays: number,
  windowDays: number,
): WeightTrend {
  const points = computeWeightTrend(weighIns, halfLifeDays);
  return { points, rateKgPerWeek: trendRateKgPerWeek(points, windowDays) };
}

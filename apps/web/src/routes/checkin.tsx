import type { UnitsDisplay } from '@healthforge/shared/schemas';
import {
  formatNumber,
  formatRateKgPerWeek,
  formatWeightKg,
  kgToLb,
} from '@healthforge/shared/utils';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';

// The weekly check-in (FR-9): the dashboard view of the same numbers
// get_weekly_summary returns to Coach — adherence, weight trend + rate, the
// expenditure estimate with confidence, suggested targets with guardrail
// flags, and the time-off windows the engine excludes.

interface Flag {
  code: string;
  detail: string;
}

function fmtRate(rate: number | null, display: UnitsDisplay): string {
  return rate === null ? '—' : formatRateKgPerWeek(rate, display);
}

function FlagList({ flags }: { flags: Flag[] }): React.ReactElement {
  if (flags.length === 0) return <p className="text-xs text-ink-soft">no flags — clean week.</p>;
  return (
    <ul className="space-y-1.5">
      {flags.map((flag) => (
        <li key={flag.code} className="rounded-ui bg-ink-soft/10 p-2 text-xs leading-relaxed">
          <span className="font-semibold text-pulse-deep">{flag.code}</span>
          <span className="text-ink-soft"> — {flag.detail}</span>
        </li>
      ))}
    </ul>
  );
}

export const Route = createFileRoute('/checkin')({
  component: CheckInPage,
});

function CheckInPage(): React.ReactElement {
  const utils = trpc.useUtils();
  const display = useUnitsDisplay();
  const summary = trpc.weekly.summary.useQuery();
  const timeOff = trpc.weekly.timeOffList.useQuery();
  const addWindow = trpc.weekly.timeOffCreate.useMutation({
    onSuccess: () => {
      void utils.weekly.timeOffList.invalidate();
      void utils.weekly.summary.invalidate();
      setDraft({ startDate: '', endDate: '', label: '' });
    },
  });
  const removeWindow = trpc.weekly.timeOffDelete.useMutation({
    onSuccess: () => {
      void utils.weekly.timeOffList.invalidate();
      void utils.weekly.summary.invalidate();
    },
  });
  const [draft, setDraft] = useState({ startDate: '', endDate: '', label: '' });

  const s = summary.data;
  const exp = s?.expenditure;
  const suggested = s?.suggested;
  const completenessPct = exp ? Math.round(exp.completeness * 100) : null;
  const deltaKg = exp?.deltaTrendKg ?? null;
  const trendDelta =
    deltaKg === null
      ? '—'
      : display === 'metric'
        ? `${formatNumber(deltaKg, 2)} kg`
        : `${formatNumber(kgToLb(deltaKg), 2)} lb`;

  return (
    <div className="page-frame">
      <h1 className="font-display text-xl font-semibold">Weekly check-in</h1>
      <p className="page-measure mt-1 text-xs text-ink-soft">
        the same numbers Coach reads on Sunday — adherence, trend, expenditure, suggestions
        {s ? ` · window ${s.window.start} → ${s.window.end}` : ''}
      </p>

      {summary.isLoading && <p className="mt-6 text-sm text-ink-soft">loading…</p>}

      {s !== undefined && (
        <div className="page-split">
          <div className="page-main">
            {/* adherence */}
            <section className="rounded-ui border border-line bg-card p-4">
              <h2 className="font-display text-base font-semibold">Adherence · last 7 days</h2>
              <table className="mt-2 w-full text-xs">
                <thead>
                  <tr className="text-left text-ink-soft">
                    <th className="py-1 font-medium">day</th>
                    <th className="py-1 text-right font-medium">planned</th>
                    <th className="py-1 text-right font-medium">actual</th>
                    <th className="py-1 text-right font-medium">Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {s.adherence.map((row) => (
                    <tr key={row.date} className="border-t border-line/60">
                      <td className="py-1.5">
                        {row.date.slice(5).replace('-', '/')}
                        {row.timeOff && (
                          <span className="ml-1 text-[0.6rem] text-pulse-deep">· off</span>
                        )}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">
                        {row.planned !== null ? Math.round(row.planned.kcal) : '—'}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">
                        {row.actual !== null ? Math.round(row.actual.kcal) : '—'}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">
                        {row.kcalDelta !== null ? (
                          <span
                            className={row.kcalDelta > 0 ? 'text-amber-600' : 'text-emerald-600'}
                          >
                            {row.kcalDelta > 0 ? '+' : ''}
                            {Math.round(row.kcalDelta)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {/* expenditure */}
            <section className="rounded-ui border border-line bg-card p-4">
              <h2 className="font-display text-base font-semibold">Expenditure estimate</h2>
              {exp?.kcalPerDay !== null && exp?.kcalPerDay !== undefined ? (
                <>
                  <div className="mt-2 flex flex-wrap gap-6">
                    <div>
                      <div className="text-2xl font-semibold tabular-nums">
                        {Math.round(exp.kcalPerDay)}
                      </div>
                      <div className="text-[0.6rem] text-ink-soft">kcal/day</div>
                    </div>
                    <div>
                      <div className="text-2xl font-semibold tabular-nums">{completenessPct}%</div>
                      <div className="text-[0.6rem] text-ink-soft">
                        logged ({exp.completeDays}/{exp.eligibleDays} days)
                      </div>
                    </div>
                    <div>
                      <div className="text-2xl font-semibold tabular-nums">
                        {fmtRate(exp.observedRateKgPerWeek, display)}
                      </div>
                      <div className="text-[0.6rem] text-ink-soft">observed rate</div>
                    </div>
                  </div>
                  <p className="page-measure mt-2 text-xs text-ink-soft">
                    mean intake {Math.round(exp.meanDailyIntakeKcal ?? 0)} kcal/day · Δtrend{' '}
                    {trendDelta} over {exp.trendSpanDays ?? '—'} days · tissue blend{' '}
                    {Math.round(exp.tissueEnergyDensityKcalPerKg ?? 0)} kcal/kg
                  </p>
                </>
              ) : (
                <p className="mt-2 text-xs text-ink-soft">
                  not enough data yet — log intake and weigh-ins to build the estimate.
                </p>
              )}
            </section>

            {/* suggested targets */}
            <section className="rounded-ui border border-line bg-card p-4">
              <h2 className="font-display text-base font-semibold">Suggested targets</h2>
              {suggested?.reason === 'ok' && suggested.targets !== null ? (
                <>
                  <div className="mt-2 grid grid-cols-4 gap-2 text-center">
                    <div className="rounded-ui bg-ink-soft/10 p-2">
                      <div className="text-base font-semibold tabular-nums">
                        {Math.round(suggested.targets.kcal)}
                      </div>
                      <div className="text-[0.6rem] text-ink-soft">kcal</div>
                    </div>
                    <div className="rounded-ui bg-ink-soft/10 p-2">
                      <div className="text-base font-semibold tabular-nums">
                        {Math.round(suggested.targets.proteinG)}
                      </div>
                      <div className="text-[0.6rem] text-ink-soft">protein</div>
                    </div>
                    <div className="rounded-ui bg-ink-soft/10 p-2">
                      <div className="text-base font-semibold tabular-nums">
                        {Math.round(suggested.targets.carbsG)}
                      </div>
                      <div className="text-[0.6rem] text-ink-soft">carbs</div>
                    </div>
                    <div className="rounded-ui bg-ink-soft/10 p-2">
                      <div className="text-base font-semibold tabular-nums">
                        {Math.round(suggested.targets.fatG)}
                      </div>
                      <div className="text-[0.6rem] text-ink-soft">fat</div>
                    </div>
                  </div>
                  <p className="page-measure mt-2 text-xs text-ink-soft">
                    the engine's math for a {fmtRate(s.rateGoalKgPerWeek, display)} goal — Coach
                    decides; guardrails below explain any clamping (raw suggestion{' '}
                    {suggested.rawKcal !== null ? Math.round(suggested.rawKcal) : '—'} kcal).
                  </p>
                </>
              ) : (
                <p className="mt-2 rounded-ui bg-amber-50 p-2.5 text-xs text-amber-800">
                  insufficient data — the engine declines to invent a number.{' '}
                  {suggested?.reason === 'insufficient_weight_data'
                    ? 'Weigh in more consistently first.'
                    : 'Log the week more completely first.'}
                </p>
              )}
              <div className="mt-3">
                {/* s.flags is the engine's union: summary-level (time-off,
                  no-plan) + the suggestion's guardrail flags */}
                <FlagList flags={s.flags} />
              </div>
            </section>

            {/* time-off windows */}
            <section className="rounded-ui border border-line bg-card p-4">
              <h2 className="font-display text-base font-semibold">Time-off windows</h2>
              <p className="page-measure mt-1 text-xs text-ink-soft">
                vacation or illness — excluded from the engine's averages, flagged instead of
                dragging the estimate.
              </p>
              <ul className="mt-2 space-y-2">
                {(timeOff.data ?? []).map((w) => (
                  <li
                    key={w.id}
                    className="flex items-center justify-between gap-2 rounded-ui bg-ink-soft/10 p-2 text-xs"
                  >
                    <span>
                      <span className="font-medium">{w.label}</span>
                      <span className="text-ink-soft">
                        {' '}
                        · {w.startDate} → {w.endDate}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removeWindow.mutate({ id: w.id })}
                      className="rounded-ui px-2 py-1 text-ink-soft hover:text-pulse-deep"
                    >
                      remove
                    </button>
                  </li>
                ))}
              </ul>
              <form
                className="mt-3 flex flex-wrap items-center gap-2 text-xs"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (draft.startDate === '' || draft.endDate === '') return;
                  addWindow.mutate({
                    startDate: draft.startDate,
                    endDate: draft.endDate,
                    label: draft.label === '' ? 'Time off' : draft.label,
                  });
                }}
              >
                <input
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => setDraft({ ...draft, startDate: e.target.value })}
                  className="rounded-ui border border-line bg-card px-2 py-1.5"
                  aria-label="from"
                />
                <input
                  type="date"
                  value={draft.endDate}
                  onChange={(e) => setDraft({ ...draft, endDate: e.target.value })}
                  className="rounded-ui border border-line bg-card px-2 py-1.5"
                  aria-label="to"
                />
                <input
                  type="text"
                  value={draft.label}
                  onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                  placeholder="label (e.g. Vacation)"
                  className="min-w-32 flex-1 rounded-ui border border-line bg-card px-2 py-1.5"
                  aria-label="label"
                />
                <button
                  type="submit"
                  disabled={addWindow.isPending || draft.startDate === '' || draft.endDate === ''}
                  className="rounded-ui bg-pulse-deep px-3 py-1.5 font-medium text-white disabled:opacity-50"
                >
                  add
                </button>
              </form>
            </section>
          </div>
          <aside className="page-rail" aria-label="the week at a glance">
            {/* weight */}
            <section className="rounded-ui border border-line bg-card p-4">
              <h2 className="font-display text-base font-semibold">Weight trend</h2>
              <div className="mt-2 flex gap-6">
                <div>
                  <div className="text-2xl font-semibold tabular-nums">
                    {s.weight.trendKg === null ? '—' : formatWeightKg(s.weight.trendKg, display)}
                  </div>
                  <div className="text-[0.6rem] text-ink-soft">trend</div>
                </div>
                <div>
                  <div className="text-2xl font-semibold tabular-nums">
                    {fmtRate(s.weight.rateKgPerWeek, display)}
                  </div>
                  <div className="text-[0.6rem] text-ink-soft">rate</div>
                </div>
                <div>
                  <div className="text-2xl font-semibold tabular-nums">{s.workouts.setsDone}</div>
                  <div className="text-[0.6rem] text-ink-soft">sets logged</div>
                </div>
              </div>
              <p className="mt-2 text-xs text-ink-soft">
                the smoothed line is the canonical weight — the scale number is noise (see Progress
                for the chart).
              </p>
              {/* the two load kinds stay separate and each is absent, never 0, when
                  nothing carried it — one number for two units would be a lie */}
              {(s.workouts.tonnageKg !== null || s.workouts.bandWorkJ !== null) && (
                <p className="mt-2 text-xs text-ink-soft">
                  {s.workouts.tonnageKg !== null && (
                    <>{formatWeightKg(s.workouts.tonnageKg, display)} lifted</>
                  )}
                  {s.workouts.tonnageKg !== null && s.workouts.bandWorkJ !== null && ' · '}
                  {s.workouts.bandWorkJ !== null && (
                    <>{formatNumber(s.workouts.bandWorkJ)} J band work</>
                  )}
                </p>
              )}
              <p className="mt-2 text-xs text-ink-soft">{s.workouts.note}</p>
            </section>

            {/* workouts (P3): the same completion Coach reads in the summary */}
            {s.workouts !== undefined && (
              <section className="rounded-ui border border-line bg-card p-4">
                <h2 className="font-display text-base font-semibold">Workouts</h2>
                <div className="mt-2 flex gap-6">
                  <div>
                    <div className="text-2xl font-semibold tabular-nums">
                      {s.workouts.completionPct !== null ? `${s.workouts.completionPct}%` : '—'}
                    </div>
                    <div className="text-[0.6rem] text-ink-soft">this week</div>
                  </div>
                  <div>
                    <div className="text-2xl font-semibold tabular-nums">
                      {s.workouts.sessionsDone}/{s.workouts.sessionsPlanned}
                    </div>
                    <div className="text-[0.6rem] text-ink-soft">sessions done/planned</div>
                  </div>
                </div>
                <p className="mt-2 text-xs text-ink-soft">{s.workouts.note}</p>
              </section>
            )}

            {/* water (P6): the same roll-up Coach reads in the summary */}
            {s.water !== undefined && (
              <section className="rounded-ui border border-line bg-card p-4">
                <h2 className="font-display text-base font-semibold">Water</h2>
                <div className="mt-2 flex items-baseline gap-3">
                  <div>
                    <div className="text-2xl font-semibold tabular-nums">
                      {Math.round(s.water.avgMlPerDay)} ml
                    </div>
                    <div className="text-[0.6rem] text-ink-soft">avg/day this week</div>
                  </div>
                  <div className="text-xs text-ink-soft">of the {s.water.goalMl} ml goal</div>
                </div>
                <div
                  className="mt-2 flex items-end gap-1"
                  role="img"
                  aria-label="Water per day this week"
                >
                  {s.water.days.map((d) => {
                    const max = Math.max(1, ...s.water.days.map((x) => x.ml));
                    return (
                      <div key={d.date} className="flex-1" title={`${d.date}: ${d.ml} ml`}>
                        <div
                          className={`water-history-mark ${d.ml >= s.water.goalMl ? 'bg-pulse' : 'bg-pulse/50'}`}
                          style={{ height: `${Math.max(2, (d.ml / max) * 32)}px` }}
                          aria-hidden
                        />
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-ink-soft">{s.water.note}</p>
              </section>
            )}

            {/* fasting (P6): the week's windows */}
            {s.fasting !== undefined && (
              <section className="rounded-ui border border-line bg-card p-4">
                <h2 className="font-display text-base font-semibold">Fasting</h2>
                {s.fasting.fasts.length === 0 ? (
                  <p className="mt-2 text-xs text-ink-soft">no fasts this week.</p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {s.fasting.fasts.map((fast) => {
                      const start = new Date(fast.startedAtMs);
                      const endLabel =
                        fast.endedAtMs !== null
                          ? new Date(fast.endedAtMs).toLocaleString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : 'open';
                      return (
                        <li
                          key={fast.id}
                          className="flex items-center justify-between gap-2 rounded-ui bg-ink-soft/10 p-2 text-xs"
                        >
                          <span>
                            <span className="font-medium">
                              {fast.protocol === 'custom'
                                ? 'Custom'
                                : fast.protocol.replace('-', ':')}
                            </span>
                            <span className="text-ink-soft">
                              {' '}
                              ·{' '}
                              {start.toLocaleString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              → {endLabel}
                            </span>
                          </span>
                          <span className="font-quant">
                            {fast.durationMin !== null
                              ? `${Math.round((fast.durationMin / 60) * 10) / 10} h`
                              : 'running'}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="mt-2 text-xs text-ink-soft">{s.fasting.note}</p>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

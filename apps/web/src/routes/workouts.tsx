import type { PlannedExercise, WorkoutSessionView } from '@healthforge/shared/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { trpc } from '../lib/trpc';

// The workout half (FR-10): the active plan's current week as a guided log —
// set-groups with planned targets and actual reps/weight/RPE inputs, done
// marks that persist — plus the history charts: volume per muscle group and
// the per-exercise Epley rep-max series. Completion feeds the weekly summary.

interface SetDraft {
  reps: string;
  kg: string;
  rpe: string;
}

interface ExerciseDraft {
  name: string;
  exerciseId: number | null;
  target: PlannedExercise;
  sets: SetDraft[];
}

/** "8-10" → 8; "45-60 s" → 45 — the prefill for a target's reps input. */
function firstNumber(text: string): string {
  const m = /\d+/.exec(text);
  return m !== null ? m[0] : '';
}

function fmtDate(key: string): string {
  return key.slice(5).replace('-', '/');
}

function targetLine(e: PlannedExercise): string {
  const load =
    e.rpeTarget !== null && e.rpeTarget !== undefined ? `RPE ${e.rpeTarget}` : e.loadScheme;
  return [`${e.sets} × ${e.repTarget}`, load].filter(Boolean).join(' · ');
}

function draftsFor(session: WorkoutSessionView): ExerciseDraft[] {
  return session.exercises.map((target, i) => {
    const logged = session.log?.exercises[i];
    const sets: SetDraft[] = Array.from({ length: target.sets }, (_, s) => {
      const actual = logged?.sets[s];
      return {
        reps: actual ? String(actual.reps) : firstNumber(target.repTarget),
        kg: actual ? String(actual.kg) : '',
        rpe:
          actual && actual.rpe !== null && actual.rpe !== undefined
            ? String(actual.rpe)
            : target.rpeTarget !== null && target.rpeTarget !== undefined
              ? String(target.rpeTarget)
              : '',
      };
    });
    return { name: target.name, exerciseId: target.exerciseId ?? null, target, sets };
  });
}

function parseNum(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function SessionForm({
  session,
  planId,
  onSaved,
}: {
  session: WorkoutSessionView;
  planId: number;
  onSaved: () => void;
}): React.ReactElement {
  const utils = trpc.useUtils();
  const log = trpc.workouts.log.useMutation({
    onSuccess: () => {
      void utils.workouts.active.invalidate();
      void utils.workouts.stats.invalidate();
      void utils.workouts.logs.invalidate();
      void utils.weekly.summary.invalidate();
      onSaved();
    },
  });
  const [drafts, setDrafts] = useState<ExerciseDraft[]>(() => draftsFor(session));
  const [duration, setDuration] = useState(
    session.log?.durationMin != null ? String(session.log.durationMin) : '',
  );
  const [notes, setNotes] = useState(session.log?.notes ?? '');

  const filled = drafts.some((d) =>
    d.sets.some((s) => parseNum(s.reps) !== null && Number(s.reps) > 0),
  );

  const save = (): void => {
    const exercises = drafts
      .map((d) => ({
        name: d.name,
        exerciseId: d.exerciseId,
        sets: d.sets
          .map((s) => ({
            reps: parseNum(s.reps) ?? 0,
            kg: parseNum(s.kg) ?? 0,
            rpe: parseNum(s.rpe),
          }))
          .filter((s) => s.reps > 0),
      }))
      .filter((d) => d.sets.length > 0);
    if (exercises.length === 0) return;
    log.mutate({
      date: session.date,
      planId,
      weekIndex: session.weekIndex,
      sessionIndex: session.sessionIndex,
      sessionTitle: session.title,
      exercises: exercises.map((e) => ({
        name: e.name,
        exerciseId: e.exerciseId,
        sets: e.sets.map((s) => ({ reps: Math.round(s.reps), kg: s.kg, rpe: s.rpe })),
      })),
      durationMin: parseNum(duration),
      notes: notes.trim() === '' ? null : notes,
    });
  };

  const updateSet = (ei: number, si: number, field: keyof SetDraft, value: string): void => {
    setDrafts((prev) =>
      prev.map((d, i) =>
        i === ei
          ? { ...d, sets: d.sets.map((s, j) => (j === si ? { ...s, [field]: value } : s)) }
          : d,
      ),
    );
  };

  return (
    <div className="mt-2 space-y-3 border-t border-line/60 pt-3">
      {drafts.map((d, ei) => (
        <div key={d.name} className="rounded-xl bg-paper p-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium">{d.name}</span>
            <span className="text-[0.65rem] text-ink-soft">{targetLine(d.target)}</span>
          </div>
          {d.target.notes != null && (
            <p className="mt-0.5 text-[0.65rem] text-ink-soft">{d.target.notes}</p>
          )}
          <div className="mt-2 space-y-1.5">
            {d.sets.map((s, si) => (
              // set rows are positional by design (Set 1…Set N, never
              // reordered) and their draft values mutate while typing — a
              // value-derived key would remount the focused input
              // biome-ignore lint/suspicious/noArrayIndexKey: positional set-group rows never reorder; a value-derived key would remount the focused input mid-typing
              <div key={`${d.name}:${si}`} className="flex items-center gap-2 text-xs">
                <span className="w-9 shrink-0 text-ink-soft">set {si + 1}</span>
                <label className="flex flex-1 items-center gap-1">
                  <span className="text-[0.6rem] text-ink-soft">reps</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={500}
                    value={s.reps}
                    onChange={(e) => updateSet(ei, si, 'reps', e.target.value)}
                    className="w-full rounded-lg border border-line bg-card px-2 py-1 text-right font-quant focus:border-pulse focus:outline-none"
                  />
                </label>
                <label className="flex flex-1 items-center gap-1">
                  <span className="text-[0.6rem] text-ink-soft">kg</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={600}
                    step="any"
                    value={s.kg}
                    onChange={(e) => updateSet(ei, si, 'kg', e.target.value)}
                    className="w-full rounded-lg border border-line bg-card px-2 py-1 text-right font-quant focus:border-pulse focus:outline-none"
                  />
                </label>
                <label className="flex w-20 shrink-0 items-center gap-1">
                  <span className="text-[0.6rem] text-ink-soft">rpe</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={10}
                    step="any"
                    value={s.rpe}
                    onChange={(e) => updateSet(ei, si, 'rpe', e.target.value)}
                    className="w-full rounded-lg border border-line bg-card px-2 py-1 text-right font-quant focus:border-pulse focus:outline-none"
                  />
                </label>
              </div>
            ))}
          </div>
        </div>
      ))}

      <div className="flex gap-2 text-xs">
        <label className="flex flex-1 items-center gap-1.5">
          <span className="text-[0.65rem] text-ink-soft">minutes</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={600}
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            placeholder="55"
            className="w-24 rounded-lg border border-line bg-card px-2 py-1.5 text-right font-quant focus:border-pulse focus:outline-none"
          />
        </label>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="notes"
          className="min-w-32 flex-1 rounded-lg border border-line bg-card px-2 py-1.5 focus:border-pulse focus:outline-none"
          aria-label="session notes"
        />
      </div>

      {log.isError && <p className="text-xs text-rose">{log.error.message}</p>}

      <button
        type="button"
        disabled={!filled || log.isPending}
        onClick={save}
        className="w-full rounded-xl bg-pulse py-2.5 font-medium text-white disabled:opacity-40"
      >
        {log.isPending ? 'saving…' : session.done ? 'replace this log' : 'log this session'}
      </button>
      <p className="text-center text-[0.6rem] text-ink-soft">
        empty set rows are dropped; re-logging replaces the session's one log row
      </p>
    </div>
  );
}

function SessionCard({
  session,
  planId,
  open,
  onToggle,
}: {
  session: WorkoutSessionView;
  planId: number;
  open: boolean;
  onToggle: () => void;
}): React.ReactElement {
  return (
    <div
      className={`rounded-2xl border bg-card p-4 ${
        session.isToday ? 'border-pulse' : 'border-line'
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-baseline justify-between gap-2 text-left"
      >
        <span>
          <span className="font-display font-semibold">{session.title}</span>
          {session.isToday && (
            <span className="ml-1.5 rounded-full bg-pulse/10 px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase text-pulse-deep">
              today
            </span>
          )}
          <span className="ml-2 text-xs text-ink-soft">{fmtDate(session.date)}</span>
        </span>
        {session.done ? (
          <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wide text-emerald-800">
            ✓ done
          </span>
        ) : session.due ? (
          <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wide text-amber-800">
            missed
          </span>
        ) : (
          <span className="shrink-0 text-[0.6rem] text-ink-soft">upcoming</span>
        )}
      </button>

      {session.done && session.log !== null && !open && (
        <p className="mt-1.5 text-xs text-ink-soft">
          {session.log.exercises
            .map((e) => `${e.name} ${e.sets.map((s) => `${s.reps}×${s.kg}`).join(' / ')}`)
            .join(' · ')}
          {session.log.durationMin != null ? ` · ${Math.round(session.log.durationMin)} min` : ''}
        </p>
      )}

      {open && <SessionForm session={session} planId={planId} onSaved={onToggle} />}
    </div>
  );
}

export const Route = createFileRoute('/workouts')({
  component: WorkoutsPage,
});

function WorkoutsPage(): React.ReactElement {
  const active = trpc.workouts.active.useQuery();
  const stats = trpc.workouts.stats.useQuery({ days: 90 });
  const logs = trpc.workouts.logs.useQuery({ limit: 20 });

  const [openKey, setOpenKey] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  const view = active.data;
  const sessions = view?.sessions ?? [];
  const volume = stats.data?.volumeByMuscleGroup ?? [];
  const repMaxes = stats.data?.repMaxes ?? [];
  const series = repMaxes.find((s) => s.exercise === picked) ?? repMaxes[0];
  const chartPoints =
    series?.points.map((p) => ({
      date: fmtDate(p.date),
      e1rm: p.e1rm !== null ? Math.round(p.e1rm * 10) / 10 : null,
      reps: p.reps,
    })) ?? [];
  const hasE1rm = chartPoints.some((p) => p.e1rm !== null);

  return (
    <div className="px-5 pt-6 pb-4">
      <h1 className="font-display text-xl font-semibold">Workouts</h1>
      <p className="mt-1 text-xs text-ink-soft">
        {view?.plan != null
          ? `${view.plan.name ?? `Block ${view.plan.id}`} · week ${
              (view.completion.weekIndex ?? 0) + 1
            } of ${view.plan.weeks.length}${view.completion.pct !== null ? ` · ${view.completion.done}/${view.completion.planned} sessions (${view.completion.pct}%)` : ''}`
          : 'the plan Coach pushes; the sets you actually do'}
      </p>

      {view?.plan != null && (
        <p className="mt-2 rounded-xl bg-ink-soft/10 p-2 text-xs leading-relaxed text-ink-soft">
          {view.plan.rationale}
        </p>
      )}

      {/* the current week's sessions */}
      <div className="mt-4 space-y-3">
        {active.isLoading && <p className="text-sm text-ink-soft">loading…</p>}
        {view !== undefined && view.plan === null && (
          <div className="rounded-2xl border border-line bg-card p-6 text-center text-sm text-ink-soft">
            No active workout plan — Coach pushes the next block after the Sunday review
            (push_workout_plan over MCP).
          </div>
        )}
        {view !== undefined && view.plan !== null && sessions.length === 0 && (
          <div className="rounded-2xl border border-line bg-card p-6 text-center text-sm text-ink-soft">
            {view.completion.weekIndex === null
              ? `This block runs ${view.plan.weeks.length} weeks from ${fmtDate(view.plan.startDate)} — no sessions are due yet.`
              : 'No sessions scheduled this week.'}
          </div>
        )}
        {view?.plan != null &&
          sessions.map((s) => {
            const key = `${s.weekIndex}:${s.sessionIndex}`;
            return (
              <SessionCard
                key={key}
                session={s}
                planId={view.plan?.id ?? 0}
                open={openKey === key}
                onToggle={() => setOpenKey(openKey === key ? null : key)}
              />
            );
          })}
      </div>

      {/* history: volume per muscle group */}
      <h2 className="mt-6 font-display text-base font-semibold">Volume by muscle group</h2>
      <p className="mt-0.5 text-[0.65rem] text-ink-soft">
        tonnage (reps × kg) over the trailing {stats.data?.window.days ?? 90} days — a set counts
        for every group its exercise lists · {stats.data?.logCount ?? 0} sessions logged
      </p>
      <div className="mt-2 rounded-2xl border border-line bg-card p-2 pt-4">
        {volume.length === 0 || volume.every((v) => v.volumeKg === 0) ? (
          <p className="px-3 py-6 text-center text-sm text-ink-soft">
            No logged sets yet — log a session above and the history starts building.
          </p>
        ) : (
          <div className="h-52 w-full">
            <ResponsiveContainer>
              <BarChart data={volume} margin={{ top: 4, right: 8, bottom: 0, left: -8 }}>
                <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" vertical={false} />
                <XAxis
                  dataKey="group"
                  tick={{ fontSize: 9, fill: 'var(--ink-soft)' }}
                  interval={0}
                  angle={-25}
                  textAnchor="end"
                  height={44}
                />
                <YAxis
                  tick={{ fontSize: 9, fill: 'var(--ink-soft)' }}
                  width={44}
                  tickFormatter={(v: number) => `${Math.round(v / 1000)}k`}
                />
                <Tooltip
                  contentStyle={{
                    background: 'var(--card)',
                    border: '1px solid var(--line)',
                    borderRadius: 12,
                    fontSize: 12,
                  }}
                  labelStyle={{ color: 'var(--ink-soft)' }}
                  formatter={(value) => [
                    `${Math.round(Number(value)).toLocaleString()} kg`,
                    'volume',
                  ]}
                />
                <Bar
                  dataKey="volumeKg"
                  name="volume (kg)"
                  fill="var(--pulse)"
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* history: rep-max per exercise */}
      <h2 className="mt-6 font-display text-base font-semibold">Rep-max history</h2>
      <p className="mt-0.5 text-[0.65rem] text-ink-soft">
        best set per session, Epley e1RM = kg × (1 + reps/30) — bodyweight-only work shows reps, not
        an estimate
      </p>
      {repMaxes.length > 0 && (
        <>
          <select
            value={series?.exercise ?? ''}
            onChange={(e) => setPicked(e.target.value)}
            className="mt-2 w-full rounded-xl border border-line bg-card px-3 py-2 text-sm"
            aria-label="exercise"
          >
            {repMaxes.map((s) => (
              <option key={s.exercise} value={s.exercise}>
                {s.exercise}
                {s.bestE1rm !== null
                  ? ` — best e1RM ${Math.round(s.bestE1rm * 10) / 10} kg`
                  : ' — bodyweight'}
              </option>
            ))}
          </select>
          {series != null && (
            <div className="mt-2 rounded-2xl border border-line bg-card p-2 pt-4">
              <div className="flex gap-6 px-3">
                <div>
                  <div className="text-xl font-semibold tabular-nums">
                    {series.bestE1rm !== null ? Math.round(series.bestE1rm * 10) / 10 : '—'}
                    <span className="ml-1 text-xs font-normal text-ink-soft">kg best e1RM</span>
                  </div>
                </div>
                <div>
                  <div className="text-xl font-semibold tabular-nums">
                    {series.bestKg !== null ? Math.round(series.bestKg * 10) / 10 : '—'}
                    <span className="ml-1 text-xs font-normal text-ink-soft">kg heaviest set</span>
                  </div>
                </div>
              </div>
              {hasE1rm ? (
                <div className="h-44 w-full">
                  <ResponsiveContainer>
                    <LineChart
                      data={chartPoints}
                      margin={{ top: 4, right: 12, bottom: 0, left: -14 }}
                    >
                      <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10, fill: 'var(--ink-soft)' }} />
                      <YAxis
                        domain={['dataMin - 2', 'dataMax + 2']}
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
                        name="e1RM (kg)"
                        dataKey="e1rm"
                        stroke="var(--pulse)"
                        strokeWidth={2.5}
                        dot={{ r: 3, fill: 'var(--pulse)' }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="px-3 pb-3">
                  <p className="text-xs text-ink-soft">
                    bodyweight exercise — the rep counts, no weight to estimate from:
                  </p>
                  <ul className="mt-1 space-y-1">
                    {chartPoints.map((p) => (
                      <li key={p.date} className="flex justify-between text-xs tabular-nums">
                        <span className="text-ink-soft">{p.date}</span>
                        <span>{p.reps} reps</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* recent sessions */}
      <h2 className="mt-6 font-display text-base font-semibold">Recent sessions</h2>
      <ul className="mt-2 space-y-1.5">
        {(logs.data ?? []).map((log) => (
          <li
            key={log.id}
            className="flex items-baseline justify-between gap-2 rounded-xl bg-ink-soft/10 p-2 text-xs"
          >
            <span>
              <span className="font-medium">{log.sessionTitle}</span>
              <span className="text-ink-soft"> · {fmtDate(log.date)}</span>
            </span>
            <span className="shrink-0 text-ink-soft">
              {log.exercises.length} exercises
              {log.durationMin != null ? ` · ${Math.round(log.durationMin)} min` : ''}
            </span>
          </li>
        ))}
        {(logs.data ?? []).length === 0 && (
          <li className="rounded-xl bg-ink-soft/10 p-3 text-center text-xs text-ink-soft">
            nothing logged yet
          </li>
        )}
      </ul>
    </div>
  );
}

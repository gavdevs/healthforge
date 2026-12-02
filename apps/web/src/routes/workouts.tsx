import type { BandSpec, PlannedExercise, WorkoutSessionView } from '@healthforge/shared/schemas';
import { bandSetVolume, forceRangeKgLabel, NEWTONS_PER_KG } from '@healthforge/shared/utils';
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

/** A selected band in the stack picker: id + doubled flag. */
interface BandPick {
  equipmentId: number;
  doubled: boolean;
}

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
  /** P18 band mode: the exercise logs band sets instead of weights */
  bands: boolean;
  stack: BandPick[];
  /** the rep's elongation range, mm — remembered per exercise */
  rom: string;
}

/** localStorage key for the per-exercise ROM default (owner-local only). */
function romKey(name: string): string {
  return `healthforge:rom:${name.toLowerCase()}`;
}

/** The body-height-derived default the owner corrects once per exercise. */
const DEFAULT_ROM_MM = 300;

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
    const loggedSets = logged?.sets ?? [];
    const stackOf = loggedSets.find((s) => s.equipment != null)?.equipment?.stack ?? [];
    const romDefault = loggedSets.find((s) => s.equipment != null)?.equipment?.romMm ?? undefined;
    const storedRom =
      romDefault !== undefined
        ? String(romDefault)
        : (localStorage.getItem(romKey(target.name)) ?? String(DEFAULT_ROM_MM));
    return {
      name: target.name,
      exerciseId: target.exerciseId ?? null,
      target,
      sets,
      bands: loggedSets.some((s) => s.equipment != null),
      stack: stackOf.map((item) => ({ equipmentId: item.equipmentId, doubled: item.doubled })),
      rom: storedRom,
    };
  });
}

function parseNum(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

type EquipmentItem = {
  id: number;
  label: string;
  kind: 'band' | 'free_weight' | 'machine' | 'bodyweight';
  bandSpec?: BandSpec | null;
};

/**
 * One set's live volume preview — an estimate from the band specs, the
 * identical math the service applies at log time. Called per set row so
 * the number shown is that row's, not the session's largest (review F8).
 */
function setPreviewJ(
  d: ExerciseDraft,
  equipmentList: EquipmentItem[],
  reps: number,
): number | null {
  const rom = parseNum(d.rom);
  if (d.stack.length === 0 || rom === null || rom <= 0 || reps <= 0) return null;
  const byId = new Map(
    equipmentList
      .filter((b) => b.kind === 'band')
      .map((b) => [b.id, b.bandSpec as BandSpec | null] as const),
  );
  const stack = d.stack
    .map((pick) => {
      const spec = byId.get(pick.equipmentId);
      return spec == null ? null : { band: spec, doubled: pick.doubled };
    })
    .filter((s): s is { band: BandSpec; doubled: boolean } => s !== null);
  if (stack.length === 0) return null;
  return bandSetVolume(stack, rom, reps);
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
  const equipmentQuery = trpc.equipment.list.useQuery();
  const equipmentList = equipmentQuery.data ?? [];

  const filled = drafts.some((d) =>
    // band mode needs a real basis (stack + ROM) plus any explicit reps
    // value (0 = an honest miss worth logging, F4) — matching save()'s
    // skip rule, so the button never enables for an exercise save would
    // silently drop; weight mode: a real attempt needs reps > 0
    d.bands
      ? d.stack.length > 0 &&
        (parseNum(d.rom) ?? 0) > 0 &&
        d.sets.some((s) => parseNum(s.reps) !== null)
      : d.sets.some((s) => parseNum(s.reps) !== null && Number(s.reps) > 0),
  );

  const save = (): void => {
    const exercises = drafts
      .map((d) => {
        const rom = parseNum(d.rom);
        // band mode: every filled set carries the stack; no weight is
        // sent. A basis-less band draft (empty stack or bad ROM) is
        // skipped whole — its sets would otherwise be stored as
        // weight-shaped rows in the wrong leaderboard (round-2 F5)
        const bandBasis = d.bands && d.stack.length > 0 && rom !== null && rom > 0;
        if (d.bands && !bandBasis) return null;
        const equipment = bandBasis && rom !== null ? { romMm: rom, stack: d.stack } : null;
        return {
          name: d.name,
          exerciseId: d.exerciseId,
          // remember the corrected ROM per exercise (settings-free, local)
          remember: d.bands && rom !== null && rom > 0 ? rom : null,
          sets: d.sets
            // a typed 0-rep band set is an honest miss — logged as zero
            // work (F4). Blank rows (the set was skipped) drop either
            // way; weight mode additionally drops explicit zeros, the
            // same gate `filled` uses
            .filter((s) => (d.bands ? parseNum(s.reps) !== null : (parseNum(s.reps) ?? 0) > 0))
            .map((s) => ({
              reps: parseNum(s.reps) ?? 0,
              kg: d.bands ? 0 : (parseNum(s.kg) ?? 0),
              rpe: parseNum(s.rpe),
            }))
            .map((s) => ({ ...s, equipment })),
        };
      })
      .filter((d): d is NonNullable<typeof d> => d !== null)
      .filter((d) => d.sets.length > 0);
    if (exercises.length === 0) return;
    // remember this exercise's ROM once — the next session prefills it
    exercises.forEach((e) => {
      if (e.remember !== null) localStorage.setItem(romKey(e.name), String(e.remember));
    });
    log.mutate({
      date: session.date,
      planId,
      weekIndex: session.weekIndex,
      sessionIndex: session.sessionIndex,
      sessionTitle: session.title,
      exercises: exercises.map((e) => ({
        name: e.name,
        exerciseId: e.exerciseId,
        sets: e.sets.map((s) => ({
          reps: Math.round(s.reps),
          kg: s.kg,
          rpe: s.rpe,
          ...(s.equipment !== null
            ? { equipment: { romMm: s.equipment.romMm, stack: s.equipment.stack } }
            : {}),
        })),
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

  const updateDraft = (
    ei: number,
    patch: Partial<Pick<ExerciseDraft, 'bands' | 'stack' | 'rom'>>,
  ): void => {
    setDrafts((prev) => prev.map((d, i) => (i === ei ? { ...d, ...patch } : d)));
  };

  const toggleBand = (ei: number, equipmentId: number): void => {
    setDrafts((prev) =>
      prev.map((d, i) => {
        if (i !== ei) return d;
        const has = d.stack.some((b) => b.equipmentId === equipmentId);
        return {
          ...d,
          stack: has
            ? d.stack.filter((b) => b.equipmentId !== equipmentId)
            : [...d.stack, { equipmentId, doubled: false }],
        };
      }),
    );
  };

  const toggleDoubled = (ei: number, equipmentId: number): void => {
    setDrafts((prev) =>
      prev.map((d, i) =>
        i === ei
          ? {
              ...d,
              stack: d.stack.map((b) =>
                b.equipmentId === equipmentId ? { ...b, doubled: !b.doubled } : b,
              ),
            }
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
          <label className="mt-1.5 flex items-center gap-1.5 text-[0.65rem] text-ink-soft">
            <input
              type="checkbox"
              checked={d.bands}
              onChange={(e) => updateDraft(ei, { bands: e.target.checked })}
            />
            log with bands
          </label>
          {d.bands && (
            <div className="mt-1.5 rounded-lg border border-line bg-card p-2">
              {equipmentList.length === 0 && (
                <p className="text-[0.65rem] text-ink-soft">
                  no equipment yet — add bands in the equipment list below the charts
                </p>
              )}
              {equipmentList
                .filter((b) => b.kind === 'band' && b.bandSpec != null)
                .map((b) => {
                  const spec = b.bandSpec;
                  if (spec == null) return null; // narrowed: the filter guarantees it
                  const picked = d.stack.find((s) => s.equipmentId === b.id);
                  return (
                    <div key={b.id} className="flex items-center justify-between gap-2 py-0.5">
                      <label className="flex items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={picked !== undefined}
                          onChange={() => toggleBand(ei, b.id)}
                        />
                        <span>
                          {b.label}{' '}
                          <span className="text-[0.6rem] text-ink-soft">
                            ({forceRangeKgLabel(spec)})
                          </span>
                        </span>
                      </label>
                      {picked !== undefined && (
                        <label className="flex items-center gap-1 text-[0.65rem] text-ink-soft">
                          <input
                            type="checkbox"
                            checked={picked.doubled}
                            onChange={() => toggleDoubled(ei, b.id)}
                          />
                          doubled
                        </label>
                      )}
                    </div>
                  );
                })}
              <label className="mt-1 flex items-center gap-1.5 text-[0.65rem] text-ink-soft">
                rom mm
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={5000}
                  value={d.rom}
                  onChange={(e) => updateDraft(ei, { rom: e.target.value })}
                  className="w-20 rounded-lg border border-line bg-card px-2 py-1 text-right font-quant"
                />
              </label>
              {d.stack.length > 0 && (parseNum(d.rom) ?? 0) <= 0 && (
                <p className="mt-1 text-[0.6rem] text-rose">
                  rom missing — volume needs the sweep range, nothing is guessed
                </p>
              )}
            </div>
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
                {/* band mode has no weight — a typed kg would be silently
                    discarded, so the field simply is not there (review F10) */}
                {!d.bands && (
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
                )}
                {d.bands && (
                  <span className="flex flex-1 items-center gap-1 text-[0.6rem] text-ink-soft">
                    {setPreviewJ(d, equipmentList, parseNum(s.reps) ?? 0) != null ? (
                      <>
                        ≈
                        {Math.round(
                          (setPreviewJ(d, equipmentList, parseNum(s.reps) ?? 0) as number) * 100,
                        ) / 100}{' '}
                        J — estimate, from band specs
                      </>
                    ) : (
                      '—'
                    )}
                  </span>
                )}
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
            .map(
              (e) =>
                `${e.name} ${e.sets
                  .map((s) => {
                    if (s.equipment == null) return `${s.reps}×${s.kg}`;
                    // band sets report honest estimates, never measurements
                    const est = Math.round(s.volumeJ ?? 0);
                    const meanKg =
                      s.meanForceN != null
                        ? Math.round((s.meanForceN / NEWTONS_PER_KG) * 10) / 10
                        : null;
                    return `${s.reps} reps${s.volumeJ != null ? ` (${est} J${meanKg != null ? `, mean ${meanKg} kgf` : ''} — estimate, from band specs)` : ''}`;
                  })
                  .join(' / ')}`,
            )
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
  const bandVolume = stats.data?.bandVolume ?? [];
  // the picker lists weight-PR exercises and band-only exercises alike
  const exerciseNames = [
    ...new Set([...repMaxes.map((s) => s.exercise), ...bandVolume.map((s) => s.exercise)]),
  ];
  const pickedName = picked ?? exerciseNames[0];
  const series = repMaxes.find((s) => s.exercise === pickedName);
  const chartPoints =
    series?.points.map((p) => ({
      date: fmtDate(p.date),
      e1rm: p.e1rm !== null ? Math.round(p.e1rm * 10) / 10 : null,
      reps: p.reps,
    })) ?? [];
  const hasE1rm = chartPoints.some((p) => p.e1rm !== null);
  const bandSeries = bandVolume.find((s) => s.exercise === pickedName);
  const bandPoints =
    bandSeries?.points.map((p) => ({
      date: fmtDate(p.date),
      volumeJ: p.volumeJ !== null ? Math.round(p.volumeJ * 10) / 10 : null,
    })) ?? [];
  const hasBandVolume = bandPoints.some((p) => p.volumeJ !== null);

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
      {exerciseNames.length > 0 && (
        <>
          <select
            value={pickedName ?? ''}
            onChange={(e) => setPicked(e.target.value)}
            className="mt-2 w-full rounded-xl border border-line bg-card px-3 py-2 text-sm"
            aria-label="exercise"
          >
            {exerciseNames.map((name) => {
              const weight = repMaxes.find((s) => s.exercise === name);
              return (
                <option key={name} value={name}>
                  {name}
                  {weight != null
                    ? weight.bestE1rm !== null
                      ? ` — best e1RM ${Math.round(weight.bestE1rm * 10) / 10} kg`
                      : ' — bodyweight'
                    : ' — bands'}
                </option>
              );
            })}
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

          {bandSeries != null && hasBandVolume && (
            <div className="mt-2 rounded-2xl border border-line bg-card p-2 pt-4">
              <div className="flex items-baseline justify-between gap-2 px-3">
                <span className="text-sm font-medium">band volume</span>
                <span className="text-[0.6rem] text-ink-soft">
                  estimate — from band specs · band sets never enter the weight PRs above
                </span>
              </div>
              <div className="h-40 w-full">
                <ResponsiveContainer>
                  <LineChart data={bandPoints} margin={{ top: 4, right: 12, bottom: 0, left: -14 }}>
                    <CartesianGrid stroke="var(--line)" strokeDasharray="2 4" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: 'var(--ink-soft)' }} />
                    <YAxis tick={{ fontSize: 10, fill: 'var(--ink-soft)' }} width={44} />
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
                      name="volume (J)"
                      dataKey="volumeJ"
                      stroke="var(--pulse)"
                      strokeWidth={2.5}
                      dot={{ r: 3, fill: 'var(--pulse)' }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
          {bandSeries != null && !hasBandVolume && (
            <p className="mt-1 text-xs text-ink-soft">
              band sets logged, but the force basis is missing — add the band's spec to the
              equipment list and volume starts charting (old sets stay uncomputed)
            </p>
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

      <EquipmentSection />
    </div>
  );
}

/**
 * The owner's equipment list (P18): user-authored rows, bands first with
 * their force ranges, an honest "estimate" posture everywhere. The add/edit
 * inputs take the numbers off the band's printed labeling or a luggage
 * scale — no settings gate, no bundled catalog.
 */
function EquipmentSection(): React.ReactElement {
  const utils = trpc.useUtils();
  const equipmentQuery = trpc.equipment.list.useQuery();
  const createMutation = trpc.equipment.create.useMutation({
    onSuccess: () => {
      void utils.equipment.list.invalidate();
      void utils.workouts.active.invalidate();
    },
  });
  const updateMutation = trpc.equipment.update.useMutation({
    onSuccess: () => {
      void utils.equipment.list.invalidate();
      void utils.workouts.active.invalidate();
    },
  });
  const deleteMutation = trpc.equipment.delete.useMutation({
    onSuccess: () => void utils.equipment.list.invalidate(),
  });

  // editing an existing band's spec (round-2 F3): the correction path the
  // snapshot rule assumes — logged volumes are untouched, future sets use the
  // corrected numbers. null = the "add a band" form, not an edit.
  const [editingId, setEditingId] = useState<number | null>(null);
  const [label, setLabel] = useState('');
  const [minKg, setMinKg] = useState('');
  const [maxKg, setMaxKg] = useState('');
  const [restMm, setRestMm] = useState('');
  const [maxMm, setMaxMm] = useState('');

  const items = equipmentQuery.data ?? [];
  const specFilled =
    minKg.trim() !== '' &&
    maxKg.trim() !== '' &&
    restMm.trim() !== '' &&
    maxMm.trim() !== '' &&
    Number(maxMm) > Number(restMm) &&
    Number(maxKg) >= Number(minKg);

  const submit = (): void => {
    if (label.trim() === '' || !specFilled) return;
    const bandSpec = {
      minForceN: Number(minKg) * NEWTONS_PER_KG,
      maxForceN: Number(maxKg) * NEWTONS_PER_KG,
      restLengthMm: Number(restMm),
      maxElongationMm: Number(maxMm),
    };
    if (editingId !== null) {
      // the correction path the snapshot rule assumes: logged volumes stay,
      // future sets use the corrected numbers
      updateMutation.mutate({ id: editingId, bandSpec });
    } else {
      createMutation.mutate({ label: label.trim(), kind: 'band', bandSpec });
    }
    setEditingId(null);
    setLabel('');
    setMinKg('');
    setMaxKg('');
    setRestMm('');
    setMaxMm('');
  };

  /** Load a band's spec into the form for correction (round-2 F3). */
  const startEdit = (item: EquipmentItem): void => {
    const spec = item.bandSpec;
    if (spec == null) return;
    setEditingId(item.id);
    setLabel(item.label);
    setMinKg(String(Math.round((spec.minForceN / NEWTONS_PER_KG) * 10) / 10));
    setMaxKg(String(Math.round((spec.maxForceN / NEWTONS_PER_KG) * 10) / 10));
    setRestMm(String(spec.restLengthMm));
    setMaxMm(String(spec.maxElongationMm));
  };

  return (
    <>
      <h2 className="mt-6 font-display text-base font-semibold">Equipment</h2>
      <p className="mt-0.5 text-[0.65rem] text-ink-soft">
        your bands, the numbers off their printed labeling — estimates, never scientific claims ·
        sorted by the force that starts the rep
      </p>
      <ul className="mt-2 space-y-1.5">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center justify-between gap-2 rounded-xl bg-ink-soft/10 p-2 text-xs"
          >
            <span>
              <span className="font-medium">{item.label}</span>
              {item.bandSpec != null && (
                <span className="text-ink-soft">
                  {' '}
                  · {forceRangeKgLabel(item.bandSpec)} · rest {item.bandSpec.restLengthMm} mm · max{' '}
                  {item.bandSpec.maxElongationMm} mm
                </span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {item.bandSpec != null && (
                <button
                  type="button"
                  onClick={() => startEdit(item)}
                  className="rounded-lg border border-line px-2 py-0.5 text-[0.65rem] text-ink-soft"
                >
                  {editingId === item.id ? 'editing' : 'edit'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  // deleting a band logged sets reference basis-blanks their
                  // future re-derivation — make that an explicit choice
                  if (
                    window.confirm(
                      `remove ${item.label}? logged band sets keep their stored volume, but re-deriving them later will find no basis`,
                    )
                  ) {
                    deleteMutation.mutate({ id: item.id });
                  }
                }}
                className="rounded-lg border border-line px-2 py-0.5 text-[0.65rem] text-ink-soft"
              >
                remove
              </button>
            </span>
          </li>
        ))}
        {items.length === 0 && (
          <li className="rounded-xl bg-ink-soft/10 p-3 text-center text-xs text-ink-soft">
            no equipment yet — a band needs its printed kg range and lengths
          </li>
        )}
      </ul>

      <div className="mt-2 rounded-2xl border border-line bg-card p-3">
        <p className="text-[0.65rem] font-medium">
          {editingId !== null
            ? 'edit this band — logged volumes keep their snapshots'
            : 'add a band'}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="label"
            className="min-w-28 flex-1 rounded-lg border border-line bg-card px-2 py-1"
          />
          <label className="flex items-center gap-1">
            <span className="text-[0.6rem] text-ink-soft">min kg</span>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min={0}
              value={minKg}
              onChange={(e) => setMinKg(e.target.value)}
              className="w-16 rounded-lg border border-line bg-card px-2 py-1 text-right font-quant"
            />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-[0.6rem] text-ink-soft">max kg</span>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min={0}
              value={maxKg}
              onChange={(e) => setMaxKg(e.target.value)}
              className="w-16 rounded-lg border border-line bg-card px-2 py-1 text-right font-quant"
            />
          </label>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          <label className="flex items-center gap-1">
            <span className="text-[0.6rem] text-ink-soft">rest mm</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              value={restMm}
              onChange={(e) => setRestMm(e.target.value)}
              className="w-20 rounded-lg border border-line bg-card px-2 py-1 text-right font-quant"
            />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-[0.6rem] text-ink-soft">max mm</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              value={maxMm}
              onChange={(e) => setMaxMm(e.target.value)}
              className="w-20 rounded-lg border border-line bg-card px-2 py-1 text-right font-quant"
            />
          </label>
          <button
            type="button"
            disabled={
              label.trim() === '' ||
              !specFilled ||
              createMutation.isPending ||
              updateMutation.isPending
            }
            onClick={submit}
            className="rounded-lg bg-pulse px-3 py-1.5 font-medium text-white disabled:opacity-40"
          >
            {editingId !== null ? 'save correction' : 'add'}
          </button>
          {editingId !== null && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setLabel('');
                setMinKg('');
                setMaxKg('');
                setRestMm('');
                setMaxMm('');
              }}
              className="rounded-lg border border-line px-3 py-1.5 text-xs text-ink-soft"
            >
              cancel
            </button>
          )}
        </div>
        {createMutation.isError && (
          <p className="mt-1 text-[0.65rem] text-rose">{createMutation.error.message}</p>
        )}
        {updateMutation.isError && (
          <p className="mt-1 text-[0.65rem] text-rose">{updateMutation.error.message}</p>
        )}
        {label.trim() !== '' && !specFilled && (
          <p className="mt-1 text-[0.6rem] text-ink-soft">
            fill min/max kg and rest/max mm (max above rest) — a band without its printed numbers
            can't chart
          </p>
        )}
      </div>
    </>
  );
}

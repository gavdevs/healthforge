import { FAST_PROTOCOLS, type FastProtocol, type FastView } from '@healthforge/shared/schemas';
import { useEffect, useState } from 'react';
import {
  formatClock,
  formatDurationMin,
  formatElapsedClock,
  formatMl,
  toLocalInputValue,
} from '../lib/trackers';
import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';
import { SheetFrame } from './FoodSearchSheet';

// The P6 small trackers (FR-6/FR-7, spec §2.9): the dashboard's water and
// fasting cards. One tap adds a glass; one tap starts or ends a fast. No
// streaks, no badges, no zone screens — Zero's lesson, kept.

const WATER_PRESETS = [250, 500, 750] as const;

export function WaterCard({ date }: { date: string }): React.ReactElement {
  const utils = trpc.useUtils();
  const display = useUnitsDisplay();
  const day = trpc.trackers.waterDay.useQuery({ date });
  const week = trpc.trackers.waterHistory.useQuery({ days: 7 });

  const log = trpc.trackers.waterLog.useMutation({
    onSuccess: () => {
      void utils.trackers.waterDay.invalidate({ date });
      void utils.trackers.waterHistory.invalidate();
      void utils.weekly.dayStatus.invalidate();
    },
  });
  const remove = trpc.trackers.waterDelete.useMutation({
    onSuccess: () => {
      void utils.trackers.waterDay.invalidate({ date });
      void utils.trackers.waterHistory.invalidate();
    },
  });
  const setGoal = trpc.trackers.waterSetGoal.useMutation({
    onSuccess: () => {
      void utils.trackers.waterDay.invalidate({ date });
      void utils.weekly.dayStatus.invalidate();
      setGoalDraft(null);
    },
  });

  const [goalDraft, setGoalDraft] = useState<string | null>(null);
  const ml = day.data?.ml ?? 0;
  const goalMl = day.data?.goalMl ?? 2_500;
  const pct = Math.min(100, (ml / goalMl) * 100);

  const weekMax = Math.max(1, ...(week.data ?? []).map((d) => d.ml));

  return (
    <section className="rounded-ui border border-line bg-card p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-base font-semibold">Water</h2>
        <button
          type="button"
          onClick={() => setGoalDraft(goalDraft === null ? String(goalMl) : null)}
          className="text-[0.65rem] text-ink-soft"
          title="Edit the daily goal"
        >
          goal {formatMl(goalMl, display)}
        </button>
      </div>

      {goalDraft !== null && (
        <form
          className="mt-2 flex items-center gap-2 text-xs"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = Number(goalDraft);
            if (Number.isFinite(parsed) && parsed > 0) setGoal.mutate({ goalMl: parsed });
          }}
        >
          <input
            type="number"
            min={1}
            max={10000}
            value={goalDraft}
            onChange={(e) => setGoalDraft(e.target.value)}
            className="w-24 rounded-ui border border-line bg-card px-2 py-1"
            aria-label="Daily water goal in ml"
          />
          <span className="text-ink-soft">ml/day</span>
          <button
            type="submit"
            disabled={setGoal.isPending}
            className="rounded-ui bg-pulse-deep px-3 py-1 font-medium text-white disabled:opacity-50"
          >
            save
          </button>
        </form>
      )}

      <div className="mt-1 flex items-baseline gap-2">
        <span className="font-quant text-2xl font-semibold">{formatMl(ml, display)}</span>
        <span className="text-xs text-ink-soft">of {formatMl(goalMl, display)}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden water-meter-mark bg-line">
        <div
          className={`h-full water-meter-mark ${pct >= 100 ? 'bg-pulse' : 'bg-pulse/70'}`}
          style={{ width: `${pct}%` }}
          aria-hidden
        />
      </div>

      <div className="mt-3 flex gap-2">
        {WATER_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => log.mutate({ date, ml: preset })}
            disabled={log.isPending}
            className="flex-1 rounded-ui border border-line px-2 py-2 text-sm font-medium active:bg-pulse/5 disabled:opacity-40"
          >
            +{preset} ml
          </button>
        ))}
      </div>
      {log.error && <p className="mt-1 text-xs text-ember">{log.error.message}</p>}

      {day.data && day.data.entries.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {day.data.entries.map((entry) => (
            <li
              key={entry.id}
              className="flex items-center gap-1 rounded-ui bg-ink-soft/10 px-2 py-0.5 text-xs"
            >
              <span className="font-quant">{entry.ml}</span>
              <button
                type="button"
                aria-label={`Remove ${entry.ml} ml`}
                onClick={() => remove.mutate({ id: entry.id })}
                className="text-ink-soft hover:text-ember"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex items-end gap-1" role="img" aria-label="Water, last 7 days">
        {(week.data ?? []).map((d) => (
          <div key={d.date} className="flex-1" title={`${d.date}: ${formatMl(d.ml, display)}`}>
            <div
              className={`water-history-mark ${d.date === date ? 'bg-pulse' : 'bg-pulse/40'}`}
              style={{ height: `${Math.max(2, (d.ml / weekMax) * 28)}px` }}
              aria-hidden
            />
          </div>
        ))}
      </div>
      <p className="mt-1 text-[0.6rem] text-ink-soft">last 7 days · per-day total</p>
    </section>
  );
}

export function FastCard(): React.ReactElement {
  const utils = trpc.useUtils();
  const open = trpc.trackers.fastOpen.useQuery();
  const list = trpc.trackers.fastList.useQuery({ limit: 6 });

  const start = trpc.trackers.fastStart.useMutation({
    onSuccess: () => {
      void utils.trackers.fastOpen.invalidate();
      void utils.trackers.fastList.invalidate();
      void utils.weekly.dayStatus.invalidate();
    },
  });
  const end = trpc.trackers.fastEnd.useMutation({
    onSuccess: () => {
      void utils.trackers.fastOpen.invalidate();
      void utils.trackers.fastList.invalidate();
      void utils.weekly.dayStatus.invalidate();
    },
  });

  const [now, setNow] = useState(() => Date.now());
  const running = open.data !== null && open.data !== undefined && open.data.endedAtMs === null;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [running]);

  const [editing, setEditing] = useState<FastView | null>(null);

  const openFast = open.data ?? null;

  return (
    <section className="rounded-ui border border-line bg-card p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-base font-semibold">Fasting</h2>
        {openFast !== null && running && (
          <span className="text-[0.65rem] text-pulse-deep">running</span>
        )}
      </div>

      {open.isLoading ? (
        <p className="mt-2 text-xs text-ink-soft">…</p>
      ) : openFast !== null ? (
        <div>
          <p className="font-quant text-3xl font-semibold tabular-nums">
            {formatElapsedClock(openFast.startedAtMs, now)}
          </p>
          <p className="mt-0.5 text-xs text-ink-soft">
            started {formatClock(openFast.startedAtMs)} ·{' '}
            {FAST_PROTOCOLS.find((p) => p.key === openFast.protocol)?.label ?? openFast.protocol}
          </p>
          <button
            type="button"
            onClick={() => end.mutate({})}
            disabled={end.isPending}
            className="mt-2 w-full rounded-ui bg-pulse px-3 py-2 text-sm font-medium text-white disabled:opacity-40"
          >
            end fast
          </button>
          {end.error && <p className="mt-1 text-xs text-ember">{end.error.message}</p>}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {FAST_PROTOCOLS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              title={preset.description}
              onClick={() => start.mutate({ protocol: preset.key })}
              disabled={start.isPending}
              className="rounded-ui border border-line px-3 py-1.5 text-xs font-medium active:bg-pulse/5 disabled:opacity-40"
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}
      {start.error && <p className="mt-1 text-xs text-ember">{start.error.message}</p>}

      <ul className="mt-3 space-y-1">
        {(list.data ?? []).map((fast) => (
          <li key={fast.id}>
            <button
              type="button"
              onClick={() => setEditing(fast)}
              className="flex w-full items-center justify-between gap-2 rounded-ui px-2 py-1 text-left text-xs active:bg-pulse/5"
            >
              <span className="text-ink-soft">
                {FAST_PROTOCOLS.find((p) => p.key === fast.protocol)?.label ?? fast.protocol}
                {' · '}
                {fast.endedAtMs !== null
                  ? `${formatClock(fast.startedAtMs)} → ${formatClock(fast.endedAtMs)}`
                  : `since ${formatClock(fast.startedAtMs)}`}
              </span>
              <span className="font-quant">
                {fast.endedAtMs !== null && fast.durationMin !== null
                  ? formatDurationMin(fast.durationMin)
                  : running && openFast?.id === fast.id
                    ? formatElapsedClock(fast.startedAtMs, now)
                    : '—'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {(list.data ?? []).length === 0 && (
        <p className="mt-2 text-xs text-ink-soft">no fasts yet — one tap starts one.</p>
      )}
      <p className="mt-2 text-[0.6rem] text-ink-soft">tap a row to edit its timestamps</p>

      {editing !== null && (
        <FastEditSheet
          fast={editing}
          onClose={() => {
            setEditing(null);
            void utils.trackers.fastList.invalidate();
            void utils.trackers.fastOpen.invalidate();
          }}
        />
      )}
    </section>
  );
}

/** Editable timestamps (FR-6): fix a mis-logged fast's times or protocol. */
function FastEditSheet({
  fast,
  onClose,
}: {
  fast: FastView;
  onClose: () => void;
}): React.ReactElement {
  const update = trpc.trackers.fastUpdate.useMutation({
    onSuccess: () => onClose(),
  });
  const remove = trpc.trackers.fastDelete.useMutation({
    onSuccess: () => onClose(),
  });

  const [startedAt, setStartedAt] = useState(() => toLocalInputValue(fast.startedAtMs));
  const [endedAt, setEndedAt] = useState(() =>
    fast.endedAtMs !== null ? toLocalInputValue(fast.endedAtMs) : '',
  );
  const [protocol, setProtocol] = useState<FastProtocol>(fast.protocol);
  const [notes, setNotes] = useState(fast.notes ?? '');

  return (
    <SheetFrame title="Edit fast" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          update.mutate({
            id: fast.id,
            startedAt,
            endedAt: endedAt === '' ? null : endedAt,
            protocol,
            notes: notes === '' ? null : notes,
          });
        }}
      >
        <label className="block text-xs">
          <span className="text-ink-soft">start</span>
          <input
            type="datetime-local"
            value={startedAt}
            onChange={(e) => setStartedAt(e.target.value)}
            className="mt-1 w-full rounded-ui border border-line bg-card px-2 py-1.5"
          />
        </label>
        <label className="block text-xs">
          <span className="text-ink-soft">end — empty keeps the fast running</span>
          <input
            type="datetime-local"
            value={endedAt}
            onChange={(e) => setEndedAt(e.target.value)}
            className="mt-1 w-full rounded-ui border border-line bg-card px-2 py-1.5"
          />
        </label>
        <label className="block text-xs">
          <span className="text-ink-soft">protocol</span>
          <select
            value={protocol}
            onChange={(e) => setProtocol(e.target.value as FastProtocol)}
            className="mt-1 w-full rounded-ui border border-line bg-card px-2 py-1.5"
          >
            {FAST_PROTOCOLS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label} — {p.description}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-xs">
          <span className="text-ink-soft">notes</span>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={500}
            className="mt-1 w-full rounded-ui border border-line bg-card px-2 py-1.5"
          />
        </label>

        {(update.error ?? remove.error) && (
          <p className="text-xs text-ember">
            {(update.error ?? remove.error)?.message ?? 'something went wrong'}
          </p>
        )}

        <div className="flex gap-2 pt-1">
          <button
            type="submit"
            disabled={update.isPending}
            className="flex-1 rounded-ui bg-pulse px-3 py-2 text-sm font-medium text-white disabled:opacity-40"
          >
            save
          </button>
          <button
            type="button"
            onClick={() => remove.mutate({ id: fast.id })}
            disabled={remove.isPending}
            className="rounded-ui border border-line px-3 py-2 text-sm text-ink-soft disabled:opacity-40"
          >
            delete
          </button>
        </div>
      </form>
    </SheetFrame>
  );
}

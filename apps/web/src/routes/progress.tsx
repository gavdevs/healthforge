import {
  BODY_METRICS,
  type PhotoPose,
  type ProgressEntryView,
  type UnitsDisplay,
} from '@healthforge/shared/schemas';
import {
  cmToIn,
  formatLengthCm,
  formatNumber,
  formatRateKgPerWeek,
  formatWeightKg,
  kgToLb,
  lbToKg,
} from '@healthforge/shared/utils';
import { createFileRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { buildCompareModel } from '../lib/progressCompare';
import { trpc } from '../lib/trpc';
import { useUnitsDisplay } from '../lib/units';

// Progress (FR-4 trend + FR-5 photos, spec §2.4/§2.8): the weight trend
// stays the page's spine; P4 adds the dated progress entries — up to three
// pose-tagged photos (front/side/back), optional tape metrics, and the
// two-date compare. Photos serve from the app's own /media route; they
// never transit MCP by design (the coach surface is text-only numbers).
//
// P12: every readout honours the US/metric display preference (storage stays
// kg/cm); the weigh-in field takes the display unit and converts at submit.

const POSE_COLORS: Record<PhotoPose, string> = {
  front: 'bg-pulse/10 text-pulse-deep',
  side: 'bg-ember/10 text-ember',
  back: 'bg-ink-soft/10 text-ink',
};

function fmtRate(rate: number | null, display: UnitsDisplay): string {
  if (rate === null) return '—';
  return formatRateKgPerWeek(rate, display);
}

/** A tape metric for display: cm converts to inches in US, % stays %. */
function tapeText(unit: string, value: number, display: UnitsDisplay): string {
  if (unit === 'cm') return formatLengthCm(value, display);
  return `${formatNumber(value, 1)}${unit}`;
}

/** A tape metric's delta, in the display unit only (the row states the unit). */
function tapeDeltaText(unit: string, delta: number, display: UnitsDisplay): string {
  const sign = delta > 0 ? '+' : '';
  if (unit === 'cm') {
    return display === 'us'
      ? `${sign}${formatNumber(cmToIn(delta), 1)} in`
      : `${sign}${formatNumber(delta, 1)} cm`;
  }
  return `${sign}${formatNumber(delta, 1)}${unit}`;
}

function shortDate(key: string): string {
  return key.slice(5).replace('-', '/');
}

function prettyDate(key: string): string {
  const [y, m, d] = key.split('-');
  return `${m}/${d}/${y}`;
}

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export const Route = createFileRoute('/progress')({
  component: ProgressPage,
});

interface UploadStatus {
  pose: PhotoPose;
  ok: boolean;
  message: string;
}

function ProgressPage(): React.ReactElement {
  const utils = trpc.useUtils();
  const series = trpc.weight.series.useQuery({ days: 90 });
  const entries = trpc.progress.list.useQuery();
  const logWeight = trpc.weight.log.useMutation({
    onSuccess: () => {
      void utils.weight.series.invalidate();
      setKgText('');
    },
  });
  const display = useUnitsDisplay();
  const unit: 'kg' | 'lb' = display === 'us' ? 'lb' : 'kg';
  const setDisplay = trpc.settings.setUnitsDisplay.useMutation({
    onSuccess: () => {
      void utils.settings.getUnitsDisplay.invalidate();
      void utils.weight.series.invalidate();
    },
  });
  const saveEntry = trpc.progress.entry.useMutation({
    onSuccess: () => {
      void utils.progress.list.invalidate();
    },
  });
  const setMetric = trpc.progress.setMetric.useMutation({
    onSuccess: () => {
      void utils.progress.list.invalidate();
      setMetricDraft({ metric: 'waist', value: '' });
    },
  });
  const removeMetric = trpc.progress.deleteMetric.useMutation({
    onSuccess: () => {
      void utils.progress.list.invalidate();
    },
  });
  const removePhoto = trpc.progress.deletePhoto.useMutation({
    onSuccess: () => {
      void utils.progress.list.invalidate();
    },
  });
  const removeEntry = trpc.progress.deleteEntry.useMutation({
    onSuccess: () => {
      void utils.progress.list.invalidate();
    },
  });

  const [kgText, setKgText] = useState('');
  const [entryDate, setEntryDate] = useState(todayLocal());
  const [notesText, setNotesText] = useState('');
  const [pickedFiles, setPickedFiles] = useState<Partial<Record<PhotoPose, File>>>({});
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadResults, setUploadResults] = useState<UploadStatus[]>([]);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [metricDraft, setMetricDraft] = useState<{ metric: string; value: string }>({
    metric: 'waist',
    value: '',
  });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const list = entries.data ?? [];
  const dates = list.map((e) => e.date);
  const [leftDate, setLeftDate] = useState<string>('');
  const [rightDate, setRightDate] = useState<string>('');
  const effectiveLeft = leftDate || dates[dates.length - 1] || '';
  const effectiveRight = rightDate || dates[0] || '';
  const leftEntry = list.find((e) => e.date === effectiveLeft) ?? null;
  const rightEntry = list.find((e) => e.date === effectiveRight) ?? null;
  const compare = useMemo(
    () =>
      leftEntry !== null && rightEntry !== null && leftEntry !== rightEntry
        ? buildCompareModel(leftEntry, rightEntry)
        : null,
    [leftEntry, rightEntry],
  );

  const toDisplay = (kg: number): number => (unit === 'lb' ? kgToLb(kg) : kg);
  const parseInput = (v: string): number | null => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    return unit === 'lb' ? lbToKg(n) : n;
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

  async function submitPhotos(): Promise<void> {
    const poses = (['front', 'side', 'back'] as const).filter((p) => pickedFiles[p] !== undefined);
    setUploadBusy(true);
    setUploadResults([]);
    const results: UploadStatus[] = [];
    try {
      // the notes upsert creates the dated entry even when no photo is picked
      if (notesText.trim() !== '' || poses.length === 0) {
        saveEntry.mutate({
          date: entryDate,
          notes: notesText.trim() !== '' ? notesText.trim() : null,
        });
      }
      for (const pose of poses) {
        const file = pickedFiles[pose];
        if (file === undefined) continue;
        const form = new FormData();
        form.append('date', entryDate);
        form.append('pose', pose);
        form.append('file', file);
        try {
          const res = await fetch('/api/progress/photo', { method: 'POST', body: form });
          if (res.ok) {
            results.push({ pose, ok: true, message: 'stored' });
          } else {
            const body = (await res.json().catch(() => null)) as {
              error?: { message?: string };
            } | null;
            results.push({
              pose,
              ok: false,
              message: body?.error?.message ?? `upload failed (${res.status})`,
            });
          }
        } catch (err) {
          results.push({
            pose,
            ok: false,
            message: err instanceof Error ? err.message : 'upload failed',
          });
        }
      }
    } finally {
      setUploadResults(results);
      setUploadBusy(false);
      setPickedFiles({});
      void utils.progress.list.invalidate();
    }
  }

  return (
    <div className="px-5 pt-6 pb-4">
      <h1 className="font-display text-xl font-semibold">Progress</h1>
      <p className="mt-1 text-xs text-ink-soft">
        weight trend + dated progress photos · monthly cadence, same time of day, beats frequency
      </p>

      {/* weigh-in */}
      <div className="mt-4 rounded-2xl border border-line bg-card p-4">
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
            today's weigh-in
          </span>
          <div className="flex gap-1 text-xs">
            {(['us', 'metric'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDisplay.mutate({ display: d })}
                className={`rounded-full border px-2.5 py-0.5 ${
                  display === d
                    ? 'border-pulse bg-pulse/10 text-pulse-deep'
                    : 'border-line text-ink-soft'
                }`}
              >
                {d === 'us' ? 'US' : 'metric'}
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
            last: {formatWeightKg(latest.kg, display)} on {latest.date}
          </p>
        )}
      </div>

      {/* readouts */}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-line bg-card p-4">
          <p className="text-xs font-semibold tracking-wide text-ink-soft uppercase">trend now</p>
          <p className="mt-1 font-quant text-2xl font-semibold">
            {latestTrend != null ? formatNumber(latestTrend, 1) : '—'}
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
            {fmtRate(rate, display)}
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

      {/* new progress entry */}
      <div className="mt-5 rounded-2xl border border-line bg-card p-4">
        <p className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
          new progress entry
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            type="date"
            value={entryDate}
            onChange={(e) => setEntryDate(e.target.value)}
            className="rounded-xl border border-line bg-paper px-3 py-2 text-sm"
          />
          <input
            type="text"
            placeholder="notes (optional) — morning light, empty stomach…"
            value={notesText}
            onChange={(e) => setNotesText(e.target.value)}
            className="min-w-40 flex-1 rounded-xl border border-line bg-paper px-3 py-2 text-sm focus:border-pulse focus:outline-none"
          />
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {(['front', 'side', 'back'] as const).map((pose) => (
            <label
              key={pose}
              className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-dashed p-3 text-center text-xs ${
                pickedFiles[pose] ? 'border-pulse bg-pulse/5' : 'border-line'
              }`}
            >
              <span
                className={`rounded-full px-2 py-0.5 font-semibold uppercase ${POSE_COLORS[pose]}`}
              >
                {pose}
              </span>
              <span className="truncate text-[0.65rem] text-ink-soft">
                {pickedFiles[pose]?.name ?? 'choose photo'}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file !== undefined) {
                    setPickedFiles((prev) => ({ ...prev, [pose]: file }));
                  }
                  e.target.value = '';
                }}
              />
            </label>
          ))}
        </div>
        <button
          type="button"
          disabled={uploadBusy || (posesEmpty(pickedFiles) && notesText.trim() === '')}
          onClick={() => {
            void submitPhotos();
          }}
          className="mt-2 w-full rounded-xl bg-pulse px-4 py-2 font-medium text-white disabled:opacity-40"
        >
          {uploadBusy ? 'storing…' : 'Save entry'}
        </button>
        {uploadResults.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs">
            {uploadResults.map((r) => (
              <li key={r.pose} className={r.ok ? 'text-check' : 'text-rose'}>
                {r.pose}: {r.message}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[0.65rem] leading-relaxed text-ink-soft">
          stored on this server only — metadata stripped at ingest, thumbnails generated here;
          photos never leave the data dir and are unreachable from chat.
        </p>
      </div>

      {/* tape metric editor */}
      <div className="mt-3 rounded-2xl border border-line bg-card p-4">
        <p className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
          tape metric for this date
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <select
            value={metricDraft.metric}
            onChange={(e) => setMetricDraft((d) => ({ ...d, metric: e.target.value }))}
            className="rounded-xl border border-line bg-paper px-3 py-2 text-sm"
          >
            {BODY_METRICS.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label} ({m.unit})
              </option>
            ))}
          </select>
          <input
            type="number"
            inputMode="decimal"
            step="any"
            min={0}
            placeholder={metricDraft.metric === 'bodyFatPct' ? '18.2' : '96.5'}
            value={metricDraft.value}
            onChange={(e) => setMetricDraft((d) => ({ ...d, value: e.target.value }))}
            className="w-28 rounded-xl border border-line bg-paper px-3 py-2 text-right text-sm focus:border-pulse focus:outline-none"
          />
          <button
            type="button"
            disabled={
              !(Number(metricDraft.value) > 0) ||
              !/^\d{4}-\d{2}-\d{2}$/.test(entryDate) ||
              setMetric.isPending
            }
            onClick={() => {
              setMetric.mutate({
                date: entryDate,
                metric: metricDraft.metric as (typeof BODY_METRICS)[number]['key'],
                value: Number(metricDraft.value),
              });
            }}
            className="rounded-xl bg-pulse px-4 py-2 font-medium text-white disabled:opacity-40"
          >
            {setMetric.isPending ? '…' : 'Save metric'}
          </button>
        </div>
        {setMetric.isError && <p className="mt-1 text-xs text-rose">{setMetric.error.message}</p>}
      </div>

      {/* the photo timeline */}
      <h2 className="mt-6 font-display text-lg font-semibold">Photo timeline</h2>
      {entries.isLoading && <p className="mt-2 text-sm text-ink-soft">loading…</p>}
      {list.length === 0 && !entries.isLoading && (
        <p className="mt-2 rounded-2xl border border-line bg-card p-6 text-center text-sm text-ink-soft">
          No progress entries yet — upload front/side/back above and they land here, newest first.
        </p>
      )}
      <div className="mt-3 space-y-3">
        {list.map((entry) => (
          <EntryCard
            key={entry.date}
            entry={entry}
            display={display}
            onDeleteMetric={(metric) => removeMetric.mutate({ date: entry.date, metric })}
            onDeletePhoto={(pose) => removePhoto.mutate({ date: entry.date, pose })}
            onDeleteEntry={() => {
              if (confirmDelete === entry.date) {
                removeEntry.mutate({ date: entry.date });
                setConfirmDelete(null);
              } else {
                setConfirmDelete(entry.date);
              }
            }}
            confirmDelete={confirmDelete === entry.date}
            onOpen={(src, alt) => setLightbox({ src, alt })}
          />
        ))}
      </div>

      {/* the compare view */}
      <h2 className="mt-6 font-display text-lg font-semibold">Compare two dates</h2>
      {dates.length < 2 ? (
        <p className="mt-2 rounded-2xl border border-line bg-card p-6 text-center text-sm text-ink-soft">
          Two dated entries unlock the side-by-side compare.
        </p>
      ) : (
        <div className="mt-3 rounded-2xl border border-line bg-card p-4">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <select
              value={effectiveLeft}
              onChange={(e) => setLeftDate(e.target.value)}
              className="rounded-xl border border-line bg-paper px-2 py-1.5 text-sm"
            >
              {dates.map((d) => (
                <option key={d} value={d}>
                  {prettyDate(d)}
                </option>
              ))}
            </select>
            <span className="text-xs text-ink-soft">vs</span>
            <select
              value={effectiveRight}
              onChange={(e) => setRightDate(e.target.value)}
              className="rounded-xl border border-line bg-paper px-2 py-1.5 text-sm"
            >
              {dates.map((d) => (
                <option key={d} value={d}>
                  {prettyDate(d)}
                </option>
              ))}
            </select>
          </div>

          {compare === null ? (
            <p className="mt-4 text-center text-xs text-ink-soft">
              both sides point at the same date — pick two different dates to compare.
            </p>
          ) : (
            <>
              <div className="mt-3 space-y-2">
                {compare.rows.map((row) => (
                  <div key={row.pose} className="grid grid-cols-[auto_1fr_1fr] items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[0.65rem] font-semibold uppercase ${POSE_COLORS[row.pose]}`}
                    >
                      {row.pose}
                    </span>
                    <CompareCell
                      photo={row.left}
                      onOpen={(src, alt) => setLightbox({ src, alt })}
                    />
                    <CompareCell
                      photo={row.right}
                      onOpen={(src, alt) => setLightbox({ src, alt })}
                    />
                  </div>
                ))}
              </div>

              {compare.deltas.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
                  {compare.deltas.map((d) => (
                    <span
                      key={d.metric}
                      className={`rounded-full border px-2.5 py-0.5 text-xs ${
                        d.delta < 0
                          ? 'border-pulse/40 bg-pulse/10 text-pulse-deep'
                          : d.delta > 0
                            ? 'border-ember/40 bg-ember/10 text-ember'
                            : 'border-line text-ink-soft'
                      }`}
                    >
                      {d.label}: {tapeText(d.unit, d.left, display)} →{' '}
                      {tapeText(d.unit, d.right, display)} (
                      {tapeDeltaText(d.unit, d.delta, display)})
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <p className="mt-4 px-1 text-xs text-ink-soft">
        Missing weigh-in days are linearly interpolated before smoothing; the mealforge bridge and
        macro history charts arrive with P5/P6.
      </p>

      {lightbox !== null && (
        <button
          type="button"
          aria-label="close"
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <img
            src={lightbox.src}
            alt={lightbox.alt}
            className="max-h-[85dvh] max-w-full rounded-xl object-contain"
          />
        </button>
      )}
    </div>
  );
}

function posesEmpty(picked: Partial<Record<PhotoPose, File>>): boolean {
  return picked.front === undefined && picked.side === undefined && picked.back === undefined;
}

function CompareCell({
  photo,
  onOpen,
}: {
  photo: { path: string; thumbPath: string } | null;
  onOpen: (src: string, alt: string) => void;
}): React.ReactElement {
  if (photo === null) {
    return (
      <div className="flex h-20 items-center justify-center rounded-xl border border-dashed border-line text-[0.65rem] text-ink-soft">
        no photo
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(`/media/photos/${photo.path}`, 'progress view')}
      className="block h-20 overflow-hidden rounded-xl border border-line"
    >
      <img
        src={`/media/photos/${photo.thumbPath}`}
        alt="progress entry thumbnail"
        className="h-full w-full object-cover"
      />
    </button>
  );
}

function EntryCard({
  entry,
  display,
  onDeleteMetric,
  onDeletePhoto,
  onDeleteEntry,
  confirmDelete,
  onOpen,
}: {
  entry: ProgressEntryView;
  display: UnitsDisplay;
  onDeleteMetric: (metric: (typeof BODY_METRICS)[number]['key']) => void;
  onDeletePhoto: (pose: PhotoPose) => void;
  onDeleteEntry: () => void;
  confirmDelete: boolean;
  onOpen: (src: string, alt: string) => void;
}): React.ReactElement {
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-display font-semibold">{prettyDate(entry.date)}</span>
        <button
          type="button"
          onClick={onDeleteEntry}
          className={`rounded-full border px-2.5 py-0.5 text-[0.65rem] ${
            confirmDelete ? 'border-rose bg-rose/10 text-rose' : 'border-line text-ink-soft'
          }`}
        >
          {confirmDelete ? 'tap again to delete' : 'delete entry'}
        </button>
      </div>
      {entry.notes !== null && entry.notes !== '' && (
        <p className="mt-1 text-xs text-ink-soft">{entry.notes}</p>
      )}

      {entry.metrics.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {entry.metrics.map((m) => (
            <button
              key={m.metric}
              type="button"
              title="remove this metric"
              onClick={() => onDeleteMetric(m.metric)}
              className="group rounded-full border border-line bg-paper px-2.5 py-0.5 text-xs"
            >
              <span className="font-semibold text-pulse-deep">
                {BODY_METRICS.find((b) => b.key === m.metric)?.label ?? m.metric}
              </span>{' '}
              {tapeText(m.unit, m.value, display)}
              <span className="ml-1 hidden text-rose group-hover:inline">×</span>
            </button>
          ))}
        </div>
      )}

      {entry.photos.length > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {entry.photos.map((photo) => (
            <div key={photo.id} className="relative">
              <button
                type="button"
                onClick={() =>
                  onOpen(`/media/photos/${photo.path}`, `${entry.date} ${photo.pose} view`)
                }
                className="block h-28 w-full overflow-hidden rounded-xl border border-line"
              >
                <img
                  src={`/media/photos/${photo.thumbPath}`}
                  alt={`${entry.date} ${photo.pose} view`}
                  className="h-full w-full object-cover"
                />
              </button>
              <button
                type="button"
                title={`remove the ${photo.pose} photo`}
                onClick={() => onDeletePhoto(photo.pose)}
                className="absolute top-1 right-1 rounded-full bg-black/50 px-1.5 text-[0.65rem] leading-4 text-white"
              >
                ×
              </button>
              <span className="absolute bottom-1 left-1 rounded-full bg-black/50 px-1.5 text-[0.6rem] leading-4 text-white uppercase">
                {photo.pose}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

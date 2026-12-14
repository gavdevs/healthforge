import { type ExportEnvelope, ExportEnvelopeSchema } from '@healthforge/shared/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { DataSourcesNote } from '../components/DataSourcesNote';
import { trpc } from '../lib/trpc';

// Data ownership (NFR-4): download the full JSON export, restore one into
// this database. The honesty lines ride along in the page and in the export
// file itself — photos ship as metadata only (their bytes live in the data
// dir), and the backup story stays "copy the data dir".

interface StagedImport {
  name: string;
  format: string;
  version: number;
  exportedAt: string;
  totalRows: number;
  perTable: Array<{ table: string; rows: number }>;
  parsed: ExportEnvelope;
}

export const Route = createFileRoute('/data')({
  component: DataPage,
});

function DataPage(): React.ReactElement {
  const utils = trpc.useUtils();
  const exportQuery = trpc.data.export.useQuery(undefined, { enabled: false });
  const runImport = trpc.data.import.useMutation({
    onSuccess: (result) => {
      setResult(result);
      setStaged(null);
      // everything changed — drop every cache the UI holds
      void utils.invalidate();
    },
  });

  const [staged, setStaged] = useState<StagedImport | null>(null);
  const [result, setResult] = useState<{ totalRows: number } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  function downloadExport(): void {
    setFileError(null);
    exportQuery
      .refetch()
      .then(({ data }) => {
        if (data === undefined) return;
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `healthforge-export-${new Date().toISOString().slice(0, 10)}.json`;
        anchor.click();
        URL.revokeObjectURL(url);
      })
      .catch((error: Error) => setFileError(error.message));
  }

  function stageFile(file: File): void {
    setFileError(null);
    setResult(null);
    file
      .text()
      .then((text) => {
        // full validation at staging — the confirm button only appears for a
        // well-formed HealthForge export, and the server re-validates anyway
        const parsed = ExportEnvelopeSchema.parse(JSON.parse(text));
        setStaged({
          name: file.name,
          format: parsed.format,
          version: parsed.version,
          exportedAt: parsed.exportedAt,
          totalRows: Object.values(parsed.tables).reduce(
            (acc, rows) => acc + (rows?.length ?? 0),
            0,
          ),
          perTable: Object.entries(parsed.tables).map(([table, rows]) => ({
            table,
            rows: rows?.length ?? 0,
          })),
          parsed,
        });
      })
      .catch((error: Error) => {
        setStaged(null);
        setFileError(
          error.message.includes('expected')
            ? `not a HealthForge export — ${error.message}`
            : error.message,
        );
      });
  }

  return (
    <div className="page-frame">
      <h1 className="font-display text-xl font-semibold">Data</h1>
      <p className="page-measure mt-1 text-xs text-ink-soft">
        your data, your files — one JSON carries every table; photos ship as metadata only, so the
        backup story stays “copy the data dir”.
      </p>

      <div className="page-split">
        <div className="page-main">
          {/* export */}
          <section className="rounded-ui border border-line bg-card p-4">
            <h2 className="font-display text-base font-semibold">Export</h2>
            <p className="page-measure mt-1 text-xs text-ink-soft">
              foods, diary, weight, body metrics, plans, workouts, recipes + mappings, fasting,
              water, settings — photo metadata, never photo bytes.
            </p>
            <button
              type="button"
              onClick={downloadExport}
              disabled={exportQuery.isFetching}
              className="mt-3 rounded-ui bg-pulse px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
            >
              {exportQuery.isFetching ? 'building…' : 'download export (JSON)'}
            </button>
            {fileError && <p className="mt-2 text-xs text-ember">{fileError}</p>}
          </section>

          {/* import */}
          <section className="rounded-ui border border-line bg-card p-4">
            <h2 className="font-display text-base font-semibold">Import</h2>
            <p className="page-measure mt-1 text-xs text-ink-soft">
              restoring an export{' '}
              <span className="font-medium text-ember">replaces everything</span> in this database —
              it is the “new phone, old data” move, not a merge.
            </p>
            <label className="mt-3 block">
              <span className="text-xs text-ink-soft">an export file</span>
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file !== undefined) stageFile(file);
                  e.target.value = '';
                }}
                className="mt-1 w-full rounded-ui border border-line bg-card px-2 py-1.5 text-xs"
              />
            </label>

            {staged !== null && (
              <div className="mt-3 rounded-ui bg-ink-soft/10 p-3 text-xs">
                <p>
                  <span className="font-medium">{staged.name}</span> — {staged.format} v
                  {staged.version}, exported {staged.exportedAt.slice(0, 10)},{' '}
                  {staged.totalRows.toLocaleString()} rows across {staged.perTable.length} tables.
                </p>
                <p className="mt-1 text-ink-soft">
                  {staged.perTable
                    .filter((t) => t.rows > 0)
                    .map((t) => `${t.table}: ${t.rows}`)
                    .join(' · ')}
                </p>
                <button
                  type="button"
                  onClick={() => runImport.mutate(staged.parsed)}
                  disabled={runImport.isPending}
                  className="mt-2 rounded-ui bg-ember px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
                >
                  {runImport.isPending ? 'restoring…' : 'replace this database with the file'}
                </button>
              </div>
            )}

            {runImport.error && (
              <p className="mt-2 text-xs text-ember">{runImport.error.message}</p>
            )}
            {result !== null && (
              <p className="mt-2 text-xs text-emerald-700">
                restored {result.totalRows.toLocaleString()} rows — every page now reads the
                imported data.
              </p>
            )}
          </section>
        </div>

        <aside className="page-rail" aria-label="sources and the offline food layer">
          <PackStatusPanel />
          <DataSourcesNote />
        </aside>
      </div>
    </div>
  );
}

/**
 * P14: the on-device artifacts' honesty block — serving/missing/corrupt, build
 * date, row count and dataset versions per artifact. A verified-but-old pack
 * still serves; this panel is where its age is visible.
 */
function PackStatusPanel(): React.ReactElement | null {
  const status = trpc.foods.packStatus.useQuery();
  const data = status.data;
  if (data === null || data === undefined) {
    if (status.isLoading) return null;
    return (
      <section className="rounded-ui border border-line bg-card px-3 py-2.5">
        <h2 className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
          Offline food layer
        </h2>
        <p className="mt-1.5 text-xs text-ink-soft">
          no verified pack manifest — live search, cache, and custom foods run exactly as before.
        </p>
      </section>
    );
  }
  const artifacts = [data.foodIndex, data.gtins];
  return (
    <section className="rounded-ui border border-line bg-card px-3 py-2.5">
      <h2 className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
        Offline food layer
      </h2>
      <ul className="mt-1.5 flex flex-col gap-1.5 text-xs text-ink-soft">
        {artifacts.map((art) => (
          <li key={art.key}>
            <span className="font-medium text-ink">
              {art.key === 'foodIndex' ? 'search catalog' : 'barcode pack'}
            </span>{' '}
            — {art.state}
            {art.builtAt !== null && <> · built {art.builtAt.slice(0, 10)}</>}
            {art.rows !== null && <> · {art.rows.toLocaleString()} rows</>}
            {art.datasets.length > 0 && (
              <> · {art.datasets.map((d) => `${d.name} ${d.version}`).join(', ')}</>
            )}
            {art.reason !== null && <> · {art.reason}</>}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[0.7rem] text-ink-soft">
        verified against the committed manifest at boot; a verified-old artifact still serves, and
        age is surfaced here, never hidden.
      </p>
    </section>
  );
}

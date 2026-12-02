// Data ownership (NFR-4): full JSON export and an import that restores into
// a fresh database. Rows pass through raw — column names and stored values
// exactly as SQLite keeps them — so a round-trip is faithful by
// construction. One hard fence: progress photos ship METADATA ONLY (bare
// filenames, re-validated at export time); the bytes stay in the data dir,
// and the backup story stays "copy the data dir" (spec §5/NFR-4).

import type {
  ExportEnvelope,
  ExportRow,
  ExportTable,
  ImportResult,
} from '@healthforge/shared/schemas';
import {
  EXPORT_FORMAT,
  EXPORT_TABLES,
  EXPORT_VERSION,
  ExportEnvelopeSchema,
} from '@healthforge/shared/schemas';
import { TRPCError } from '@trpc/server';

import type { Db } from '../../db/client';
import { SAFE_STORED_FILENAME } from '../progress/photoStore';

export const EXPORT_NOTE =
  'HealthForge export — photos ship as metadata only (bare filenames); the image files live in the data dir beside the SQLite file. Backup remains: copy the data dir.';

/** settings has no id — its natural order is the key */
function orderClause(table: ExportTable): string {
  return table === 'settings' ? 'key' : 'id';
}

/** The export-time photo fence: metadata rows only, never bytes. */
function fencePhotoRows(tables: Record<ExportTable, ExportRow[]>): void {
  for (const row of tables.progress_photos) {
    for (const key of ['path', 'thumb_path'] as const) {
      const value = row[key];
      if (typeof value !== 'string' || !SAFE_STORED_FILENAME.test(value)) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: `photo row ${row.id ?? '?'} carries a non-filename ${key} — refusing to export`,
        });
      }
    }
  }
}

export function exportAll(db: Db): ExportEnvelope {
  const tables: Record<ExportTable, ExportRow[]> = Object.fromEntries(
    EXPORT_TABLES.map((table) => [
      table,
      db.$client.prepare(`SELECT * FROM ${table} ORDER BY ${orderClause(table)}`).all() as Array<
        Record<string, string | number | null>
      >,
    ]),
  ) as Record<ExportTable, ExportRow[]>;

  // the fence runs on every export — a photo byte can never ride out
  fencePhotoRows(tables);

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    note: EXPORT_NOTE,
    tables,
  };
}

/**
 * Import = replace: every existing row is deleted (reverse FK order) and
 * the envelope's rows inserted (FK-safe order) inside one transaction. A
 * failure anywhere rolls back and leaves the database untouched. Designed
 * for restoring into a fresh DB; on a used one it is an explicit,
 * destructive restore — the UI confirms before calling.
 */
export function importAll(db: Db, envelope: unknown): ImportResult {
  const parsed = ExportEnvelopeSchema.safeParse(envelope);
  if (!parsed.success) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `not a HealthForge export (v${EXPORT_VERSION}): ${parsed.error.issues[0]?.message ?? 'invalid shape'}`,
    });
  }
  const { tables } = parsed.data;

  const runImport = db.$client.transaction((): Record<ExportTable, number> => {
    // reverse order: children before parents, so no delete trips a FK
    for (const table of [...EXPORT_TABLES].reverse()) {
      db.$client.prepare(`DELETE FROM ${table}`).run();
    }

    const inserted = {} as Record<ExportTable, number>;
    for (const table of EXPORT_TABLES) {
      let count = 0;
      for (const row of tables[table] ?? []) {
        const cols = Object.keys(row);
        if (cols.length === 0) continue;
        // named params need identifier-safe keys; the export's column names
        // are SQLite's own, so this only guards a hand-mangled file
        const params: Record<string, string | number | null> = {};
        for (const col of cols) {
          params[col.replace(/[^A-Za-z0-9_]/g, '_')] = row[col] ?? null;
        }
        const sql = `INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols
          .map((c) => `@${c.replace(/[^A-Za-z0-9_]/g, '_')}`)
          .join(', ')})`;
        db.$client.prepare(sql).run(params);
        count += 1;
      }
      inserted[table] = count;
    }

    // integrity: the imported web of rows must satisfy every foreign key
    const violations = db.$client.pragma('foreign_key_check') as Array<
      Record<string, string | number>
    >;
    if (violations.length > 0) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `import violates foreign keys (${violations[0]?.table ?? '?'} row ${violations[0]?.rowid ?? '?'}) — rolled back`,
      });
    }
    return inserted;
  });

  try {
    const inserted = runImport();
    const totalRows = Object.values(inserted).reduce((acc, n) => acc + n, 0);
    return { inserted, totalRows };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('UNIQUE constraint failed')) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'the import duplicates a unique row — rolled back',
      });
    }
    throw error;
  }
}

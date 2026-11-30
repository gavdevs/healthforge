import { z } from 'zod';

// The NFR-4 data-ownership envelope: full export (JSON) and import that
// restores into a fresh DB. Rows pass through raw (column names + JSON/text
// values exactly as SQLite stores them) so a round-trip is byte-faithful —
// with one hard fence: progress photos ship METADATA ONLY (bare filenames),
// never bytes. The photo files stay in the data dir; the backup story is
// "copy the data dir" (NFR-4's second sentence).

export const EXPORT_FORMAT = 'healthforge-export';

/** Envelope version — bump when the shape changes; imports refuse mismatches. */
export const EXPORT_VERSION = 1;

/**
 * Every table, in FK-safe insert order (foods before its dependants,
 * parents before children). Import deletes in the reverse order. settings
 * rows are JSON key/value — units, water goal, engine + trend tunables.
 */
export const EXPORT_TABLES = [
  'foods',
  'diary_entries',
  'weight_entries',
  'body_metrics',
  'nutrition_plans',
  'time_off_windows',
  'workout_plans',
  'exercises',
  'workout_logs',
  'progress_entries',
  'progress_photos',
  'recipes',
  'recipe_ingredient_map',
  'fasts',
  'water_entries',
  'settings',
] as const;

export type ExportTable = (typeof EXPORT_TABLES)[number];

/** A raw row: column name → stored value (text/number/null only). */
export const ExportRowSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
export type ExportRow = z.infer<typeof ExportRowSchema>;

const tablesShape: Record<ExportTable, z.ZodArray<typeof ExportRowSchema>> = Object.fromEntries(
  EXPORT_TABLES.map((t) => [t, z.array(ExportRowSchema)]),
) as Record<ExportTable, z.ZodArray<typeof ExportRowSchema>>;

export const ExportEnvelopeSchema = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  /** ISO timestamp of the export (server clock) */
  exportedAt: z.string(),
  /** human note riding in the file — the photo-bytes honesty line */
  note: z.string().optional(),
  tables: z.object(tablesShape),
});
export type ExportEnvelope = z.infer<typeof ExportEnvelopeSchema>;

export interface ImportResult {
  /** rows inserted per table, in insert order */
  inserted: Record<ExportTable, number>;
  totalRows: number;
}

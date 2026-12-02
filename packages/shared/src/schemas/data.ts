import { z } from 'zod';

// The NFR-4 data-ownership envelope: full export (JSON) and import that
// restores into a fresh DB. Rows pass through raw (column names + JSON/text
// values exactly as SQLite stores them) so a round-trip is byte-faithful —
// with one hard fence: progress photos ship METADATA ONLY (bare filenames),
// never bytes. The photo files stay in the data dir; the backup story is
// "copy the data dir" (NFR-4's second sentence).

export const EXPORT_FORMAT = 'healthforge-export';

/** Envelope version — bump when the shape changes; imports refuse mismatches.
 * v2 adds the `equipment` table (P18); v1 envelopes (no `equipment` key)
 * still import — their pre-P18 databases never had one. */
export const EXPORT_VERSION = 2;
export const EXPORT_VERSION_1 = 1 as const;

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
  // P18 user-authored equipment (bands + force specs) — after `exercises`
  // (alphabetical sibling) and before `workout_logs`, whose band sets
  // reference these ids. No FK exists, so the order is convention only.
  'equipment',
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

/** Tables v2 added over v1 — their keys may be absent in a v1 envelope. */
export const EXPORT_TABLES_V2 = ['equipment'] as const;

type TablesShape = {
  [K in ExportTable]: [K] extends [(typeof EXPORT_TABLES_V2)[number]]
    ? z.ZodOptional<z.ZodArray<typeof ExportRowSchema>>
    : z.ZodArray<typeof ExportRowSchema>;
};
const tablesShape = Object.fromEntries(
  EXPORT_TABLES.map((t) => [
    t,
    // v1 envelopes predate P18's equipment table — an absent key is legal
    (EXPORT_TABLES_V2 as readonly string[]).includes(t)
      ? z.array(ExportRowSchema).optional()
      : z.array(ExportRowSchema),
  ]),
) as unknown as TablesShape;

export const ExportEnvelopeSchema = z
  .object({
    format: z.literal(EXPORT_FORMAT),
    /** v2 exports equipment; v1 envelopes (pre-P18) import unchanged */
    version: z.union([z.literal(EXPORT_VERSION_1), z.literal(EXPORT_VERSION)]),
    /** ISO timestamp of the export (server clock) */
    exportedAt: z.string(),
    /** human note riding in the file — the photo-bytes honesty line */
    note: z.string().optional(),
    tables: z.object(tablesShape),
  })
  .superRefine((envelope, ctx) => {
    // a *v2* envelope missing the equipment key is a corrupted export, not
    // a v1 one — refuse rather than silently dropping the user's bands
    if (envelope.version === EXPORT_VERSION && envelope.tables.equipment === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tables', 'equipment'],
        message: 'a v2 HealthForge export must carry the equipment table',
      });
    }
  });
export type ExportEnvelope = z.infer<typeof ExportEnvelopeSchema>;

export interface ImportResult {
  /** rows inserted per table, in insert order */
  inserted: Record<ExportTable, number>;
  totalRows: number;
}

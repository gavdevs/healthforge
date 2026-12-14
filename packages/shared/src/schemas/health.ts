import { z } from 'zod';

// Health Connect ingest and archive reads (plan §6C). The phone sends ISO
// timestamps; the archive stores epoch milliseconds. Missing measurements are
// explicitly nullable — a missing HR sample is not a 0 bpm reading, and a
// missing strain is not "no strain".

/** A source tag the phone assigns its batches, e.g. 'light_phone_hc'. */
export const HealthSourceSchema = z.string().trim().min(1).max(40);

/**
 * An instant as the phone sends it (ISO 8601, offset or Z) or as the archive
 * stores it (integer epoch milliseconds). Parsed value is always epoch ms.
 */
export const HealthTimestampSchema = z
  .union([z.iso.datetime({ offset: true }), z.number().int()])
  .transform((value) => (typeof value === 'number' ? value : Date.parse(value)));

/** One session in an ingest batch. `source` defaults to the batch's source. */
export const HealthSessionIngestItemSchema = z
  .object({
    source: HealthSourceSchema.optional(),
    startAt: HealthTimestampSchema,
    endAt: HealthTimestampSchema,
    exerciseType: z.string().trim().max(80).nullish(),
    title: z.string().trim().max(200).nullish(),
    avgHr: z.number().finite().nonnegative().nullish(),
    maxHr: z.number().finite().nonnegative().nullish(),
    restingHr: z.number().finite().nonnegative().nullish(),
    kcal: z.number().finite().nonnegative().nullish(),
    strain: z.number().finite().nonnegative().nullish(),
    // exactly five non-negative minute counts (HR zones 1..5)
    zoneMinutes: z.array(z.number().finite().nonnegative()).length(5).nullish(),
    hrSamplesRef: z.string().trim().max(500).nullish(),
    rawRef: z.string().trim().max(500).nullish(),
  })
  .superRefine((session, ctx) => {
    if (session.endAt < session.startAt) {
      ctx.addIssue({
        code: 'custom',
        message: 'endAt must be at or after startAt',
        path: ['endAt'],
      });
    }
  });
export type HealthSessionIngestItem = z.infer<typeof HealthSessionIngestItemSchema>;

/** A phone push: one source, 1–200 sessions, each optionally re-tagging source. */
export const HealthIngestSchema = z
  .object({
    source: HealthSourceSchema,
    sessions: z.array(HealthSessionIngestItemSchema).min(1).max(200),
  })
  .transform((batch) => ({
    source: batch.source,
    sessions: batch.sessions.map((session) => ({
      ...session,
      source: session.source ?? batch.source,
    })),
  }));
export type HealthIngestInput = z.infer<typeof HealthIngestSchema>;

/** Trailing archive window; both bounds are optional (service defaults apply). */
export const HealthListInputSchema = z.object({
  days: z.number().int().min(1).max(365).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});
export type HealthListInput = z.infer<typeof HealthListInputSchema>;

/**
 * Explicit owner link between an archived recording and the session that did the
 * work. Exactly one target: `sessionRef` (a `workout_sessions` row — the link's
 * home, 0019) or `logId` (an archive row, written through its session when the
 * backfill created one; the only home left for a log it did not).
 */
export const HealthLinkInputSchema = z
  .object({
    sessionId: z.number().int().positive(),
    sessionRef: z.string().min(1).optional(),
    logId: z.number().int().positive().optional(),
    replace: z.boolean().optional(),
  })
  .refine((value) => (value.sessionRef === undefined) !== (value.logId === undefined), {
    message: 'pass exactly one target: sessionRef (a workout session) or logId (an archive row)',
    path: ['sessionRef'],
  });
export type HealthLinkInput = z.infer<typeof HealthLinkInputSchema>;

export const HealthEffortInputSchema = z.object({
  logId: z.number().int().positive(),
});
export type HealthEffortInput = z.infer<typeof HealthEffortInputSchema>;

export const HealthCompareInputSchema = z.object({
  days: z.number().int().min(1).max(365).optional(),
});
export type HealthCompareInput = z.infer<typeof HealthCompareInputSchema>;

/** An archived session as the archive list consumes it. */
export interface HealthSessionView {
  id: number;
  source: string;
  /** epoch milliseconds */
  startAt: number;
  /** epoch milliseconds */
  endAt: number;
  avgHr: number | null;
  maxHr: number | null;
  restingHr: number | null;
  kcal: number | null;
  /** device-reported (Whoop/Edge 0–21), never rescaled */
  strain: number | null;
  zoneMinutes: number[] | null;
  hrSamplesRef: string | null;
  rawRef: string | null;
  /**
   * the workout session this recording is linked to, if any. The link's home is
   * `workout_sessions.health_session_id` (0019); a link written before that still
   * lives on the archive row and resolves to the session it was migrated to.
   */
  workoutSessionRef: string | null;
  /** the legacy `workout_logs` id the link reaches, if any — null for a live session */
  logId: number | null;
}

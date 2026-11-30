import { z } from 'zod';

import { DateKeySchema } from './foods';

// The P6 small trackers (FR-6/FR-7, spec §2.9): deliberately tiny — a fast
// log with protocol presets and a water quick-log against a daily goal. No
// streaks, no badges, no "fasting zones" screens (the community-bloat lesson
// from Zero's own reviews). Presets are informational labels only: nothing
// enforces a duration, the owner ends the fast when he ends it.

// ---- fasting (FR-6) ----

/** Zero's preset list (spec §2.9), keys doubled as enum values. */
export const FAST_PROTOCOL_KEYS = ['16-8', '18-6', '20-4', 'circadian', '36h', 'custom'] as const;
export type FastProtocol = (typeof FAST_PROTOCOL_KEYS)[number];
export const FastProtocolSchema = z.enum(FAST_PROTOCOL_KEYS);

export const FAST_PROTOCOLS: ReadonlyArray<{
  key: FastProtocol;
  label: string;
  description: string;
}> = [
  { key: '16-8', label: '16:8', description: '16 h fast · 8 h eating window' },
  { key: '18-6', label: '18:6', description: '18 h fast · 6 h eating window' },
  { key: '20-4', label: '20:4', description: '20 h fast · 4 h window (OMAD-style)' },
  { key: 'circadian', label: 'Circadian', description: 'overnight-aligned, ~13 h' },
  { key: '36h', label: '36 h', description: 'a full 36-hour fast' },
  { key: 'custom', label: 'Custom', description: 'open-ended — end it when you end it' },
];

export function fastProtocolLabel(protocol: string): string {
  return FAST_PROTOCOLS.find((p) => p.key === protocol)?.label ?? protocol;
}

/**
 * A fast timestamp. Naked local "YYYY-MM-DDTHH:mm[:ss]" is server-local wall
 * time (the app-wide convention, §6 craft notes); a trailing Z or ±HH:MM is
 * honored as UTC/offset. Omitted = the server's now.
 */
export const LocalIsoSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)?$/,
    'expected "YYYY-MM-DDTHH:mm[:ss]", naked = server-local, Z/±HH:MM for a zone',
  );

export const StartFastSchema = z.object({
  /** the preset the user named; 'custom' when they didn't name one */
  protocol: FastProtocolSchema.optional(),
  notes: z.string().max(500).nullish(),
  startedAt: LocalIsoSchema.optional(),
});
export type StartFastInput = z.infer<typeof StartFastSchema>;

export const EndFastSchema = z.object({
  endedAt: LocalIsoSchema.optional(),
  notes: z.string().max(500).nullish(),
});
export type EndFastInput = z.infer<typeof EndFastSchema>;

/** Editable timestamps (FR-6): the history sheet fixes a mis-logged fast. */
export const UpdateFastSchema = z.object({
  id: z.number().int().positive(),
  startedAt: LocalIsoSchema.optional(),
  /** null re-opens the fast (clears the end) */
  endedAt: LocalIsoSchema.nullish(),
  protocol: FastProtocolSchema.optional(),
  notes: z.string().max(500).nullish(),
});
export type UpdateFastInput = z.infer<typeof UpdateFastSchema>;

export const DeleteFastSchema = z.object({ id: z.number().int().positive() });

export interface FastView {
  id: number;
  startedAtMs: number;
  endedAtMs: number | null;
  protocol: FastProtocol;
  notes: string | null;
  /** whole minutes of endedAt − startedAt; null while the fast runs */
  durationMin: number | null;
}

export interface DayFastStatus {
  startedAtMs: number;
  protocol: FastProtocol;
  /** whole minutes from startedAtMs to the server's now */
  elapsedMin: number;
}

/** The week's fasting windows for the summary roll-up (P2's deferred piece). */
export interface FastingWeekRollup {
  /** every fast overlapping the 7-day window, newest first */
  fasts: FastView[];
  openFast: FastView | null;
  /** whole minutes spent fasting inside the window (open fasts clamp at now) */
  minutesInWindow: number;
  note: string;
}

// ---- water (FR-7) ----

/** One glass. NOT retry-safe: a repeated log adds another row (honest). */
export const LogWaterSchema = z.object({
  date: DateKeySchema.optional(),
  ml: z.number().finite().positive().max(10_000),
});
export type LogWaterInput = z.infer<typeof LogWaterSchema>;

export interface WaterEntryView {
  id: number;
  date: string;
  ml: number;
  createdAtMs: number;
}

export interface DayWater {
  date: string;
  ml: number;
  goalMl: number;
  entries: WaterEntryView[];
}

/** The week's water roll-up for the summary (P2's deferred piece). */
export interface WaterWeekRollup {
  goalMl: number;
  totalMl: number;
  /** mean per calendar day over the window — unlogged days count as zero */
  avgMlPerDay: number;
  days: Array<{ date: string; ml: number }>;
  note: string;
}

export interface DayWaterStatus {
  ml: number;
  goalMl: number;
}

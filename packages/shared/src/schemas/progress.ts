import { z } from 'zod';

import { DateKeySchema } from './foods';

// Progress photos + tape metrics (FR-5, spec §2.8/§5): a dated entry per day
// holding up to three pose-tagged photos (front/side/back — MacroFactor's
// slots) and optional tape metrics via body_metrics. The privacy fences live
// here as constants the API route enforces: a byte cap, a content-type
// allowlist, and — on the MCP side — nothing at all (photos never gain an MCP
// surface; the instructions block refuses them).

/** MacroFactor's three slots — one photo per pose per dated entry. */
export const PhotoPoseSchema = z.enum(['front', 'side', 'back']);
export type PhotoPose = z.infer<typeof PhotoPoseSchema>;

/** Display order for slots and compare rows. */
export const PHOTO_POSES = ['front', 'side', 'back'] as const satisfies readonly PhotoPose[];

/** Hard cap on a single uploaded file (the card's size-sanity fence). */
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

/** Accepted upload content types. HEIC needs a libvips the prebuilt sharp does
 *  not carry — refused with a convert-first message, not silently mangled. */
export const ACCEPTED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AcceptedPhotoType = (typeof ACCEPTED_PHOTO_TYPES)[number];

/** Longest edge stored for the full image; thumbnails render beside it. */
export const PHOTO_MAX_EDGE = 2048;
export const PHOTO_THUMB_EDGE = 300;

// ---- tape metrics (body_metrics, spec §5 "joined with photos" by date) ----

/** Catalog with display units — storage keeps bare (date, metric, value). */
export const BODY_METRICS = [
  { key: 'waist', label: 'Waist', unit: 'cm' },
  { key: 'hip', label: 'Hip', unit: 'cm' },
  { key: 'chest', label: 'Chest', unit: 'cm' },
  { key: 'arm', label: 'Arm', unit: 'cm' },
  { key: 'thigh', label: 'Thigh', unit: 'cm' },
  { key: 'calf', label: 'Calf', unit: 'cm' },
  { key: 'neck', label: 'Neck', unit: 'cm' },
  { key: 'bodyFatPct', label: 'Body fat', unit: '%' },
] as const;

export const BodyMetricKeySchema = z.enum([
  'waist',
  'hip',
  'chest',
  'arm',
  'thigh',
  'calf',
  'neck',
  'bodyFatPct',
]);
export type BodyMetricKey = z.infer<typeof BodyMetricKeySchema>;

// display lookups — plain literals, cross-checked against BODY_METRICS in
// progress.test.ts (the catalog is the source of truth for new keys)
const BODY_METRIC_UNITS: Record<BodyMetricKey, string> = {
  waist: 'cm',
  hip: 'cm',
  chest: 'cm',
  arm: 'cm',
  thigh: 'cm',
  calf: 'cm',
  neck: 'cm',
  bodyFatPct: '%',
};

const BODY_METRIC_LABELS: Record<BodyMetricKey, string> = {
  waist: 'Waist',
  hip: 'Hip',
  chest: 'Chest',
  arm: 'Arm',
  thigh: 'Thigh',
  calf: 'Calf',
  neck: 'Neck',
  bodyFatPct: 'Body fat',
};

/** Display unit for a catalog key (cm for tapes, % for body fat). */
export function bodyMetricUnit(metric: BodyMetricKey): string {
  return BODY_METRIC_UNITS[metric];
}

export function bodyMetricLabel(metric: BodyMetricKey): string {
  return BODY_METRIC_LABELS[metric];
}

// ---- inputs ----

/** Attach/replace one tape metric on a date — an upsert per (date, metric). */
export const SetBodyMetricSchema = z.object({
  date: DateKeySchema,
  metric: BodyMetricKeySchema,
  /** cm or %, always positive and finite — a tape reads above zero */
  value: z.number().finite().positive().max(2_000),
});
export type SetBodyMetricInput = z.infer<typeof SetBodyMetricSchema>;

export const DeleteBodyMetricSchema = z.object({
  date: DateKeySchema,
  metric: BodyMetricKeySchema,
});
export type DeleteBodyMetricInput = z.infer<typeof DeleteBodyMetricSchema>;

/** Create/update the dated entry's notes (the entry itself is auto-created
 *  by the first photo upload; this is the notes-only path). */
export const UpsertProgressEntrySchema = z.object({
  date: DateKeySchema,
  notes: z.string().trim().max(2_000).nullable(),
});
export type UpsertProgressEntryInput = z.infer<typeof UpsertProgressEntrySchema>;

export const DeleteProgressPhotoSchema = z.object({
  date: DateKeySchema,
  pose: PhotoPoseSchema,
});
export type DeleteProgressPhotoInput = z.infer<typeof DeleteProgressPhotoSchema>;

export const DeleteProgressEntrySchema = z.object({
  date: DateKeySchema,
});
export type DeleteProgressEntryInput = z.infer<typeof DeleteProgressEntrySchema>;

// ---- views ----

export interface ProgressPhotoView {
  id: number;
  pose: PhotoPose;
  /** bare filename inside the photos dir — the media route composes URLs */
  path: string;
  thumbPath: string;
  /** epoch ms */
  createdAt: number;
}

export interface BodyMetricView {
  date: string;
  metric: BodyMetricKey;
  value: number;
  /** display unit from the catalog (cm / %) */
  unit: string;
  /** epoch ms */
  createdAt: number;
}

export interface ProgressEntryView {
  date: string;
  notes: string | null;
  photos: ProgressPhotoView[];
  metrics: BodyMetricView[];
}

// Pose-aligned compare rows for the Progress page's two-date view (FR-5):
// given any two dated entries, produce one row per pose present in either —
// left/right photos or an explicit empty slot — plus per-metric deltas for
// every tape reading the two dates share. Pure functions, unit-tested.

import type { BodyMetricKey, PhotoPose, ProgressEntryView } from '@healthforge/shared/schemas';
import { bodyMetricLabel, PHOTO_POSES } from '@healthforge/shared/schemas';

export interface ComparePhoto {
  path: string;
  thumbPath: string;
}

export interface CompareRow {
  pose: PhotoPose;
  left: ComparePhoto | null;
  right: ComparePhoto | null;
}

export interface MetricDelta {
  metric: BodyMetricKey;
  label: string;
  unit: string;
  left: number;
  right: number;
  delta: number;
}

export interface CompareModel {
  rows: CompareRow[];
  deltas: MetricDelta[];
}

/** One row per pose either entry carries, always in front/side/back order. */
export function buildCompareRows(left: ProgressEntryView, right: ProgressEntryView): CompareRow[] {
  return PHOTO_POSES.filter(
    (pose) => left.photos.some((p) => p.pose === pose) || right.photos.some((p) => p.pose === pose),
  ).map((pose) => ({
    pose,
    left: left.photos.find((p) => p.pose === pose) ?? null,
    right: right.photos.find((p) => p.pose === pose) ?? null,
  }));
}

/** Deltas for every tape metric both dates carry — the coaching read-out. */
export function sharedMetricDeltas(
  left: ProgressEntryView,
  right: ProgressEntryView,
): MetricDelta[] {
  return left.metrics
    .filter((m) => right.metrics.some((r) => r.metric === m.metric))
    .map((m) => {
      const other = right.metrics.find((r) => r.metric === m.metric);
      const rightValue = other?.value ?? m.value;
      return {
        metric: m.metric,
        label: bodyMetricLabel(m.metric),
        unit: m.unit,
        left: m.value,
        right: rightValue,
        delta: Math.round((rightValue - m.value) * 10) / 10,
      };
    });
}

export function buildCompareModel(left: ProgressEntryView, right: ProgressEntryView): CompareModel {
  return { rows: buildCompareRows(left, right), deltas: sharedMetricDeltas(left, right) };
}

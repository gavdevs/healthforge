import { describe, expect, it } from 'vitest';

import { DateKeySchema } from './foods';
import {
  ACCEPTED_PHOTO_TYPES,
  BODY_METRICS,
  BodyMetricKeySchema,
  bodyMetricLabel,
  bodyMetricUnit,
  DeleteProgressPhotoSchema,
  MAX_PHOTO_BYTES,
  PHOTO_POSES,
  PhotoPoseSchema,
  SetBodyMetricSchema,
  UpsertProgressEntrySchema,
} from './progress';

describe('progress schemas', () => {
  it('accepts exactly the three MacroFactor pose slots in display order', () => {
    expect(PHOTO_POSES).toEqual(['front', 'side', 'back']);
    expect(PhotoPoseSchema.parse('front')).toBe('front');
    expect(PhotoPoseSchema.safeParse('back').success).toBe(true);
    for (const bad of ['Front', 'FRONT', 'left', 'backside', '']) {
      expect(PhotoPoseSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('pins the ingest fences: 15 MB cap and the three accepted types', () => {
    expect(MAX_PHOTO_BYTES).toBe(15 * 1024 * 1024);
    expect(ACCEPTED_PHOTO_TYPES).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    for (const refused of ['image/gif', 'image/heic', 'image/avif', 'video/mp4']) {
      expect(ACCEPTED_PHOTO_TYPES).not.toContain(refused);
    }
  });

  it('validates tape metric inputs against the catalog and refuses junk', () => {
    expect(BODY_METRICS.map((m) => m.key)).toContain('waist');
    expect(BODY_METRICS).toHaveLength(8);
    expect(BodyMetricKeySchema.safeParse('bicep').success).toBe(false);

    const good = SetBodyMetricSchema.parse({
      date: '2026-11-29',
      metric: 'waist',
      value: 96.5,
    });
    expect(good.value).toBe(96.5);

    for (const bad of [
      { date: '2026-11-29', metric: 'waist', value: 0 },
      { date: '2026-11-29', metric: 'waist', value: -1 },
      { date: '2026-11-29', metric: 'waist', value: Number.POSITIVE_INFINITY },
      { date: '2026-11-29', metric: 'waist', value: 5_000 },
      { date: '2026-13-01', metric: 'waist', value: 90 },
      { date: '11/29/2026', metric: 'waist', value: 90 },
    ]) {
      expect(SetBodyMetricSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('carries the display unit and label for every catalog key', () => {
    expect(bodyMetricUnit('waist')).toBe('cm');
    expect(bodyMetricUnit('bodyFatPct')).toBe('%');
    expect(bodyMetricLabel('bodyFatPct')).toBe('Body fat');
    for (const m of BODY_METRICS) {
      expect(bodyMetricUnit(m.key)).toBe(m.unit);
    }
  });

  it('refuses malformed dates and pose refs on the delete paths', () => {
    expect(DeleteProgressPhotoSchema.safeParse({ date: '2026-11-29', pose: 'side' }).success).toBe(
      true,
    );
    expect(DeleteProgressPhotoSchema.safeParse({ date: '2026-11-29', pose: 'left' }).success).toBe(
      false,
    );
    expect(DateKeySchema.safeParse('2026-02-30').success).toBe(false);
  });

  it('bounds the notes field and allows null (no notes)', () => {
    expect(UpsertProgressEntrySchema.parse({ date: '2026-11-29', notes: null }).notes).toBeNull();
    expect(
      UpsertProgressEntrySchema.safeParse({ date: '2026-11-29', notes: 'x'.repeat(2_001) }).success,
    ).toBe(false);
    expect(UpsertProgressEntrySchema.safeParse({ date: '2026-11-29', notes: 42 }).success).toBe(
      false,
    );
  });
});

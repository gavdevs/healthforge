// Progress entries (FR-5): the dated record holding pose-tagged photos and
// tape metrics. The ingest path is the privacy fence — content-type and byte
// cap first, strip-then-store second, DB rows last (files are unlinked again
// if the tx fails). MCP never imports anything from this file: photos do not
// gain a chat surface (spec §2.8), and the weekly summary is untouched.

import type {
  BodyMetricKey,
  BodyMetricView,
  PhotoPose,
  ProgressEntryView,
  ProgressPhotoView,
  SetBodyMetricInput,
  UpsertProgressEntryInput,
} from '@healthforge/shared/schemas';
import {
  ACCEPTED_PHOTO_TYPES,
  bodyMetricUnit,
  MAX_PHOTO_BYTES,
  PHOTO_POSES,
} from '@healthforge/shared/schemas';
import { and, desc, eq } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { bodyMetrics, progressEntries, progressPhotos } from '../../db/schema';
import { deletePhotoFiles, type StoredPhotoFiles, storePhoto } from './photoStore';

export interface IngestPhotoInput {
  date: string;
  pose: PhotoPose;
  buffer: Buffer;
  /** declared multipart type — checked, then the decode is the real gate */
  contentType: string;
}

export interface IngestPhotoResult extends ProgressPhotoView {
  storedBytes: number;
}

function asMs(value: number | Date): number {
  return typeof value === 'number' ? value : value.getTime();
}

function toPhotoView(row: {
  id: number;
  pose: string;
  path: string;
  thumbPath: string;
  createdAt: number | Date;
}): ProgressPhotoView {
  return {
    id: row.id,
    pose: row.pose as PhotoPose,
    path: row.path,
    thumbPath: row.thumbPath,
    createdAt: asMs(row.createdAt),
  };
}

function toMetricView(row: {
  date: string;
  metric: string;
  value: number;
  createdAt: number | Date;
}): BodyMetricView {
  return {
    date: row.date,
    metric: row.metric as BodyMetricKey,
    value: row.value,
    unit: bodyMetricUnit(row.metric as BodyMetricKey),
    createdAt: asMs(row.createdAt),
  };
}

/**
 * The ingest path (the upload route's body): validate the fences,
 * strip-then-store, then upsert the pose's row in one synchronous
 * transaction (better-sqlite3). Re-uploading a pose for a date replaces the
 * old files — nothing orphans, nothing duplicates.
 */
export async function ingestPhoto(
  db: Db,
  photosDir: string,
  input: IngestPhotoInput,
): Promise<IngestPhotoResult> {
  if (!(ACCEPTED_PHOTO_TYPES as readonly string[]).includes(input.contentType)) {
    throw new Error(
      `unsupported content type ${input.contentType} — accepted: ${ACCEPTED_PHOTO_TYPES.join(', ')} (convert HEIC to JPEG first)`,
    );
  }
  if (input.buffer.length > MAX_PHOTO_BYTES) {
    throw new Error(
      `the photo is ${(input.buffer.length / (1024 * 1024)).toFixed(1)} MB — the cap is ${MAX_PHOTO_BYTES / (1024 * 1024)} MB`,
    );
  }
  if (input.buffer.length === 0) {
    throw new Error('the upload carried no bytes');
  }

  const stored: StoredPhotoFiles = await storePhoto(photosDir, input.buffer);

  try {
    const replaced = db.transaction((tx) => {
      // the entry exists per date; the first photo creates it
      let entryId = tx
        .select({ id: progressEntries.id })
        .from(progressEntries)
        .where(eq(progressEntries.date, input.date))
        .get()?.id;
      if (entryId === undefined) {
        entryId = tx
          .insert(progressEntries)
          .values({ date: input.date, notes: null })
          .onConflictDoNothing()
          .returning({ id: progressEntries.id })
          .get()?.id;
        if (entryId === undefined) {
          entryId = tx
            .select({ id: progressEntries.id })
            .from(progressEntries)
            .where(eq(progressEntries.date, input.date))
            .get()?.id;
        }
      }
      if (entryId === undefined) throw new Error(`could not create the entry for ${input.date}`);

      const existing = tx
        .select({
          id: progressPhotos.id,
          path: progressPhotos.path,
          thumbPath: progressPhotos.thumbPath,
        })
        .from(progressPhotos)
        .where(and(eq(progressPhotos.entryId, entryId), eq(progressPhotos.pose, input.pose)))
        .get();
      if (existing !== undefined) {
        tx.update(progressPhotos)
          .set({ path: stored.path, thumbPath: stored.thumbPath, updatedAt: new Date() })
          .where(eq(progressPhotos.id, existing.id))
          .run();
        return { id: existing.id, files: { path: existing.path, thumbPath: existing.thumbPath } };
      }
      const inserted = tx
        .insert(progressPhotos)
        .values({ entryId, pose: input.pose, path: stored.path, thumbPath: stored.thumbPath })
        .returning({ id: progressPhotos.id })
        .get();
      if (inserted === undefined) throw new Error('the photo row did not insert');
      return { id: inserted.id, files: null as { path: string; thumbPath: string } | null };
    });

    // rows are in — retire the replaced pose's files (best-effort)
    if (replaced.files !== null) {
      await deletePhotoFiles(photosDir, replaced.files);
    }
    return {
      id: replaced.id,
      pose: input.pose,
      path: stored.path,
      thumbPath: stored.thumbPath,
      createdAt: Date.now(),
      storedBytes: stored.bytes,
    };
  } catch (error) {
    // the tx failed — the freshly written files must not orphan on disk
    await deletePhotoFiles(photosDir, stored);
    throw error;
  }
}

/** The timeline: entries newest-first with their photos (pose-ordered) and
 *  tape metrics joined by date. */
export function listProgress(db: Db, limit = 365): ProgressEntryView[] {
  const entries = db
    .select({ id: progressEntries.id, date: progressEntries.date, notes: progressEntries.notes })
    .from(progressEntries)
    .orderBy(desc(progressEntries.date))
    .limit(limit)
    .all();

  const photos = db.select().from(progressPhotos).all();
  const metrics = db.select().from(bodyMetrics).orderBy(bodyMetrics.date, bodyMetrics.metric).all();

  const photosByEntry = new Map<number, ProgressPhotoView[]>();
  for (const row of photos) {
    const list = photosByEntry.get(row.entryId) ?? [];
    list.push(toPhotoView(row));
    photosByEntry.set(row.entryId, list);
  }

  const metricsByDate = new Map<string, BodyMetricView[]>();
  for (const row of metrics) {
    const list = metricsByDate.get(row.date) ?? [];
    list.push(toMetricView(row));
    metricsByDate.set(row.date, list);
  }

  return entries.map((entry) => ({
    date: entry.date,
    notes: entry.notes,
    photos: (photosByEntry.get(entry.id) ?? []).sort(
      (a, b) => PHOTO_POSES.indexOf(a.pose) - PHOTO_POSES.indexOf(b.pose),
    ),
    metrics: metricsByDate.get(entry.date) ?? [],
  }));
}

/** Create/update the dated entry's notes (entry auto-created if missing). */
export function upsertProgressEntry(db: Db, input: UpsertProgressEntryInput): ProgressEntryView {
  const existing = db
    .select({ id: progressEntries.id })
    .from(progressEntries)
    .where(eq(progressEntries.date, input.date))
    .get();
  if (existing === undefined) {
    db.insert(progressEntries).values({ date: input.date, notes: input.notes }).run();
  } else {
    db.update(progressEntries)
      .set({ notes: input.notes, updatedAt: new Date() })
      .where(eq(progressEntries.id, existing.id))
      .run();
  }
  const view = listProgress(db).find((e) => e.date === input.date);
  if (view === undefined) throw new Error('the entry did not persist');
  return view;
}

/** Attach/replace one tape metric on a date (upsert per date + metric). */
export function setBodyMetric(db: Db, input: SetBodyMetricInput): BodyMetricView {
  const existing = db
    .select({ id: bodyMetrics.id })
    .from(bodyMetrics)
    .where(and(eq(bodyMetrics.date, input.date), eq(bodyMetrics.metric, input.metric)))
    .get();
  if (existing === undefined) {
    db.insert(bodyMetrics)
      .values({ date: input.date, metric: input.metric, value: input.value })
      .run();
  } else {
    db.update(bodyMetrics)
      .set({ value: input.value, updatedAt: new Date() })
      .where(eq(bodyMetrics.id, existing.id))
      .run();
  }
  return {
    date: input.date,
    metric: input.metric,
    value: input.value,
    unit: bodyMetricUnit(input.metric),
    createdAt: Date.now(),
  };
}

/** Remove one tape metric; removing an absent one is an explicit error. */
export function deleteBodyMetric(
  db: Db,
  input: { date: string; metric: BodyMetricKey },
): { deleted: true } {
  const deleted = db
    .delete(bodyMetrics)
    .where(and(eq(bodyMetrics.date, input.date), eq(bodyMetrics.metric, input.metric)))
    .returning({ id: bodyMetrics.id })
    .get();
  if (deleted === undefined) {
    throw new Error(`no ${input.metric} reading exists for ${input.date}`);
  }
  return { deleted: true };
}

/** Remove one pose's photo (row + both files). */
export async function deleteProgressPhoto(
  db: Db,
  photosDir: string,
  input: { date: string; pose: PhotoPose },
): Promise<{ deleted: true }> {
  const entry = db
    .select({ id: progressEntries.id })
    .from(progressEntries)
    .where(eq(progressEntries.date, input.date))
    .get();
  if (entry === undefined) throw new Error(`no progress entry exists for ${input.date}`);
  const row = db
    .select({
      id: progressPhotos.id,
      path: progressPhotos.path,
      thumbPath: progressPhotos.thumbPath,
    })
    .from(progressPhotos)
    .where(and(eq(progressPhotos.entryId, entry.id), eq(progressPhotos.pose, input.pose)))
    .get();
  if (row === undefined) throw new Error(`no ${input.pose} photo exists for ${input.date}`);
  db.delete(progressPhotos).where(eq(progressPhotos.id, row.id)).run();
  await deletePhotoFiles(photosDir, row);
  return { deleted: true };
}

/**
 * Remove a dated entry: its photos (rows + files) go with it; tape metrics
 * stay — they are independent date-keyed readings (spec §5 joins by date).
 */
export async function deleteProgressEntry(
  db: Db,
  photosDir: string,
  input: { date: string },
): Promise<{ deleted: true }> {
  const entry = db
    .select({ id: progressEntries.id })
    .from(progressEntries)
    .where(eq(progressEntries.date, input.date))
    .get();
  if (entry === undefined) throw new Error(`no progress entry exists for ${input.date}`);
  const photos = db
    .select({ path: progressPhotos.path, thumbPath: progressPhotos.thumbPath })
    .from(progressPhotos)
    .where(eq(progressPhotos.entryId, entry.id))
    .all();
  db.delete(progressEntries).where(eq(progressEntries.id, entry.id)).run(); // photos cascade
  for (const photo of photos) {
    await deletePhotoFiles(photosDir, photo);
  }
  return { deleted: true };
}

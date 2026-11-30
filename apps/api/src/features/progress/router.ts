// tRPC surface for the progress half (FR-5): the timeline + the notes/metric
// editors and the delete paths. The photo UPLOAD is not here — tRPC carries
// no binary; the multipart Hono route in app.ts drives the same
// ingestPhoto service. MCP deliberately has no equivalent router: photos
// never gain a chat surface (spec §2.8, the P4 fence).

import {
  DeleteBodyMetricSchema,
  DeleteProgressEntrySchema,
  DeleteProgressPhotoSchema,
  SetBodyMetricSchema,
  UpsertProgressEntrySchema,
} from '@healthforge/shared/schemas';

import { publicProcedure, router } from '../../trpcInit';
import * as progress from './service';

export const progressRouter = router({
  /** the photo timeline: entries newest-first, photos pose-ordered, metrics joined by date */
  list: publicProcedure.query(({ ctx }) => progress.listProgress(ctx.db)),

  /** create/update a dated entry's notes */
  entry: publicProcedure
    .input(UpsertProgressEntrySchema)
    .mutation(({ ctx, input }) => progress.upsertProgressEntry(ctx.db, input)),

  /** attach/replace one tape metric on a date */
  setMetric: publicProcedure
    .input(SetBodyMetricSchema)
    .mutation(({ ctx, input }) => progress.setBodyMetric(ctx.db, input)),

  deleteMetric: publicProcedure
    .input(DeleteBodyMetricSchema)
    .mutation(({ ctx, input }) => progress.deleteBodyMetric(ctx.db, input)),

  deletePhoto: publicProcedure
    .input(DeleteProgressPhotoSchema)
    .mutation(({ ctx, input }) => progress.deleteProgressPhoto(ctx.db, ctx.photosDir, input)),

  /** entry + its photos go; tape metrics stay (independent date-keyed readings) */
  deleteEntry: publicProcedure
    .input(DeleteProgressEntrySchema)
    .mutation(({ ctx, input }) => progress.deleteProgressEntry(ctx.db, ctx.photosDir, input)),
});

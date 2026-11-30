// tRPC surface for data ownership (NFR-4): the web's Data page downloads the
// full export and restores one into this database. Deliberately NOT MCP
// tools — the export is the owner's file, not a chat payload.

import { ExportEnvelopeSchema } from '@healthforge/shared/schemas';

import { publicProcedure, router } from '../../trpcInit';
import * as svc from './service';

export const dataRouter = router({
  export: publicProcedure.query(({ ctx }) => svc.exportAll(ctx.db)),

  import: publicProcedure
    .input(ExportEnvelopeSchema)
    .mutation(({ ctx, input }) => svc.importAll(ctx.db, input)),
});

// Equipment tRPC surface (P18): the owner's equipment list — bands with
// their force specs, sorted by minimum force in every picker. No network,
// no settings gate: the table is user-authored by design.

import { CreateEquipmentSchema, UpdateEquipmentSchema } from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as equipment from './service';

const DeleteInput = z.object({ id: z.number().int().positive() });

export const equipmentRouter = router({
  /** every row, picker order: bands by minForceN then label, then the rest */
  list: publicProcedure.query(({ ctx }) => equipment.listEquipment(ctx.db)),

  create: publicProcedure
    .input(CreateEquipmentSchema)
    .mutation(({ ctx, input }) => equipment.createEquipment(ctx.db, input)),

  /** the snapshot rule: an edit never rewrites already-logged sets */
  update: publicProcedure
    .input(UpdateEquipmentSchema)
    .mutation(({ ctx, input }) => equipment.updateEquipment(ctx.db, input)),

  delete: publicProcedure
    .input(DeleteInput)
    .mutation(({ ctx, input }) => equipment.deleteEquipment(ctx.db, input.id)),
});

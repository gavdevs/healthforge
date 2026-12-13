// Equipment tRPC surface (P18): the owner's equipment list — bands with
// their force specs, sorted by minimum force in every picker. No network,
// no settings gate: the table is user-authored by design.
//
// v2 adds the read-only force model: `forceList` (every row with its modelled
// band range) and `bandForce` (force and work at a range of motion). Both are
// imperial — lbf and in·lbf — and both are estimates calibrated to the
// published rating, never a measured trace.

import {
  BandForceQuerySchema,
  CreateEquipmentSchema,
  UpdateEquipmentSchema,
} from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import { bandLadder } from './ladder';
import * as equipment from './service';

const DeleteInput = z.object({ id: z.number().int().positive() });

const LadderInput = z.object({
  /** anchor the current rung explicitly instead of the newest logged band set */
  fromStepId: z.number().int().min(1).max(127).optional(),
});

export const equipmentRouter = router({
  /** every row, picker order: bands by minForceN then label, then the rest */
  list: publicProcedure.query(({ ctx }) => equipment.listEquipment(ctx.db)),

  /** every row with its force model and modelled range (est. 20–40 lbf) */
  forceList: publicProcedure.query(({ ctx }) => equipment.listEquipmentForce(ctx.db)),

  /** logged usage per row: sets carrying it, once per set, across every log */
  usage: publicProcedure.query(({ ctx }) => equipment.listEquipmentUsage(ctx.db)),

  /** a stack's force at both ends of a rep, its mean force, and the set's work */
  bandForce: publicProcedure
    .input(BandForceQuerySchema)
    .query(({ ctx, input }) => equipment.bandForceRead(ctx.db, input)),

  /** the owner's band ladder: rungs, current/next, setup facts (read-only) */
  ladder: publicProcedure
    .input(LadderInput.optional())
    .query(({ ctx, input }) => bandLadder(ctx.db, input?.fromStepId)),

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

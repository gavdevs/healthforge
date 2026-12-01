// tRPC surface for settings: the diary's fallback goals bar, trend +
// engine tunables (spec §7/§10.3 — owner dials, not claims), and the weight
// display unit. When an active plan covers the day, the diary measures
// against the plan instead (plans service, FR-8).

import {
  EngineConfigPartialSchema,
  SetGoalsSchema,
  TrendConfigSchema,
  UnitsDisplaySchema,
  WeightUnitSchema,
} from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as svc from './service';

export const settingsRouter = router({
  getGoals: publicProcedure.query(({ ctx }) => svc.getGoals(ctx.db)),

  setGoals: publicProcedure
    .input(SetGoalsSchema)
    .mutation(({ ctx, input }) => svc.setGoals(ctx.db, input)),

  getTrendConfig: publicProcedure.query(({ ctx }) => svc.getTrendConfig(ctx.db)),

  setTrendConfig: publicProcedure
    .input(TrendConfigSchema)
    .mutation(({ ctx, input }) => svc.setTrendConfig(ctx.db, input)),

  getEngineConfig: publicProcedure.query(({ ctx }) => svc.getEngineConfig(ctx.db)),

  setEngineConfig: publicProcedure
    .input(EngineConfigPartialSchema)
    .mutation(({ ctx, input }) => svc.setEngineConfig(ctx.db, input)),

  getUnits: publicProcedure.query(({ ctx }) => svc.getWeightUnit(ctx.db)),

  setWeightUnit: publicProcedure
    .input(z.object({ unit: WeightUnitSchema }))
    .mutation(({ ctx, input }) => svc.setWeightUnit(ctx.db, input.unit)),

  /** P12: the US/metric display preference (storage stays metric) */
  getUnitsDisplay: publicProcedure.query(({ ctx }) => svc.getUnitsDisplay(ctx.db)),

  setUnitsDisplay: publicProcedure
    .input(z.object({ display: UnitsDisplaySchema }))
    .mutation(({ ctx, input }) => svc.setUnitsDisplay(ctx.db, input.display)),
});

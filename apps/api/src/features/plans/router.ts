// tRPC surface for the nutrition plan lifecycle (FR-8). The web UI reads
// (active + history with the adherence overlay) and can complete a plan;
// pushes arrive from Coach over MCP (`pushedBy: 'coach'`) or the web
// (`'manual'`). The engine consumes the active plan when suggesting.

import { CompleteNutritionPlanSchema, PushNutritionPlanSchema } from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as timeoff from '../timeoff/service';
import * as plans from './service';

const ListInput = z.object({ limit: z.number().int().positive().max(50).optional() });

export const plansRouter = router({
  active: publicProcedure.query(async ({ ctx }) => {
    const plan = plans.getActiveNutritionPlan(ctx.db);
    const windows = await timeoff.listTimeOffWindows(ctx.db);
    return {
      plan,
      adherence: plan !== null ? plans.planWeekAdherence(ctx.db, plan, windows) : [],
    };
  }),

  list: publicProcedure.input(ListInput).query(async ({ ctx, input }) => {
    const all = await plans.getNutritionPlans(ctx.db, input.limit ?? 20);
    const windows = await timeoff.listTimeOffWindows(ctx.db);
    return {
      plans: all.map((plan) => ({
        ...plan,
        adherence: plans.planWeekAdherence(ctx.db, plan, windows),
      })),
    };
  }),

  /** web-side push (Coach's MCP push is the primary path, FR-8) */
  push: publicProcedure.input(PushNutritionPlanSchema).mutation(async ({ ctx, input }) => {
    const { plan, archived } = await plans.pushNutritionPlan(ctx.db, input, 'manual');
    return { plan, archivedId: archived?.id ?? null };
  }),

  /** the web's own close-out — records `manual` as the completion reason */
  complete: publicProcedure
    .input(CompleteNutritionPlanSchema)
    .mutation(({ ctx, input }) => plans.completeNutritionPlan(ctx.db, input.id, 'manual')),
});

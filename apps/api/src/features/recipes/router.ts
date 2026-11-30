// The bridge's web surface: config state, the chef list (proxied from
// mealforge), import, the mirror list, the mapping view/save, and the
// cooked-weight entry. Logging needs no route of its own — a mapped recipe
// is a `recipe`-provenance food and logs through the ordinary food search.

import {
  ImportMealforgeRecipeSchema,
  SaveRecipeMapSchema,
  SetCookedWeightSchema,
} from '@healthforge/shared/schemas';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import type { MealforgeClient } from '../mealforge/client';
import {
  getRecipeView,
  importRecipe,
  listMirrors,
  saveRecipeMap,
  setCookedWeight,
} from './service';

/** FR-11's config gate: without MEALFORGE_URL the bridge routes refuse. */
function requireBridge(mealforge: MealforgeClient | null): MealforgeClient {
  if (mealforge === null) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'the mealforge bridge is not configured — set MEALFORGE_URL to enable it',
    });
  }
  return mealforge;
}

export const recipesRouter = router({
  /** The Recipes page asks this first: it decides which UI renders at all. */
  bridge: publicProcedure.query(({ ctx }) => ({
    enabled: ctx.mealforge !== null,
    mealforgeUrl: ctx.mealforge?.baseUrl ?? null,
  })),

  /** Chef's recipes, read straight through from mealforge (read-only). */
  chefList: publicProcedure
    .input(z.object({ query: z.string().trim().max(200).optional() }))
    .query(async ({ ctx, input }) => {
      const client = requireBridge(ctx.mealforge);
      return { recipes: await client.listRecipes(input.query) };
    }),

  import: publicProcedure.input(ImportMealforgeRecipeSchema).mutation(async ({ ctx, input }) => {
    const client = requireBridge(ctx.mealforge);
    return importRecipe(ctx.db, client, input);
  }),

  list: publicProcedure.query(({ ctx }) => ({ recipes: listMirrors(ctx.db) })),

  get: publicProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(({ ctx, input }) => getRecipeView(ctx.db, input.id)),

  map: publicProcedure
    .input(SaveRecipeMapSchema)
    .mutation(({ ctx, input }) => saveRecipeMap(ctx.db, input)),

  setCookedWeight: publicProcedure
    .input(SetCookedWeightSchema)
    .mutation(({ ctx, input }) => setCookedWeight(ctx.db, input)),
});

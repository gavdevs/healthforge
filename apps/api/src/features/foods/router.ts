// tRPC surface for foods: cache-first search, live merge, cache-on-selection,
// custom foods, recents/favorites, and the external request log.

import {
  BarcodeSchema,
  CustomFoodInputSchema,
  UpdateCustomFoodSchema,
} from '@healthforge/shared/schemas';
import { z } from 'zod';

import { publicProcedure, router } from '../../trpcInit';
import * as svc from './service';

const SearchQueryInput = z.object({ query: z.string().trim().min(1).max(200) });

const LimitInput = z.object({ limit: z.number().int().positive().max(100).optional() });

export const foodsRouter = router({
  /** instant, zero-network: FTS + barcode over everything you've picked */
  searchLocal: publicProcedure
    .input(SearchQueryInput)
    .query(({ ctx, input }) => svc.searchLocal(ctx.db, input.query)),

  /** USDA + OFF in parallel; per-source availability flags, never throws */
  searchLive: publicProcedure
    .input(SearchQueryInput)
    .query(({ ctx, input }) => svc.searchLive(ctx.db, ctx.foodApi, input.query)),

  /** cache-on-selection: authoritative re-fetch, idempotent upsert */
  select: publicProcedure
    .input(
      z.object({
        source: z.enum(['usda', 'off', 'fatsecret']),
        sourceRef: z.string().trim().min(1).max(64),
      }),
    )
    .mutation(({ ctx, input }) => svc.selectFood(ctx.db, ctx.foodApi, input)),

  /**
   * P12: one food's household portions, lazily fetched (cache first, one
   * detail call otherwise). Empty means the source offers none — never a guess.
   */
  portions: publicProcedure
    .input(
      z.object({
        source: z.enum(['usda', 'off', 'fatsecret']),
        sourceRef: z.string().trim().min(1).max(64),
      }),
    )
    .query(({ ctx, input }) => svc.foodPortions(ctx.db, ctx.foodApi, input)),

  /**
   * P11: exact name+brand cached foods from other sources, offered after a
   * failed select. A suggestion the owner picks — never an automatic swap.
   */
  cachedAlternatives: publicProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(200),
        brand: z.string().trim().max(120).nullish(),
        excludeSource: z.enum(['usda', 'off', 'fatsecret']).optional(),
      }),
    )
    .query(({ ctx, input }) =>
      svc.cachedAlternatives(ctx.db, {
        name: input.name,
        brand: input.brand ?? null,
        ...(input.excludeSource ? { excludeSource: input.excludeSource } : {}),
      }),
    ),

  get: publicProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(({ ctx, input }) => {
      const row = svc.getFoodRow(ctx.db, input.id);
      return { ...svc.rowToCard(row), micros: row.micros };
    }),

  recents: publicProcedure
    .input(LimitInput)
    .query(({ ctx, input }) => svc.recents(ctx.db, input.limit ?? 12)),

  favorites: publicProcedure
    .input(LimitInput)
    .query(({ ctx, input }) => svc.favorites(ctx.db, input.limit ?? 24)),

  setFavorite: publicProcedure
    .input(z.object({ id: z.number().int().positive(), favorite: z.boolean() }))
    .mutation(({ ctx, input }) => svc.setFavorite(ctx.db, input.id, input.favorite)),

  createCustom: publicProcedure
    .input(CustomFoodInputSchema)
    .mutation(({ ctx, input }) => svc.createCustomFood(ctx.db, input)),

  updateCustom: publicProcedure
    .input(UpdateCustomFoodSchema)
    .mutation(({ ctx, input }) => svc.updateCustomFood(ctx.db, input)),

  /** every external attempt, newest first (NFR-3 transparency + AC evidence) */
  externalLog: publicProcedure.query(({ ctx }) => ctx.foodApi.externalCalls()),

  /**
   * P9: one barcode → one best food (cache → FatSecret GTIN-13 → OFF).
   * The web scan affordance and the typed field both call this; the same
   * procedure backs the MCP `lookup_barcode` tool. A miss is an answer with a
   * note that offers a custom food, never an error.
   */
  lookupBarcode: publicProcedure
    .input(z.object({ barcode: BarcodeSchema }))
    .query(({ ctx, input }) => svc.resolveBarcode(ctx.db, ctx.foodApi, input.barcode)),
});

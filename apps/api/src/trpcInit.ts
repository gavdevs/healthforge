import { initTRPC } from '@trpc/server';

import type { Db } from './db/client';
import type { FoodApi } from './features/foodapi/types';
import type { MealforgeClient } from './features/mealforge/client';

export type Context = {
  req: Request;
  db: Db;
  /** external food-API clients — injectable so tests run fully offline */
  foodApi: FoodApi;
  /** where progress photos live on disk (spec §2.8: next to the SQLite file) */
  photosDir: string;
  /**
   * The mealforge bridge client, or null when MEALFORGE_URL is unset — null
   * hides the bridge entirely (FR-11). Injectable like foodApi.
   */
  mealforge: MealforgeClient | null;
};

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const publicProcedure = t.procedure;

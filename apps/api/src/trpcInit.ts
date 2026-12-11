import { initTRPC } from '@trpc/server';

import type { Db } from './db/client';
import type { FoodApi } from './features/foodapi/types';
import type { BundledPacks } from './features/foods/bundled-loader';
import type { MealforgeClient } from './features/mealforge/client';

export type Context = {
  req: Request;
  db: Db;
  /** external food-API clients — injectable so tests run fully offline */
  foodApi: FoodApi;
  /**
   * P14: the verified on-device packs, or null when the manifest is absent.
   * Injectable like foodApi; the loader already degrades to null behavior.
   */
  packs: BundledPacks | null;
  /** where progress photos live on disk (spec §2.8: next to the SQLite file) */
  photosDir: string;
  /**
   * The mealforge bridge client, or null when MEALFORGE_URL is unset — null
   * hides the bridge entirely (FR-11). Injectable like foodApi.
   */
  mealforge: MealforgeClient | null;
  /**
   * LIGHTFARE_SYNC_TOKEN, or null when unset. Read by the device router only:
   * unset keeps the device surface as open as the rest of the server; set makes
   * every device.* call carry a bearer token (contract §Optional auth).
   */
  syncToken: string | null;
};

const t = initTRPC.context<Context>().create();

export const router = t.router;
export const publicProcedure = t.procedure;

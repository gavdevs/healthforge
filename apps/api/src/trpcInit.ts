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

/**
 * The default tRPC error shape carries `message`, `code` and `httpStatus` but
 * drops `cause`, and one surface needs a payload on a refusal: a stale CAS write
 * on a workout session is refused with HTTP 409 **carrying the stored session**,
 * so the client re-reads and retries against what is really there instead of
 * overwriting it (docs/plans/workouts-rebuild.md §8.4; tasks 2.3).
 *
 * The lift is deliberately narrow — only a plain-object cause with a `session`
 * key is published, as `data.session`. Anything else is left exactly as tRPC
 * shaped it, so no other feature starts leaking an internal cause to a client.
 */
const t = initTRPC.context<Context>().create({
  errorFormatter({ shape, error }) {
    const cause: unknown = error.cause;
    if (cause === null || typeof cause !== 'object' || !('session' in cause)) return shape;
    return { ...shape, data: { ...shape.data, session: (cause as { session: unknown }).session } };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

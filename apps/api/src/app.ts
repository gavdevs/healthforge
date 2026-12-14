import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { DateKeySchema, MAX_PHOTO_BYTES, PhotoPoseSchema } from '@healthforge/shared/schemas';
import { StreamableHTTPTransport } from '@hono/mcp';
import { serveStatic } from '@hono/node-server/serve-static';
import { trpcServer } from '@hono/trpc-server';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import type { Db } from './db/client';
import { createFoodApi } from './features/foodapi';
import type { FoodApi } from './features/foodapi/types';
import { type BundledPacks, loadBundledPacks } from './features/foods/bundled-loader';
import { defaultMealforgeClient, type MealforgeClient } from './features/mealforge/client';
import { createMediaRouter } from './features/media/router';
import { defaultMediaDir } from './features/media/service';
import { resolveStoredPath } from './features/progress/photoStore';
import { ingestPhoto } from './features/progress/service';
import { createMcpServer } from './mcp/server';
import { errorHandler } from './middleware/errorHandler';
import { appRouter, type Context, nutritionRouter } from './trpc';

export interface BuildAppOptions {
  /** injected in tests; defaults to the env-configured live clients */
  foodApi?: FoodApi;
  /** injected in tests; defaults to the verified packs under PACKS_DIR */
  packs?: BundledPacks | null;
  /** where progress photos live (spec §2.8: next to the SQLite file) */
  photosDir?: string;
  /**
   * The demo media pack (Phase 5A): HEALTHFORGE_MEDIA_DIR, or the default under
   * ~/.local/share. Never inside the repo — docs/research/harambe-media-policy.md.
   */
  mediaDir?: string;
  /**
   * The mealforge bridge client (FR-11): defaults to MEALFORGE_URL's client,
   * null when unset. Pass a stub in tests; pass null to force-disable even
   * when the environment carries a URL.
   */
  mealforge?: MealforgeClient | null;
  /**
   * LIGHTFARE_PROFILE, injected so tests need not touch the environment.
   * Defaults to the env value; empty/'full' serves everything, 'nutrition'
   * serves the diary half only (docs/device-sync.md).
   */
  profile?: string;
  /**
   * LIGHTFARE_SYNC_TOKEN, injected for the same reason. null means "not
   * configured" (the default), which leaves device.* unauthenticated.
   */
  syncToken?: string | null;
}

/** Content types the media route serves — stored files are re-encoded JPEGs,
 *  but the allowlist covers the SAFE_STORED_FILENAME formats. */
const MEDIA_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export function defaultPhotosDir(): string {
  return process.env.PHOTOS_DIR ?? './data/photos';
}

/** `LIGHTFARE_PROFILE=nutrition` — the diary half only (docs/device-sync.md). */
function isNutritionProfile(profile: string): boolean {
  return profile.trim().toLowerCase() === 'nutrition';
}

export function buildApp(db: Db, opts: BuildAppOptions = {}): Hono {
  const app = new Hono();
  const foodApi = opts.foodApi ?? createFoodApi();
  const packs = opts.packs === undefined ? loadBundledPacks() : opts.packs;
  const photosDir = opts.photosDir ?? defaultPhotosDir();
  const mediaDir = opts.mediaDir ?? defaultMediaDir();
  const profile = (opts.profile ?? process.env.LIGHTFARE_PROFILE ?? '').trim();
  const nutritionOnly = isNutritionProfile(profile);
  if (profile !== '' && !nutritionOnly && profile.toLowerCase() !== 'full') {
    console.warn(
      `[healthforge] unknown LIGHTFARE_PROFILE "${profile}" — serving the full surface (known: full, nutrition)`,
    );
  }
  // FR-11's config gate: MEALFORGE_URL set → the bridge exists (tools, routes,
  // web); unset → null and the whole bridge is hidden. The nutrition profile
  // has no bridge at all — neither its procedures nor its `/mcp` tools.
  const mealforge =
    opts.mealforge !== undefined ? opts.mealforge : nutritionOnly ? null : defaultMealforgeClient();
  const syncToken =
    opts.syncToken !== undefined ? opts.syncToken : (process.env.LIGHTFARE_SYNC_TOKEN ?? null);

  app.onError(errorHandler);

  // MCP endpoint (streamable http, stateless): a fresh server + transport per
  // request so concurrent client calls can't interleave. Not mounted under the
  // nutrition profile — that self-hoster asked for the diary, not the coach.
  if (!nutritionOnly) {
    app.all('/mcp', async (c) => {
      const transport = new StreamableHTTPTransport();
      await createMcpServer(db, foodApi, { mealforge, packs }).connect(transport);
      return transport.handleRequest(c);
    });
  }

  // `GET /trpc/engagement.rollup?weeks=8` — a chat agent's curl export reads
  // the same procedure the dashboard does. tRPC's GET convention parks the
  // input in `?input=`, so when a bare `weeks` arrives without it, rewrite the
  // request (never the response) to the encoded form. `?input=` and a bare
  // path are left untouched; the latter still defaults to 8 weeks.
  app.use('/trpc/*', async (c, next) => {
    const weeks = c.req.query('weeks');
    if (c.req.method === 'GET' && c.req.query('input') === undefined && weeks !== undefined) {
      const url = new URL(c.req.url);
      url.searchParams.set('input', JSON.stringify({ weeks: Number(weeks) }));
      c.req.raw = new Request(url, c.req.raw);
    }
    await next();
  });

  // Mount tRPC
  app.use(
    '/trpc/*',
    trpcServer({
      router: nutritionOnly ? nutritionRouter : appRouter,
      createContext: async ({ req }): Promise<Context> => ({
        req,
        db,
        foodApi,
        packs,
        photosDir,
        mealforge,
        syncToken,
      }),
    }),
  );

  // ---- progress photos (FR-5) — the two binary routes ----
  //
  // The upload: multipart (tRPC carries no binary), guarded by bodyLimit just
  // above the cap; the service re-checks the actual byte count, the
  // content-type allowlist, and — as the real gate — the sharp decode.
  app.use(
    '/api/progress/photo',
    bodyLimit({
      maxSize: MAX_PHOTO_BYTES + 512 * 1024, // multipart framing on top of the cap
      onError: () =>
        new Response(
          JSON.stringify({
            error: {
              message: `the upload exceeds the ${(MAX_PHOTO_BYTES / (1024 * 1024)) | 0} MB cap`,
            },
          }),
          { status: 413, headers: { 'content-type': 'application/json' } },
        ),
    }),
  );
  app.post('/api/progress/photo', async (c) => {
    try {
      const form = await c.req.parseBody();
      const file = form.file;
      if (!(file instanceof File)) {
        throw new Error('missing the "file" part');
      }
      const date = DateKeySchema.parse(String(form.date ?? ''));
      const pose = PhotoPoseSchema.parse(String(form.pose ?? ''));
      const buffer = Buffer.from(await file.arrayBuffer());
      const photo = await ingestPhoto(db, photosDir, {
        date,
        pose,
        buffer,
        contentType: file.type,
      });
      return c.json(photo, 201);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return c.json({ error: { message } }, 400);
    }
  });

  // The media route: local files only, one strict filename segment, resolved
  // inside the photos dir, 404 for anything else. Never a proxy, never an
  // external fetch — photos never leave the data dir.
  app.get('/media/photos/:filename', async (c) => {
    const filename = c.req.param('filename');
    const resolved = resolveStoredPath(photosDir, filename);
    if (resolved === null) {
      return c.text('not found', 404);
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(resolved);
    } catch {
      return c.text('not found', 404);
    }
    const ext = filename.slice(filename.lastIndexOf('.') + 1);
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': MEDIA_TYPES[ext] ?? 'application/octet-stream',
        // private: never a shared cache; the UUID names make files immutable
        'cache-control': 'private, max-age=86400',
      },
    });
  });

  // ---- demo media pack (Phase 5A) — local demos, Range-capable ----
  //
  // Workout content, so the nutrition profile does not mount it. The files live
  // outside the repo (HEALTHFORGE_MEDIA_DIR); an absent file answers 404 and the
  // UI falls back to the vendor link — docs/research/harambe-media-policy.md.
  if (!nutritionOnly) {
    app.route('/', createMediaRouter({ mediaDir, token: syncToken }));
  }

  // Serve the built web app when it exists (production container; dev uses
  // the Vite server + proxy instead). Registered last so /mcp, /trpc, and the
  // progress routes win.
  const webDist = process.env.WEB_DIST ?? '../web/dist';
  if (existsSync(webDist)) {
    app.use('/*', serveStatic({ root: webDist }));
    app.get('*', serveStatic({ path: `${webDist}/index.html` }));
  }

  return app;
}

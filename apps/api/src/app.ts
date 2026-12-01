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
import { resolveStoredPath } from './features/progress/photoStore';
import { ingestPhoto } from './features/progress/service';
import { createMcpServer } from './mcp/server';
import { errorHandler } from './middleware/errorHandler';
import { appRouter, type Context } from './trpc';

export interface BuildAppOptions {
  /** injected in tests; defaults to the env-configured live clients */
  foodApi?: FoodApi;
  /** injected in tests; defaults to the verified packs under PACKS_DIR */
  packs?: BundledPacks | null;
  /** where progress photos live (spec §2.8: next to the SQLite file) */
  photosDir?: string;
  /**
   * The mealforge bridge client (FR-11): defaults to MEALFORGE_URL's client,
   * null when unset. Pass a stub in tests; pass null to force-disable even
   * when the environment carries a URL.
   */
  mealforge?: MealforgeClient | null;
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

export function buildApp(db: Db, opts: BuildAppOptions = {}): Hono {
  const app = new Hono();
  const foodApi = opts.foodApi ?? createFoodApi();
  const packs = opts.packs === undefined ? loadBundledPacks() : opts.packs;
  const photosDir = opts.photosDir ?? defaultPhotosDir();
  // FR-11's config gate: MEALFORGE_URL set → the bridge exists (tools, routes,
  // web); unset → null and the whole bridge is hidden
  const mealforge = opts.mealforge !== undefined ? opts.mealforge : defaultMealforgeClient();

  app.onError(errorHandler);

  // MCP endpoint (streamable http, stateless): a fresh server + transport per
  // request so concurrent client calls can't interleave.
  app.all('/mcp', async (c) => {
    const transport = new StreamableHTTPTransport();
    await createMcpServer(db, foodApi, { mealforge, packs }).connect(transport);
    return transport.handleRequest(c);
  });

  // Mount tRPC
  app.use(
    '/trpc/*',
    trpcServer({
      router: appRouter,
      createContext: async ({ req }): Promise<Context> => ({
        req,
        db,
        foodApi,
        packs,
        photosDir,
        mealforge,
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

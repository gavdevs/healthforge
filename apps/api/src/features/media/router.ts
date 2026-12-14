// The demo media route (Phase 5A.2): `GET /media/demos/<slug>.mp4` and
// `.jpg`, served straight off disk with byte-range support so the browser plays
// a 31 MiB demo without buffering the whole file first.
//
// The fence is the same one the photo route uses: one strict filename segment
// resolved inside HEALTHFORGE_MEDIA_DIR, 404 for everything else — never a
// redirect to the vendor CDN, never a proxy, never a fetch.
//
// Auth: this server has no session-cookie layer (v1 is single-user, private
// network — see docs/device-sync.md §Optional auth). The route therefore uses
// the server's one existing gate, the same bearer token `device.*` reads, so an
// instance that is token-protected protects the media too, and an instance that
// is open on the tailnet stays as open as its other routes.

import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';

import * as svc from './service';

export interface MediaRouterOptions {
  /** where the pack lives — HEALTHFORGE_MEDIA_DIR or the default */
  mediaDir: string;
  /** LIGHTFARE_SYNC_TOKEN, or null/empty when the instance is open */
  token?: string | null;
}

/** URLs are content-stable (a re-fetch keeps the same filename), so a year. */
const CACHE_CONTROL = 'private, max-age=31536000';

/** Constant-time compare; the length guard keeps timingSafeEqual from throwing. */
function sameToken(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createMediaRouter(opts: MediaRouterOptions): Hono {
  const app = new Hono();
  const token = opts.token?.trim() ?? '';

  app.on(['GET', 'HEAD'], '/media/demos/:filename', async (c) => {
    if (token !== '') {
      const header = c.req.header('authorization') ?? '';
      const presented = /^bearer\s+(.+)$/i.exec(header.trim())?.[1]?.trim() ?? '';
      if (presented === '' || !sameToken(presented, token)) {
        return c.text('unauthorized', 401);
      }
    }

    const filename = c.req.param('filename');
    const parsed = svc.parseDemoFilename(filename);
    if (parsed === null) return c.text('not found', 404);

    // A broken manifest must not 500 a media request: resolution failures read
    // as "that file is not here", which is the honest answer for the player.
    const file = await svc.resolveDemoFile(opts.mediaDir, filename).catch(() => null);
    if (file === null) return c.text('not found', 404);

    const base: Record<string, string> = {
      'content-type': svc.contentTypeFor(parsed.ext),
      'accept-ranges': 'bytes',
      'cache-control': CACHE_CONTROL,
    };
    const plan = svc.parseRangeHeader(c.req.header('range'), file.size);
    if (plan.kind === 'unsatisfiable') {
      return c.body(null, 416, { ...base, 'content-range': `bytes */${file.size}` });
    }

    const range =
      plan.kind === 'partial' ? plan.range : { start: 0, end: Math.max(0, file.size - 1) };
    const length = file.size === 0 ? 0 : range.end - range.start + 1;
    const status: 200 | 206 = plan.kind === 'partial' ? 206 : 200;
    const headers: Record<string, string> = { ...base, 'content-length': String(length) };
    if (plan.kind === 'partial') {
      headers['content-range'] = `bytes ${range.start}-${range.end}/${file.size}`;
    }

    // HEAD gets the headers and no body; a GET reads exactly the range asked for.
    if (c.req.method === 'HEAD' || length === 0) return c.body(null, status, headers);
    const bytes = await svc.readSlice(file.path, range).catch(() => null);
    if (bytes === null) return c.text('not found', 404);
    return c.body(new Uint8Array(bytes), status, headers);
  });

  return app;
}

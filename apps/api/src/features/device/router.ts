// The device surface (Lightfare sync contract v1 rev 2) — four procedures,
// nothing else: `handshake` (protocol + capabilities + the server's day),
// `push` (one atomic batch of ordered upserts), `days` (the bounded reconcile
// read) and `state` (the plan read). Additive by design: no existing procedure
// changes shape, and the web/MCP surfaces are untouched.

import { timingSafeEqual } from 'node:crypto';

import { DeviceDaysInputSchema, DevicePushSchema } from '@healthforge/shared/schemas';
import { TRPCError } from '@trpc/server';

import { publicProcedure, router } from '../../trpcInit';
import * as svc from './service';

/** Constant-time compare; the length guard keeps timingSafeEqual from throwing. */
function sameToken(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Optional bearer auth, confined to this router (contract §Optional auth).
 * `LIGHTFARE_SYNC_TOKEN` unset — the default — leaves `device.*` as open as the
 * rest of the server, which is why an unset token means "private network only".
 * Set, every `device.*` call needs `Authorization: Bearer <token>` and answers
 * 401 without it. No other procedure reads the token, so the web app and the
 * MCP tools behave identically either way.
 */
const deviceProcedure = publicProcedure.use(({ ctx, next }) => {
  const expected = ctx.syncToken?.trim() ?? '';
  if (expected === '') return next();

  const header = ctx.req.headers.get('authorization') ?? '';
  const presented = /^bearer\s+(.+)$/i.exec(header.trim())?.[1]?.trim() ?? '';
  if (presented === '' || !sameToken(presented, expected)) {
    // the phone renders a 401 as TOKEN REFUSED; the message is the wire's
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'TOKEN REFUSED' });
  }
  return next();
});

export const deviceRouter = router({
  /** Query, no input, no database write. */
  handshake: deviceProcedure.query(() => svc.handshake()),

  push: deviceProcedure
    .input(DevicePushSchema)
    .mutation(({ ctx, input }) => svc.pushBatch(ctx.db, input)),

  /** Query, bounded range, no database write. */
  days: deviceProcedure
    .input(DeviceDaysInputSchema)
    .query(({ ctx, input }) => svc.getDays(ctx.db, input)),

  state: deviceProcedure.query(({ ctx }) => svc.getState(ctx.db)),
});

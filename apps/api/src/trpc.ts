// tRPC primitives live in trpcInit.ts so feature routers can import them from
// here without a circular-evaluation trap: the trpcInit import below runs
// before any feature router, and the re-exports resolve through to it.

import { publicProcedure, router } from './trpcInit';

export type { Context } from './trpcInit';
export { publicProcedure, router } from './trpcInit';

export const appRouter = router({
  // Liveness for the Docker HEALTHCHECK and uptime checks.
  health: publicProcedure.query((): { status: string } => {
    return { status: 'ok' };
  }),
  // P0 placeholder proving the typed client wiring end-to-end — the web
  // dashboard renders its response. Replaced by real procedures from P1.
  hello: publicProcedure.query((): { app: string; message: string } => {
    return {
      app: 'healthforge',
      message: 'HealthForge is alive — tRPC client wiring works.',
    };
  }),
});

export type AppRouter = typeof appRouter;

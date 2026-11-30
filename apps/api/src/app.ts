import { existsSync } from 'node:fs';

import { StreamableHTTPTransport } from '@hono/mcp';
import { serveStatic } from '@hono/node-server/serve-static';
import { trpcServer } from '@hono/trpc-server';
import { Hono } from 'hono';

import type { Db } from './db/client';
import { createFoodApi } from './features/foodapi';
import type { FoodApi } from './features/foodapi/types';
import { createMcpServer } from './mcp/server';
import { errorHandler } from './middleware/errorHandler';
import { appRouter, type Context } from './trpc';

export interface BuildAppOptions {
  /** injected in tests; defaults to the env-configured live clients */
  foodApi?: FoodApi;
}

export function buildApp(db: Db, opts: BuildAppOptions = {}): Hono {
  const app = new Hono();
  const foodApi = opts.foodApi ?? createFoodApi();

  app.onError(errorHandler);

  // MCP endpoint (streamable http, stateless): a fresh server + transport per
  // request so concurrent client calls can't interleave.
  app.all('/mcp', async (c) => {
    const transport = new StreamableHTTPTransport();
    await createMcpServer(db, foodApi).connect(transport);
    return transport.handleRequest(c);
  });

  // Mount tRPC
  app.use(
    '/trpc/*',
    trpcServer({
      router: appRouter,
      createContext: async ({ req }): Promise<Context> => ({ req, db, foodApi }),
    }),
  );

  // Serve the built web app when it exists (production container; dev uses
  // the Vite server + proxy instead). Registered last so /mcp and /trpc win.
  const webDist = process.env.WEB_DIST ?? '../web/dist';
  if (existsSync(webDist)) {
    app.use('/*', serveStatic({ root: webDist }));
    app.get('*', serveStatic({ path: `${webDist}/index.html` }));
  }

  return app;
}

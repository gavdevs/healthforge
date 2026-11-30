import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createFoodApi } from './features/foodapi';
import { createDb, type Db, migrateDb } from './db/client';

interface TrpcEnvelope<T> {
  result: { data: T };
}

async function query<T>(app: Hono, path: string): Promise<T> {
  const res = await app.request(path);
  expect(res.status).toBe(200);
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

function offlineFoodApi() {
  // tests never touch the network: USDA disabled, OFF pointed at an
  // unreachable port
  return createFoodApi({
    env: { USDA_API_KEY: '', OFF_BASE: 'http://127.0.0.1:9' },
    doh: { resolve: async () => null, cachedFor: () => undefined },
  });
}

describe('tRPC surface', () => {
  let db: Db;
  let app: Hono;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, new URL('./db/migrations', import.meta.url).pathname);
    app = buildApp(db, { foodApi: offlineFoodApi() });
  });

  it('health procedure answers ok (the Docker HEALTHCHECK path)', async () => {
    expect(await query<{ status: string }>(app, '/trpc/health')).toEqual({ status: 'ok' });
  });
});

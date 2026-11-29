import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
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

describe('tRPC surface', () => {
  let db: Db;
  let app: Hono;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, new URL('./db/migrations', import.meta.url).pathname);
    app = buildApp(db);
  });

  it('health procedure answers ok (the Docker HEALTHCHECK path)', async () => {
    expect(await query<{ status: string }>(app, '/trpc/health')).toEqual({ status: 'ok' });
  });

  it('hello placeholder proves the typed client wiring', async () => {
    expect(await query<{ app: string; message: string }>(app, '/trpc/hello')).toEqual({
      app: 'healthforge',
      message: 'HealthForge is alive — tRPC client wiring works.',
    });
  });
});

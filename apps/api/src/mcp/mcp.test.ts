import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { createDb, type Db, migrateDb } from '../db/client';

const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-06-18',
};

let requestId = 0;

async function rpc(app: Hono, method: string, params?: unknown): Promise<unknown> {
  requestId += 1;
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: MCP_HEADERS,
    body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  // streamable-http responses may arrive as SSE or plain JSON
  const dataLine = text
    .split('\n')
    .find((line) => line.startsWith('data:'))
    ?.slice(5)
    .trim();
  const jsonLine = dataLine ?? text;
  const parsed = JSON.parse(jsonLine) as { result?: unknown; error?: { message: string } };
  if (parsed.error) throw new Error(parsed.error.message);
  return parsed.result;
}

interface ToolCallResult {
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
}

async function callTool(app: Hono, name: string, args: unknown): Promise<ToolCallResult> {
  return (await rpc(app, 'tools/call', { name, arguments: args })) as ToolCallResult;
}

function payloadOf<T>(result: ToolCallResult): T {
  return JSON.parse(result.content[0]?.text ?? 'null') as T;
}

describe('MCP endpoint', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, new URL('../db/migrations', import.meta.url).pathname);
    app = buildApp(db);
  });

  it('answers initialize with the healthforge server info', async () => {
    const result = (await rpc(app, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'vitest', version: '0.0.0' },
    })) as { serverInfo: { name: string; version: string } };
    expect(result.serverInfo.name).toBe('healthforge');
    expect(result.serverInfo.version).toBe('0.1.0');
  });

  it('lists the P0 placeholder tool', async () => {
    const result = (await rpc(app, 'tools/list')) as { tools: Array<{ name: string }> };
    expect(result.tools.map((t) => t.name)).toEqual(['get_app_info']);
  });

  it('get_app_info answers a tools/call round trip with the app url', async () => {
    const result = await callTool(app, 'get_app_info', {});
    expect(result.isError).toBeFalsy();
    const payload = payloadOf<{ name: string; phase: string; appUrl: string }>(result);
    expect(payload.name).toBe('healthforge');
    expect(payload.phase).toBe('P0 scaffold');
    expect(payload.appUrl).toContain('http');
  });
});

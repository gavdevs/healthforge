import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { Db } from '../db/client';

function appUrl(): string {
  return process.env.APP_URL ?? 'http://localhost:3000';
}

function textResult(payload: unknown): { content: [{ type: 'text'; text: string }] } {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

// A fresh server is created per request (stateless streamable-http), so
// registration cost must stay trivial. P0 registers a single placeholder tool
// proving the tools/call path; the real Coach surface (push_nutrition_plan,
// push_workout_plan, get_weekly_summary, …) lands in P2+ per master spec §6.
export function createMcpServer(db: Db): McpServer {
  const server = new McpServer({ name: 'healthforge', version: '0.1.0' });

  server.registerTool(
    'get_app_info',
    {
      title: 'Get app info',
      description:
        'P0 placeholder: proves the MCP surface end-to-end (used by scripts/verify-mcp.sh). ' +
        'Returns the app name, phase, and the APP_URL to share with the user. ' +
        'The real Coach tools — push_nutrition_plan, push_workout_plan, get_weekly_summary, log_weight, … — land in P2+.',
      inputSchema: {},
    },
    () => {
      // the db handle is unused until real tools exist; keep it in scope so the
      // per-request signature matches what P2 will need
      void db;
      return textResult({ name: 'healthforge', phase: 'P0 scaffold', appUrl: appUrl() });
    },
  );

  return server;
}

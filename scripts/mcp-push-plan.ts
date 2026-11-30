// Scripted MCP client (card AC2): a real @modelcontextprotocol/sdk client
// over streamable HTTP pushing a nutrition plan through the v1 surface —
// proving the exact loop Coach runs on Sunday, against a running instance.
//
//   pnpm --dir apps/api exec tsx ../../scripts/mcp-push-plan.ts [base-url]
//
// Pushes plan A, then plan B — B lands active, A is archived and preserved
// in history (exactly one active enforced). Leaves B active so the dashboard
// shows the new targets after a refresh. WRITES — point at a scratch
// instance.
// The SDK import resolves through apps/api's dependency graph on purpose:
// this script lives at the repo root where pnpm does not link the SDK, and
// tsx resolves from the importing file's path. createRequire with apps/api
// as the base resolves through the package's exports map.
import { createRequire } from 'node:module';

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { Client } = (await import(
  requireFromApi.resolve('@modelcontextprotocol/sdk/client/index.js')
)) as typeof import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = (await import(
  requireFromApi.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js')
)) as typeof import('@modelcontextprotocol/sdk/client/streamableHttp.js');

const BASE = process.argv[2] ?? 'http://localhost:3000';
const dayKey = (offsetDays: number): string =>
  new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + offsetDays * 86_400_000));
const today = dayKey(0);

interface PlanRow {
  id: number;
  name: string | null;
  status: string;
}

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

function textOf(result: object): unknown {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content;
  const first = content?.[0];
  if (!first || first.type !== 'text')
    fail(`tool returned no text result: ${JSON.stringify(result)}`);
  try {
    return JSON.parse(first.text ?? 'null');
  } catch {
    fail(`tool result is not JSON: ${first?.text}`);
  }
}

const client = new Client({ name: 'mcp-push-plan', version: '0.0.0' });
const transport = new StreamableHTTPClientTransport(new URL('/mcp', BASE));
// connect() performs the initialize handshake; the server's identity and
// instructions are then readable off the client
await client.connect(transport);
console.log(`connected to ${BASE}/mcp`);

const serverInfo = client.getServerVersion();
if (serverInfo?.name !== 'healthforge') fail(`unexpected server ${serverInfo?.name ?? 'unknown'}`);
const instructions = client.getInstructions();
if (typeof instructions !== 'string' || instructions.length === 0) {
  fail('initialize returned no instructions block');
}
console.log(
  `ok: initialize — ${serverInfo?.name} v${serverInfo?.version}, instructions ${instructions.length} chars`,
);

const tools = (await client.listTools()).tools.map((t) => t.name);
for (const needed of ['push_nutrition_plan', 'get_active_nutrition_plan', 'get_nutrition_plans']) {
  if (!tools.includes(needed)) fail(`tool ${needed} missing from tools/list`);
}
console.log(`ok: tools/list — ${tools.length} tools`);

// push A — the plan the user confirmed in chat
const pushA = textOf(
  await client.callTool({
    name: 'push_nutrition_plan',
    arguments: {
      name: 'Scripted cut A',
      weekStart: today,
      targets: { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 },
      rateGoalKgPerWeek: -0.5,
      rationale: 'Scripted MCP client push (plan A) for AC2 verification.',
    },
  }),
) as { plan: PlanRow; archivedPlanId: number | null };
if (pushA.plan.status !== 'active') fail(`plan A not active: ${JSON.stringify(pushA)}`);
console.log(
  `ok: push A → plan ${pushA.plan.id} active (${pushA.archivedPlanId === null ? 'no prior' : `archived ${pushA.archivedPlanId}`})`,
);

// push B — archives A, lands active. weekStart today: a mid-week revision,
// so the dashboard measures today against B's targets immediately
const pushB = textOf(
  await client.callTool({
    name: 'push_nutrition_plan',
    arguments: {
      name: 'Scripted cut B',
      weekStart: today,
      targets: { kcal: 2_500, proteinG: 160, carbsG: 210, fatG: 75 },
      rateGoalKgPerWeek: -0.5,
      rationale: 'Scripted MCP client push (plan B) — the one the dashboard should show.',
    },
  }),
) as { plan: PlanRow; archivedPlanId: number | null };
if (pushB.plan.status !== 'active') fail(`plan B not active: ${JSON.stringify(pushB)}`);
if (pushB.archivedPlanId !== pushA.plan.id) {
  fail(`plan B did not archive A (archived ${pushB.archivedPlanId}, expected ${pushA.plan.id})`);
}
console.log(`ok: push B → plan ${pushB.plan.id} active, plan A (${pushA.plan.id}) archived`);

// verify over the same surface
const active = textOf(
  await client.callTool({ name: 'get_active_nutrition_plan', arguments: {} }),
) as { plan: PlanRow | null };
if (active.plan?.id !== pushB.plan.id) fail(`active plan is ${active.plan?.id}, expected B`);
console.log(`ok: get_active → plan B (${active.plan?.name}), one active`);

const history = textOf(await client.callTool({ name: 'get_nutrition_plans', arguments: {} })) as {
  plans: PlanRow[];
};
const activeCount = history.plans.filter((p) => p.status === 'active').length;
const archivedRow = history.plans.find((p) => p.id === pushA.plan.id);
if (activeCount !== 1) fail(`history shows ${activeCount} active plans — one-active broken`);
if (archivedRow?.status !== 'completed') fail(`plan A not preserved as completed in history`);
console.log(
  `ok: history — ${history.plans.length} plans, exactly one active, A preserved as completed`,
);

await client.close();
console.log(`\nAC2 verified over MCP: plan B (${pushB.plan.id}, 2500 kcal) is the active plan —`);
console.log(
  'refresh the dashboard; it should measure today against 2500 kcal / 160 P / 210 C / 75 F.',
);

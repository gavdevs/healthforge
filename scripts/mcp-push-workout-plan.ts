// Scripted MCP client (card AC1): a real @modelcontextprotocol/sdk client
// over streamable HTTP pushing a two-week workout plan through the v1
// surface — proving the exact push Coach makes after the Sunday review,
// against a running instance.
//
//   pnpm --dir apps/api exec tsx ../../scripts/mcp-push-workout-plan.ts [base-url]
//
// Pushes block A (two weeks, starting today), then block B — B lands active,
// A is archived and preserved in history (exactly one active enforced).
// Leaves B active so the web's Workouts page shows this week's sessions
// (today's included) after a refresh. WRITES — point at a scratch instance.
// The SDK import resolves through apps/api's dependency graph on purpose
// (same note as scripts/mcp-push-plan.ts).

import { createRequire } from 'node:module';

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { Client } = (await import(
  requireFromApi.resolve('@modelcontextprotocol/sdk/client/index.js')
)) as typeof import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = (await import(
  requireFromApi.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js')
)) as typeof import('@modelcontextprotocol/sdk/client/streamableHttp.js');

const BASE = process.argv[2] ?? 'http://localhost:3000';
const today = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());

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
  if (first?.type !== 'text') fail(`tool returned no text result: ${JSON.stringify(result)}`);
  try {
    return JSON.parse(first.text ?? 'null');
  } catch {
    fail(`tool result is not JSON: ${first?.text}`);
  }
}

// the two-week block, structured exactly the way the spec teaches Coach:
// weeks → sessions → exercises with sets / rep targets / load-or-RPE /
// progression notes
const SESSIONS = [
  {
    title: 'Push day',
    dayOffset: 0,
    exercises: [
      {
        name: 'Barbell Bench Press',
        exerciseId: 1,
        sets: 4,
        repTarget: '8-10',
        rpeTarget: 8,
        notes: 'add 2.5 kg when all sets hit 10',
      },
      {
        name: 'Overhead Press',
        exerciseId: 4,
        sets: 3,
        repTarget: '8-10',
        loadScheme: 'RIR 2',
        notes: 'keep the bar path vertical',
      },
      {
        name: 'Dumbbell Lateral Raise',
        exerciseId: 11,
        sets: 3,
        repTarget: '12-15',
        notes: 'light and strict',
      },
    ],
  },
  {
    title: 'Pull day',
    dayOffset: 2,
    exercises: [
      {
        name: 'Conventional Deadlift',
        exerciseId: 3,
        sets: 3,
        repTarget: '5',
        rpeTarget: 7,
        notes: 'reset each rep',
      },
      { name: 'Barbell Row', exerciseId: 5, sets: 4, repTarget: '8-10', rpeTarget: 8 },
      { name: 'Barbell Curl', exerciseId: 12, sets: 3, repTarget: '10-12' },
    ],
  },
  {
    title: 'Leg day',
    dayOffset: 4,
    exercises: [
      {
        name: 'Barbell Back Squat',
        exerciseId: 2,
        sets: 4,
        repTarget: '8-10',
        rpeTarget: 8,
        notes: 'depth first, then load',
      },
      { name: 'Romanian Deadlift', exerciseId: 6, sets: 3, repTarget: '10-12' },
      { name: 'Leg Press', exerciseId: 10, sets: 3, repTarget: '10-12' },
    ],
  },
];

function twoWeekBlock(name: string, rationale: string): object {
  return {
    name,
    startDate: today,
    weeks: [
      { label: 'Week 1 — find the loads', sessions: SESSIONS },
      { label: 'Week 2 — progress if clean', sessions: SESSIONS },
    ],
    rationale,
  };
}

const client = new Client({ name: 'mcp-push-workout-plan', version: '0.0.0' });
const transport = new StreamableHTTPClientTransport(new URL('/mcp', BASE));
await client.connect(transport);
console.log(`connected to ${BASE}/mcp`);

const serverInfo = client.getServerVersion();
if (serverInfo?.name !== 'healthforge') fail(`unexpected server ${serverInfo?.name ?? 'unknown'}`);
const instructions = client.getInstructions();
if (typeof instructions !== 'string' || instructions.length === 0) {
  fail('initialize returned no instructions block');
}
if (!instructions.includes('push_workout_plan')) {
  fail('instructions block does not teach the workout push semantics');
}
console.log(
  `ok: initialize — ${serverInfo?.name} v${serverInfo?.version}, instructions ${instructions.length} chars (workout semantics present)`,
);

const tools = (await client.listTools()).tools.map((t) => t.name);
for (const needed of ['push_workout_plan', 'get_active_workout_plan', 'complete_workout_plan']) {
  if (!tools.includes(needed)) fail(`tool ${needed} missing from tools/list`);
}
console.log(`ok: tools/list — ${tools.length} tools`);

// push A — the block the user confirmed in chat (two-step rule)
const pushA = textOf(
  await client.callTool({
    name: 'push_workout_plan',
    arguments: twoWeekBlock(
      'Scripted block A',
      'Scripted MCP client push (block A) for AC1 verification — a two-week accumulation.',
    ),
  }),
) as { plan: PlanRow; archivedPlanId: number | null };
if (pushA.plan.status !== 'active') fail(`block A not active: ${JSON.stringify(pushA)}`);
console.log(
  `ok: push A → block ${pushA.plan.id} active, two weeks (${pushA.archivedPlanId === null ? 'no prior' : `archived ${pushA.archivedPlanId}`})`,
);

// the active read: this week's sessions dated off the grid, today included
const activeA = textOf(
  await client.callTool({ name: 'get_active_workout_plan', arguments: {} }),
) as {
  plan: PlanRow | null;
  today: string;
  sessions: Array<{ date: string; title: string; isToday: boolean }>;
};
if (activeA.plan?.id !== pushA.plan.id) fail(`active block is ${activeA.plan?.id}, expected A`);
if (activeA.today !== today) fail(`server today ${activeA.today} != client today ${today}`);
if (activeA.sessions.length !== 3)
  fail(`expected 3 sessions this week, saw ${activeA.sessions.length}`);
const todaySession = activeA.sessions.find((s) => s.isToday);
if (
  todaySession === undefined ||
  todaySession.date !== today ||
  todaySession.title !== 'Push day'
) {
  fail(`today's session missing or wrong: ${JSON.stringify(activeA.sessions)}`);
}
console.log(
  `ok: get_active → this week: ${activeA.sessions.map((s) => `${s.date.slice(5)} ${s.title}`).join(', ')}`,
);
console.log(`ok: today's session — ${todaySession.title} on ${todaySession.date}`);

// push B — archives A, lands active: exactly one enforced
const pushB = textOf(
  await client.callTool({
    name: 'push_workout_plan',
    arguments: twoWeekBlock(
      'Scripted block B',
      'Scripted MCP client push (block B) — the one the Workouts page should show.',
    ),
  }),
) as { plan: PlanRow; archivedPlanId: number | null };
if (pushB.plan.status !== 'active') fail(`block B not active: ${JSON.stringify(pushB)}`);
if (pushB.archivedPlanId !== pushA.plan.id) {
  fail(`block B did not archive A (archived ${pushB.archivedPlanId}, expected ${pushA.plan.id})`);
}
console.log(`ok: push B → block ${pushB.plan.id} active, block A (${pushA.plan.id}) archived`);

// verify over the same surface
const activeB = textOf(
  await client.callTool({ name: 'get_active_workout_plan', arguments: {} }),
) as { plan: PlanRow | null; completion: { planned: number; done: number; pct: number | null } };
if (activeB.plan?.id !== pushB.plan.id) fail(`active block is ${activeB.plan?.id}, expected B`);
if (
  activeB.completion.planned !== 1 ||
  activeB.completion.done !== 0 ||
  activeB.completion.pct !== 0
) {
  fail(`completion should be 0 of 1 due today, saw ${JSON.stringify(activeB.completion)}`);
}
console.log(
  `ok: get_active → block B (${activeB.plan?.name}), completion ${activeB.completion.done}/${activeB.completion.planned} (${activeB.completion.pct}%)`,
);

await client.close();
console.log(`\nAC1 verified over MCP: block B (${pushB.plan.id}) is the one active workout plan —`);
console.log(
  "refresh the Workouts page; it should show this week's three sessions with today's Push day ready to log.",
);

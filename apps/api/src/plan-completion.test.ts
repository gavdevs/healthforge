// The plan-completion trail and the diary's honest no-goals state
// (2026-12-14: the owner's diary lost its bars because every row in
// `nutrition_plans` read `status = 'completed'`, and nothing recorded who
// completed the plan or why — `goals = null`, `goalSource = 'none'`, and the
// target line drew nothing at all).
//
// Two rules are pinned here:
//  1. every write that completes a plan records its own reason, so a fallback
//     day can always name the last plan and say what happened to it;
//  2. a day with no denominator reports `goalSource: 'none'` instead of
//     pretending the missing goal is zero.

import { addDays, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { getDay, logQuickAdd } from './features/diary/service';
import {
  completeNutritionPlan,
  getLastCompletedPlan,
  getNutritionPlans,
  pushNutritionPlan,
} from './features/plans/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;
const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-06-18',
};

const TODAY = todayKey();
const WEEK_START = addDays(TODAY, -3);

const PLAN = {
  name: 'Guard week 1',
  weekStart: WEEK_START,
  targets: { kcal: 2_400, proteinG: 170, carbsG: 40, fatG: 173 },
  perDay: {},
  rationale: 'Synthetic plan for the completion trail.',
};

interface TrpcEnvelope<T> {
  result: { data: T };
}

async function trpcMutate<T>(app: Hono, path: string, input: unknown): Promise<T> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const errBody = (await res.json()) as { error?: { message?: string } };
    throw new Error(`tRPC ${path} failed (${res.status}): ${errBody.error?.message ?? 'unknown'}`);
  }
  return ((await res.json()) as TrpcEnvelope<T>).result.data;
}

let requestId = 0;
async function callTool(app: Hono, name: string, args: unknown): Promise<{ text: string }> {
  requestId += 1;
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: MCP_HEADERS,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: requestId,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  const dataLine = text
    .split('\n')
    .find((line) => line.startsWith('data:'))
    ?.slice(5)
    .trim();
  const parsed = JSON.parse(dataLine ?? text) as {
    result?: { content?: Array<{ text?: string }>; isError?: boolean };
    error?: { message: string };
  };
  if (parsed.error) throw new Error(parsed.error.message);
  if (parsed.result?.isError) throw new Error(parsed.result.content?.[0]?.text ?? 'tool error');
  return { text: parsed.result?.content?.[0]?.text ?? 'null' };
}

let db: Db;
let app: Hono;
beforeEach(() => {
  db = createDb(':memory:');
  migrateDb(db, MIGRATIONS);
  app = buildApp(db, { mealforge: null });
});
afterEach(() => db.$client.close());

describe('nutrition plan completion trail', () => {
  it('records `push` when the next week archives the prior plan', async () => {
    await pushNutritionPlan(db, PLAN, 'coach');
    const second = await pushNutritionPlan(
      db,
      { ...PLAN, name: 'Guard week 2', weekStart: addDays(WEEK_START, 7) },
      'coach',
    );

    // the returned `archived` is the pre-archive snapshot; the row is the truth
    expect(second.archived?.id).toBeDefined();
    // read back through the service: the reason survives the round trip
    const history = await getNutritionPlans(db, 10);
    const archived = history.find((plan) => plan.name === 'Guard week 1');
    expect(archived?.status).toBe('completed');
    expect(archived?.completedAt).not.toBeNull();
    expect(archived?.completedReason).toBe('push');
  });

  it('records `manual` from the web close-out and `mcp` from Coach', async () => {
    const manual = await trpcMutate<{
      plan: { id: number; status: string; completedReason: string | null };
    }>(app, 'plans.push', PLAN);
    expect(manual.plan.completedReason).toBeNull();

    const webCompleted = await trpcMutate<{ status: string; completedReason: string | null }>(
      app,
      'plans.complete',
      {},
    );
    expect(webCompleted.status).toBe('completed');
    expect(webCompleted.completedReason).toBe('manual');

    // the same tool Coach calls, through the real MCP surface
    await trpcMutate(app, 'plans.push', { ...PLAN, name: 'Guard week 2' });
    const mcpCompleted = JSON.parse(
      (await callTool(app, 'complete_nutrition_plan', { confirm: true })).text,
    ) as { status: string; completedReason: string | null };
    expect(mcpCompleted.status).toBe('completed');
    expect(mcpCompleted.completedReason).toBe('mcp');

    const history = await getNutritionPlans(db, 10);
    expect(history.map((plan) => plan.completedReason)).toContain('manual');
    expect(history.map((plan) => plan.completedReason)).toContain('mcp');
  });

  it('leaves a pre-0019 row’s reason null rather than inventing one', async () => {
    await pushNutritionPlan(db, PLAN, 'coach');
    // raw SQL is how a row written before the trail looked
    db.$client
      .prepare(
        "UPDATE nutrition_plans SET status = 'completed', completed_at = ?, completed_reason = NULL",
      )
      .run(Date.now());

    const last = getLastCompletedPlan(db);
    expect(last?.status).toBe('completed');
    expect(last?.completedReason).toBeNull();
  });
});

describe('the diary states a missing denominator', () => {
  const dayView = () => getDay(db, TODAY);

  it('measures the day against the active plan', async () => {
    await pushNutritionPlan(db, PLAN, 'coach');
    await logQuickAdd(db, {
      date: TODAY,
      mealType: 'lunch',
      name: 'Guard lunch',
      kcal: 508,
      proteinG: 40,
      carbsG: 12,
      fatG: 33,
      sugarG: 0,
      sodiumMg: 0,
    });

    const day = await dayView();
    expect(day.goalSource).toBe('plan');
    expect(day.goals.kcal).toBe(2_400);
    expect(day.planName).toBe('Guard week 1');
    expect(day.lastPlan).toBeNull();
  });

  it('names the last plan and reports `none` when nothing states a goal', async () => {
    await pushNutritionPlan(db, PLAN, 'coach');
    const completed = await completeNutritionPlan(db, null, 'manual');
    await logQuickAdd(db, {
      date: TODAY,
      mealType: 'lunch',
      name: 'Guard lunch',
      kcal: 508,
      proteinG: 40,
      carbsG: 12,
      fatG: 33,
      sugarG: 0,
      sodiumMg: 0,
    });

    const day = await dayView();
    // the same day, one write later: no denominator anywhere
    expect(day.goalSource).toBe('none');
    expect(day.goals).toStrictEqual({});
    expect(day.planName).toBeNull();
    expect(day.lastPlan?.name).toBe('Guard week 1');
    expect(day.lastPlan?.weekStart).toBe(WEEK_START);
    expect(day.lastPlan?.completedReason).toBe('manual');
    expect(day.lastPlan?.completedReason).toBe(completed.completedReason);
    // logged amounts are still reported — nothing is coerced to zero
    expect(day.reportedTotals.kcal).toBe(508);
  });

  it('falls back to settings goals and still names the last plan', async () => {
    await pushNutritionPlan(db, PLAN, 'coach');
    await completeNutritionPlan(db, null, 'mcp');
    await trpcMutate(app, 'settings.setGoals', { kcal: 2_000 });

    const day = await dayView();
    expect(day.goalSource).toBe('settings');
    expect(day.goals.kcal).toBe(2_000);
    expect(day.lastPlan?.name).toBe('Guard week 1');
    expect(day.lastPlan?.completedReason).toBe('mcp');
  });
});

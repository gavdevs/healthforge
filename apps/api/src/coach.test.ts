// P2 coach-surface integration tests (tRPC tier): the plan lifecycle, the
// diary's plan-aware goal bar, the weekly summary's time-off exclusion, and
// the engine-config tunables — the same service functions the MCP tools call.

import { addDays, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { logQuickAdd } from './features/diary/service';
import { createTimeOffWindow } from './features/timeoff/service';
import { logWeight } from './features/weight/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

interface TrpcEnvelope<T> {
  result: { data: T };
}

async function trpcQuery<T>(app: Hono, path: string, input?: unknown): Promise<T> {
  const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await app.request(`/trpc/${path}${qs}`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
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
  const body = (await res.json()) as TrpcEnvelope<T>;
  return body.result.data;
}

async function expectTrpcError(app: Hono, path: string, input: unknown): Promise<string> {
  const res = await app.request(`/trpc/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  expect(res.ok).toBe(false);
  const errBody = (await res.json()) as { error?: { message?: string } };
  return errBody.error?.message ?? '';
}

const TODAY = todayKey();
const WIN_START = addDays(TODAY, -13);

async function seedFlatWeek(db: Db): Promise<void> {
  for (let i = 0; i <= 14; i++) {
    await logWeight(db, { date: addDays(TODAY, -14 + i), kg: 80 });
  }
  for (let i = 0; i < 14; i++) {
    await logQuickAdd(db, {
      date: addDays(WIN_START, i),
      mealType: 'dinner',
      name: 'synthetic day',
      kcal: 2_500,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      fiberG: 0,
      sugarG: 0,
      sodiumMg: 0,
    });
  }
}

const PLAN_A = {
  name: 'Cut week 1',
  weekStart: WIN_START,
  targets: { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 },
  rationale: 'Moderate deficit off the flat-trend expenditure.',
  rateGoalKgPerWeek: -0.5,
};

describe('P2 coach surface (tRPC)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db);
  });

  it('plans lifecycle: push → active → second push archives → history with adherence → complete', async () => {
    await seedFlatWeek(db);
    const first = await trpcMutate<{
      plan: { id: number; status: string };
      archivedId: number | null;
    }>(app, 'plans.push', PLAN_A);
    expect(first.plan.status).toBe('active');
    expect(first.archivedId).toBeNull();

    const active = await trpcQuery<{
      plan: { id: number; targets: { kcal: number } } | null;
      adherence: Array<{ planned: { kcal: number } | null }>;
    }>(app, 'plans.active');
    expect(active.plan?.id).toBe(first.plan.id);
    expect(active.adherence).toHaveLength(7);
    expect(active.adherence.every((r) => r.planned?.kcal === 2_400)).toBe(true);

    const second = await trpcMutate<{ plan: { id: number }; archivedId: number | null }>(
      app,
      'plans.push',
      {
        name: 'Cut week 2',
        weekStart: addDays(TODAY, 1),
        targets: { kcal: 2_100, proteinG: 155, carbsG: 180, fatG: 65 },
        rationale: 'Held after the estimate stabilized.',
        rateGoalKgPerWeek: -0.5,
      },
    );
    expect(second.archivedId).toBe(first.plan.id);

    // the DB-level one-active guarantee
    const activeRows = db.$client
      .prepare("SELECT COUNT(*) AS c FROM nutrition_plans WHERE status = 'active'")
      .get() as { c: number };
    expect(activeRows.c).toBe(1);

    const list = await trpcQuery<{
      plans: Array<{
        id: number;
        status: string;
        adherence: Array<{ planned: { kcal: number } | null; actual: { kcal: number } | null }>;
      }>;
    }>(app, 'plans.list', { limit: 10 });
    expect(list.plans).toHaveLength(2);
    expect(list.plans[0]?.status).toBe('active');
    // the archived plan's own week carries the per-day overlay
    const archived = list.plans.find((p) => p.id === first.plan.id);
    expect(archived?.status).toBe('completed');
    expect(archived?.adherence).toHaveLength(7);
    expect(archived?.adherence.every((r) => r.planned?.kcal === 2_400)).toBe(true);
    expect(archived?.adherence.every((r) => r.actual?.kcal === 2_500)).toBe(true);

    // completing the active plan; a repeat is an honest error
    const completed = await trpcMutate<{ id: number; status: string }>(app, 'plans.complete', {});
    expect(completed.status).toBe('completed');
    const repeat = await expectTrpcError(app, 'plans.complete', {});
    expect(repeat).toContain('no active plan');
  });

  it('per-day overrides apply only inside the plan week and are refused outside', async () => {
    const bad = await expectTrpcError(app, 'plans.push', {
      ...PLAN_A,
      perDay: { [addDays(WIN_START, 7)]: { kcal: 1_800 } },
    });
    expect(bad).toContain('outside the plan week');

    const overrideDate = addDays(WIN_START, 3);
    await trpcMutate(app, 'plans.push', {
      ...PLAN_A,
      perDay: { [overrideDate]: { kcal: 1_800 } },
    });
    const active = await trpcQuery<{
      plan: { perDay: Record<string, { kcal?: number }> } | null;
      adherence: Array<{ date: string; planned: { kcal: number } | null }>;
    }>(app, 'plans.active');
    expect(active.plan?.perDay[overrideDate]?.kcal).toBe(1_800);
    const row = active.adherence.find((r) => r.date === overrideDate);
    expect(row?.planned?.kcal).toBe(1_800);
    const other = active.adherence.find((r) => r.date !== overrideDate);
    expect(other?.planned?.kcal).toBe(2_400);
  });

  it('the diary measures the day against the active plan (FR-8 dashboard targets)', async () => {
    // settings-level goal is the pre-plan fallback
    await trpcMutate(app, 'settings.setGoals', { kcal: 3_000 });
    const before = await trpcQuery<{ goals: { kcal?: number }; goalSource: string }>(
      app,
      'diary.getDay',
      { date: TODAY },
    );
    expect(before.goalSource).toBe('settings');
    expect(before.goals.kcal).toBe(3_000);

    await trpcMutate(app, 'plans.push', PLAN_A);
    const after = await trpcQuery<{
      goals: { kcal?: number; proteinG?: number };
      goalSource: string;
      planName: string | null;
    }>(app, 'diary.getDay', { date: TODAY });
    expect(after.goalSource).toBe('plan');
    expect(after.goals.kcal).toBe(2_400);
    expect(after.goals.proteinG).toBe(150);
    expect(after.planName).toBe('Cut week 1');

    // before the plan's weekStart the settings-level goals return
    const earlier = await trpcQuery<{ goalSource: string; planName: string | null }>(
      app,
      'diary.getDay',
      { date: addDays(WIN_START, -1) },
    );
    expect(earlier.goalSource).toBe('settings');
    expect(earlier.planName).toBeNull();
  });

  it('weekly summary excludes time-off windows from the averages and flags them', async () => {
    await seedFlatWeek(db);
    // one vacation day inside the window: its intake climbs to 9,000 kcal
    // (the 2,500 synthetic seed + a 6,500 feast) — excluded, it never drags
    const vacationDate = addDays(TODAY, -2);
    await createTimeOffWindow(db, {
      startDate: vacationDate,
      endDate: vacationDate,
      label: 'Vacation',
    });
    await logQuickAdd(db, {
      date: vacationDate,
      mealType: 'snack',
      name: 'feast',
      kcal: 6_500,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      fiberG: 0,
      sugarG: 0,
      sodiumMg: 0,
    });

    const summary = await trpcQuery<{
      expenditure: {
        meanDailyIntakeKcal: number | null;
        kcalPerDay: number | null;
        eligibleDays: number;
        timeOffDays: number;
        completeness: number;
      };
      adherence: Array<{ date: string; timeOff: boolean }>;
      flags: Array<{ code: string; detail: string }>;
      timeOffExcluded: Array<{ date: string; label: string }>;
    }>(app, 'weekly.summary');

    // without the window the vacation day (9,000) would drag the mean to
    // (13×2500+9000)/14 = 2964.29; excluded, the estimate sees the other 13
    expect(summary.expenditure.meanDailyIntakeKcal).toBe(2_500);
    expect(summary.expenditure.kcalPerDay).toBe(2_500);
    expect(summary.expenditure.eligibleDays).toBe(13);
    expect(summary.expenditure.timeOffDays).toBe(1);
    expect(summary.expenditure.completeness).toBe(1);
    expect(summary.flags.map((f) => f.code)).toContain('time_off_excluded');
    expect(summary.timeOffExcluded).toEqual([{ date: vacationDate, label: 'Vacation' }]);
    const row = summary.adherence.find((r) => r.date === vacationDate);
    expect(row?.timeOff).toBe(true);
  });

  it('time-off windows CRUD over tRPC', async () => {
    await trpcMutate(app, 'weekly.timeOffCreate', {
      startDate: TODAY,
      endDate: addDays(TODAY, 2),
      label: 'Illness',
    });
    const list = await trpcQuery<Array<{ id: number; label: string }>>(app, 'weekly.timeOffList');
    expect(list).toHaveLength(1);
    expect(list[0]?.label).toBe('Illness');
    await trpcMutate(app, 'weekly.timeOffDelete', { id: list[0]!.id });
    const after = await trpcQuery<unknown[]>(app, 'weekly.timeOffList');
    expect(after).toHaveLength(0);
  });

  it('engine tunables round-trip through settings and the floor guardrail follows them', async () => {
    await seedFlatWeek(db);
    await trpcMutate(app, 'plans.push', PLAN_A);

    const defaults = await trpcQuery<{ calorieFloorKcal: number; windowDays: number }>(
      app,
      'settings.getEngineConfig',
    );
    expect(defaults.calorieFloorKcal).toBe(1_500);
    expect(defaults.windowDays).toBe(14);

    // raise the floor to 2,300 — above the capped suggestion (2,100)
    await trpcMutate(app, 'settings.setEngineConfig', { calorieFloorKcal: 2_300 });
    const summary = await trpcQuery<{
      suggested: { targets: { kcal: number } | null; flags: Array<{ code: string }> };
    }>(app, 'weekly.summary');
    expect(summary.suggested.targets?.kcal).toBe(2_300);
    expect(summary.suggested.flags.map((f) => f.code)).toContain('calorie_floor');

    // restoring the default drops the flag again
    await trpcMutate(app, 'settings.setEngineConfig', { calorieFloorKcal: 1_500 });
    const restored = await trpcQuery<{
      suggested: { targets: { kcal: number } | null; flags: Array<{ code: string }> };
    }>(app, 'weekly.summary');
    expect(restored.suggested.targets?.kcal).toBe(2_100);
    expect(restored.suggested.flags.map((f) => f.code)).not.toContain('calorie_floor');
  });

  it('weekly.dayStatus and weekly.nextBestAction mirror the MCP companions', async () => {
    const action = await trpcQuery<{ nextAction: string }>(app, 'weekly.nextBestAction');
    expect(action.nextAction).toBe('log_baseline_weight');

    await logWeight(db, { date: TODAY, kg: 80 });
    await logQuickAdd(db, {
      date: TODAY,
      mealType: 'breakfast',
      name: 'first meal',
      kcal: 600,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      fiberG: 0,
      sugarG: 0,
      sodiumMg: 0,
    });
    const next = await trpcQuery<{ nextAction: string }>(app, 'weekly.nextBestAction');
    expect(next.nextAction).toBe('push_first_plan');

    await trpcMutate(app, 'plans.push', PLAN_A);
    const ready = await trpcQuery<{ nextAction: string; ready: boolean }>(
      app,
      'weekly.nextBestAction',
    );
    expect(ready.ready).toBe(true);
    expect(ready.nextAction).toBe('weekly_review');

    const status = await trpcQuery<{
      date: string;
      targets: { kcal: number } | null;
      totals: { kcal: number };
      codes: Array<{ code: string; severity: string }>;
    }>(app, 'weekly.dayStatus', {});
    expect(status.date).toBe(TODAY);
    expect(status.targets?.kcal).toBe(2_400);
    expect(status.totals.kcal).toBe(600);
    // 600 of 2,400 is 25% → low_intake_today at severity high
    const nudge = status.codes.find((c) => c.code === 'low_intake_today');
    expect(nudge?.severity).toBe('high');
  });
});

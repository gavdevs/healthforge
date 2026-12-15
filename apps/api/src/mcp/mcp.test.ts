import { readFileSync } from 'node:fs';

import {
  type BandLadderView,
  BRIDGE_TOOL_CONTRACTS,
  CustomFoodInputSchema,
  TOOL_CONTRACTS,
} from '@healthforge/shared/schemas';
import { addDays, NEWTONS_PER_KG, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { insertArchiveLog } from '../db/archive-fixture';
import { createDb, type Db, migrateDb } from '../db/client';
import { workoutLogs } from '../db/schema';
import { applyExerciseGuides } from '../db/seeds/exercise-guides';
import { getDay, logQuickAdd } from '../features/diary/service';
import { createEquipment } from '../features/equipment/service';
import type { ApiFoodDraft, FoodApi } from '../features/foodapi/types';
import {
  createCustomFood,
  favorites,
  recents,
  searchLocal,
  setFavorite,
  updateCustomFood,
} from '../features/foods/service';
import { logWeight } from '../features/weight/service';
import { pushWorkoutPlan } from '../features/workouts/service';
import { sessionByRef } from '../features/workouts/session-reads';
import { closeSession, openSession, upsertSet } from '../features/workouts/sessions';
import { COACH_INSTRUCTIONS } from './server';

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

async function callOk<T>(app: Hono, name: string, args: unknown): Promise<T> {
  const result = await callTool(app, name, args);
  expect(result.isError).toBeFalsy();
  return payloadOf<T>(result);
}

async function callErr(app: Hono, name: string, args: unknown): Promise<string> {
  const result = await callTool(app, name, args);
  expect(result.isError).toBe(true);
  return result.content[0]?.text ?? '';
}

const MIGRATIONS = new URL('../db/migrations', import.meta.url).pathname;

const V1_TOOLS = [
  'get_app_info',
  'push_nutrition_plan',
  'get_active_nutrition_plan',
  'get_nutrition_plans',
  'complete_nutrition_plan',
  'push_workout_plan',
  'get_active_workout_plan',
  'get_last_exercise',
  'complete_workout_plan',
  'log_workout',
  'get_comparable_sets',
  'list_exercises',
  'list_equipment',
  'band_force',
  'get_exercise',
  'set_if_then_plan',
  'coach_note',
  'get_weekly_summary',
  'get_day_status',
  'get_next_best_action',
  'get_weight_trend',
  'log_weight',
  'search_foods',
  'get_food',
  'lookup_barcode',
  'create_custom_food',
  'create_food',
  'update_food',
  'list_foods',
  'set_food_favorite',
  'get_food_portions',
  'log_food',
  'get_diary_day',
  'delete_diary_entry',
  'log_water',
  'log_fast',
  'get_band_ladder',
  'get_workout_session',
].sort();

// the hand-checked synthetic week (AC4): flat 80.0 kg weigh-ins every day and
// 2,500 kcal logged each day of the trailing 14-day window, relative to the
// real today — the same week scripts/seed-synthetic-week.ts writes.
const TODAY = todayKey();
const WIN_START = addDays(TODAY, -13);

async function seedSyntheticWeek(db: Db): Promise<void> {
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

describe('MCP v1 surface', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, new URL('../db/migrations', import.meta.url).pathname);
    app = buildApp(db);
  });

  it('answers initialize with server info and the coach instructions block', async () => {
    const result = (await rpc(app, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'vitest', version: '0.0.0' },
    })) as { serverInfo: { name: string; version: string }; instructions?: string };
    expect(result.serverInfo.name).toBe('healthforge');
    expect(result.serverInfo.version).toBe('0.7.0');
    expect(result.instructions).toBe(COACH_INSTRUCTIONS);
  });

  it('keeps the instructions block under the 2,000-char budget and covers the conventions', () => {
    // AC1: the Almanac-audit craft item — a unit test owns the budget
    expect(COACH_INSTRUCTIONS.length).toBeLessThan(2_000);
    expect(COACH_INSTRUCTIONS).toContain('YYYY-MM-DD'); // date convention
    expect(COACH_INSTRUCTIONS).toContain('today/nowLocal'); // trust the server clock
    expect(COACH_INSTRUCTIONS).toContain('log_weight: retry-safe; same-day entry replaces');
    expect(COACH_INSTRUCTIONS).toContain('never invent kcal'); // refusal boundary
    expect(COACH_INSTRUCTIONS).toContain(
      'complete_nutrition_plan, complete_workout_plan: destructive; require confirm: true',
    );
    expect(COACH_INSTRUCTIONS).toContain('No medical advice'); // refusal boundary
    // P3: the workout push rides the same idempotency + review rails
    expect(COACH_INSTRUCTIONS).toContain(
      'push_nutrition_plan, push_workout_plan: accept dry_run: true; preview without writing',
    );
    expect(COACH_INSTRUCTIONS).toContain('push on an explicit yes. NOT retry-safe');
    expect(COACH_INSTRUCTIONS).toContain('workout completion');
    // P6: the small trackers' honest retry semantics + the summary roll-ups
    expect(COACH_INSTRUCTIONS).toContain('log_food: NOT retry-safe; repeat double-logs');
    expect(COACH_INSTRUCTIONS).toContain('log_water: NOT retry-safe; repeat adds a glass');
    expect(COACH_INSTRUCTIONS).toContain(
      'log_fast: start is idempotent; end errors with none open',
    );
    expect(COACH_INSTRUCTIONS).toContain('water + fasting roll-ups');
  });

  it('lists the existing surface and classifies every registered tool once', async () => {
    const result = (await rpc(app, 'tools/list')) as {
      tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
    };
    const names = result.tools.map((t) => t.name).sort();
    expect(names).toEqual(V1_TOOLS);
    expect(names).toEqual(TOOL_CONTRACTS.map((row) => row.tool).sort());
    // every guarded write declares confirm in its schema — the completion pair
    // plus the coach's two writes — so omission reaches the handler and comes
    // back as an effect-specific error rather than a generic validation error
    const CONFIRM_TOOLS = new Set([
      'complete_nutrition_plan',
      'complete_workout_plan',
      'set_if_then_plan',
      'coach_note',
      'delete_diary_entry',
    ]);
    for (const tool of result.tools) {
      const { confirm, dry_run } = tool.inputSchema.properties;
      // log_workout is the one writer that both previews and confirms a replace
      const approval =
        tool.name.startsWith('complete_') ||
        tool.name === 'log_workout' ||
        CONFIRM_TOOLS.has(tool.name);
      const preview = tool.name.startsWith('push_') || tool.name === 'log_workout';
      expect(confirm !== undefined).toBe(approval);
      expect(dry_run !== undefined).toBe(preview);
    }
  });

  it('lists the seeded owner ladder with current/next and is repeat-safe', async () => {
    const measuredSpec = {
      minForceN: 10,
      maxForceN: 50,
      restLengthMm: 965.2,
      maxElongationMm: 2895.6,
    };
    const byLabel = new Map(
      ['Orange band', 'Yellow band', 'White band', 'Light Green band', 'Heavy Green band'].map(
        (label) => [label, createEquipment(db, { label, kind: 'band', bandSpec: measuredSpec })],
      ),
    );
    const white = byLabel.get('White band');
    const yellow = byLabel.get('Yellow band');
    if (white === undefined || yellow === undefined) throw new Error('missing band seed');
    await insertArchiveLog(db, {
      date: TODAY,
      sessionTitle: 'MCP band day',
      exercises: [
        {
          name: 'Band row',
          sets: [
            {
              reps: 12,
              kg: 0,
              equipment: {
                romMm: 300,
                stack: [
                  { equipmentId: white.id, doubled: false },
                  { equipmentId: yellow.id, doubled: false },
                ],
              },
            },
          ],
        },
      ],
    });

    const first = await callOk<BandLadderView>(app, 'get_band_ladder', {});
    expect(first.steps).toHaveLength(31);
    expect(first.current?.label).toBe('White + Yellow');
    expect(first.next?.label).toBe('White + Yellow + Orange');
    expect(first.previous?.label).toBe('White + Orange');
    expect(first.steps.some((step) => step.bands.some((band) => band === 'black'))).toBe(false);
    expect(first.steps.some((step) => step.bands.some((band) => band === 'blue-kong'))).toBe(false);
    expect(first.excludedRungs).toBe(96);

    const count = (table: string): number => {
      const row = db.$client.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as
        | { n: number }
        | undefined;
      return row?.n ?? 0;
    };
    const before = ['equipment', 'workout_plans', 'workout_logs'].map(count);
    const second = await callOk<BandLadderView>(app, 'get_band_ladder', {});
    expect(second).toEqual(first);
    expect(['equipment', 'workout_plans', 'workout_logs'].map(count)).toEqual(before);

    // a what-if anchor moves current/next without writing anything
    const top = first.steps.at(-1);
    if (top === undefined) throw new Error('no top rung');
    const anchored = await callOk<BandLadderView>(app, 'get_band_ladder', {
      fromStepId: top.id,
    });
    expect(anchored.current?.id).toBe(top.id);
    expect(anchored.next).toBeNull();
    expect(['equipment', 'workout_plans', 'workout_logs'].map(count)).toEqual(before);
  });

  it('documents every base and bridge tool effect, approval, retry, and boundary', () => {
    const doc = readFileSync(
      new URL('../../../../docs/mcp-write-contract.md', import.meta.url),
      'utf8',
    );
    const rows = doc
      .split('\n')
      .filter((line) => /^\|\s+[a-z][a-z_]+\s+\|/.test(line))
      .map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
    expect(rows).toEqual(
      [...TOOL_CONTRACTS, ...BRIDGE_TOOL_CONTRACTS].map(
        ({ tool, effectClass, confirmation, retry, neverDoes }) => [
          tool,
          effectClass,
          confirmation,
          retry,
          neverDoes,
        ],
      ),
    );
  });

  it('the P4 fence: the surface stays photo-free', async () => {
    // photos never gain an MCP surface (spec §2.8) — pinned here so a future
    // tool accidentally drifts into the fence and fails loudly
    const result = (await rpc(app, 'tools/list')) as {
      tools: Array<{ name: string; description?: string }>;
    };
    expect(result.tools.map((t) => t.name).join()).not.toMatch(/photo|image|picture/i);
    for (const tool of result.tools) {
      expect(`${tool.name} ${tool.description ?? ''}`).not.toMatch(/photo|picture/i);
    }
    // the refusal boundary stays taught in the instructions block
    expect(COACH_INSTRUCTIONS).toContain('unreachable over MCP');
  });

  it('get_app_info still shares the app url', async () => {
    const payload = await callOk<{ name: string; phase: string; appUrl: string }>(
      app,
      'get_app_info',
      {},
    );
    expect(payload.name).toBe('healthforge');
    expect(payload.appUrl).toContain('http');
  });

  it('log_weight is idempotent per day; get_weight_trend reads the series', async () => {
    // two calls for the same date — one weigh-in, the second replaces
    await callOk(app, 'log_weight', { kg: 79.9 });
    await callOk(app, 'log_weight', { kg: 80.1 });
    const rows = db.$client.prepare('SELECT COUNT(*) AS c FROM weight_entries').get() as {
      c: number;
    };
    expect(rows.c).toBe(1);

    const series = await callOk<{
      entries: Array<{ kg: number }>;
      trend: { rateKgPerWeek: number | null };
      latest: { kg: number } | null;
    }>(app, 'get_weight_trend', { days: 90 });
    expect(series.entries).toHaveLength(1);
    expect(series.latest?.kg).toBe(80.1);
  });

  it('get_day_status flags a fresh install: no plan, no weigh-ins, empty trackers', async () => {
    const status = await callOk<{
      today: string;
      targets: unknown;
      water: { ml: number; goalMl: number };
      fast: { startedAtMs: number } | null;
      codes: Array<{ code: string; severity: string }>;
    }>(app, 'get_day_status', {});
    expect(status.today).toBe(TODAY);
    expect(status.targets).toBeNull();
    // P6: the day status speaks the trackers' honest zero state
    expect(status.water).toEqual({ ml: 0, goalMl: 2_500 });
    expect(status.fast).toBeNull();
    const codes = status.codes.map((c) => c.code);
    expect(codes).toContain('no_active_plan');
    expect(codes).toContain('stale_weight_log');
  });

  it('get_next_best_action starts with the baseline weight', async () => {
    const action = await callOk<{ nextAction: string; ready: boolean }>(
      app,
      'get_next_best_action',
      {},
    );
    expect(action.nextAction).toBe('log_baseline_weight');
    expect(action.ready).toBe(false);
  });

  it('search_foods local-only mode finds a cached custom food with zero network', async () => {
    const created = await createCustomFood(db, {
      name: 'Cottage cheese pure',
      brand: null,
      per100g: { kcal: 98, proteinG: 11, carbsG: 3.4, fatG: 4.3 },
      portions: [{ name: 'serving', grams: 125 }],
    });
    await setFavorite(db, created.id, true);

    const result = await callOk<{
      local: Array<{ id: number; name: string; per100g: { kcal: number | null } }>;
      live?: unknown;
      note?: string;
    }>(app, 'search_foods', { query: 'cottage', live: false });
    expect(result.local.length).toBeGreaterThanOrEqual(1);
    expect(result.local[0]?.name).toContain('Cottage cheese');
    expect(result.live).toBeUndefined(); // offline-safe: no live call attempted
  });

  it('get_food returns full detail with portions and micros', async () => {
    await createCustomFood(db, {
      name: 'Test yogurt',
      brand: null,
      per100g: { kcal: 59, proteinG: 10, carbsG: 3.6, fatG: 0.4 },
      portions: [{ name: 'cup', grams: 226 }],
    });
    const food = await callOk<{
      id: number;
      portions: Array<{ name: string; grams: number }>;
      per100g: { kcal: number | null };
    }>(app, 'get_food', { id: 1 });
    expect(food.portions).toEqual([{ name: 'cup', grams: 226 }]);
    expect(food.per100g.kcal).toBe(59);
  });

  it('create_custom_food stores the vector; get_food reads it back', async () => {
    const micros = {
      sodium: { name: 'Sodium, Na', unit: 'mg', value: 400 },
      potassium: { name: 'Potassium, K', unit: 'mg', value: 300 },
      cholesterol: { name: 'Cholesterol', unit: 'mg', value: 55 },
    };
    const created = await callOk<{
      id: number;
      nutrientCount: number;
      micros?: Record<string, { name: string; unit: string; value: number }>;
    }>(app, 'create_custom_food', {
      name: "Mo' Bettahs Pulehu Chicken, 4 oz",
      per100g: { kcal: 150, proteinG: 26, carbsG: 0, fatG: 6, fiberG: 0 },
      micros,
    });
    expect(created.nutrientCount).toBe(8);
    expect(created.micros).toEqual(micros);

    const detail = await callOk<{
      id: number;
      micros?: Record<string, { name: string; unit: string; value: number }>;
    }>(app, 'get_food', { id: created.id });
    expect(detail.micros).toEqual(micros);

    // no vector is still a valid label entry: the empty vector is stored
    const plain = await callOk<{ nutrientCount: number; micros?: unknown }>(
      app,
      'create_custom_food',
      { name: 'Plain toast', per100g: { kcal: 270, proteinG: 9, carbsG: 49, fatG: 3.2 } },
    );
    expect(plain.nutrientCount).toBe(4);
    expect(plain.micros).toEqual({});
  });

  it('log_food: cached food in grams, quick add, and the refusal errors', async () => {
    const created = await createCustomFood(db, {
      name: 'Chicken breast test',
      brand: null,
      per100g: { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 },
      portions: [],
    });

    const entry = await callOk<{ name: string; kcal: number; grams: number }>(app, 'log_food', {
      mealType: 'dinner',
      foodId: created.id,
      grams: 150,
    });
    // 165 kcal/100g × 150 g — hand-checked
    expect(entry.kcal).toBeCloseTo(247.5, 6);
    expect(entry.grams).toBe(150);

    const quick = await callOk<{ name: string; kcal: number }>(app, 'log_food', {
      mealType: 'snack',
      name: 'Restaurant ramen',
      kcal: 650,
      proteinG: 25,
    });
    expect(quick.kcal).toBe(650);

    // never guess a quantity
    const noQuantity = await callErr(app, 'log_food', {
      mealType: 'dinner',
      foodId: created.id,
    });
    expect(noQuantity).toContain('explicit quantity');

    // exactly one of the three modes
    const twoModes = await callErr(app, 'log_food', {
      mealType: 'dinner',
      foodId: created.id,
      kcal: 500,
      grams: 100,
    });
    expect(twoModes).toContain('exactly one');
  });

  it('log_food over MCP keys its row at write time, so the pull sees it', async () => {
    const created = await createCustomFood(db, {
      name: 'Chicken breast test',
      brand: null,
      per100g: { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 },
      portions: [],
    });
    const logged = await callOk<{ id: number }>(app, 'log_food', {
      date: TODAY,
      mealType: 'dinner',
      foodId: created.id,
      grams: 150,
    });
    const quick = await callOk<{ id: number }>(app, 'log_food', {
      date: TODAY,
      mealType: 'snack',
      name: 'Restaurant ramen',
      kcal: 650,
    });

    // Coach's tool reaches the same service the web does, so it inherits the
    // ref-at-write (tasks.md §1b) — the same string, from the row's own columns
    const stored = db.$client
      .prepare('SELECT id, created_at, client_ref FROM diary_entries ORDER BY id')
      .all() as Array<{ id: number; created_at: number; client_ref: string | null }>;
    expect(stored.map((row) => row.id)).toEqual([logged.id, quick.id]);
    for (const row of stored) expect(row.client_ref).toBe(`hf:${row.id}:${row.created_at}`);

    // …and the phone's read returns them with no special case for MCP
    const deviceApp = buildApp(db, { syncToken: null });
    const qs = `?input=${encodeURIComponent(JSON.stringify({ from: TODAY, to: TODAY }))}`;
    const res = await deviceApp.request(`/trpc/device.days${qs}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: { data: { days: Array<{ entries: Array<{ clientRef: string; name: string }> }> } };
    };
    const entries = body.result.data.days[0]?.entries ?? [];
    expect(entries.map((entry) => entry.clientRef).sort()).toEqual(
      stored.map((row) => row.client_ref).sort(),
    );
    expect(entries.map((entry) => entry.name).sort()).toEqual([
      'Chicken breast test',
      'Restaurant ramen',
    ]);
  });

  it('get_diary_day lists rows by id; delete_diary_entry needs confirm, guards the date, and leaves a tombstone', async () => {
    const food = await createCustomFood(db, {
      name: 'Duplicate proof oats',
      brand: null,
      per100g: { kcal: 389, proteinG: 16.9, carbsG: 66.3, fatG: 6.9 },
      portions: [],
    });
    const keep = await callOk<{ id: number }>(app, 'log_food', {
      date: TODAY,
      mealType: 'breakfast',
      foodId: food.id,
      grams: 100,
    });
    const dupe = await callOk<{ id: number }>(app, 'log_food', {
      date: TODAY,
      mealType: 'breakfast',
      foodId: food.id,
      grams: 100,
    });

    const day = await callOk<{
      entryCount: number;
      totals: { kcal: number };
      entries: Array<{ id: number; name: string; kcal: number; provenance: string }>;
    }>(app, 'get_diary_day', { date: TODAY });
    expect(day.entries.map((entry) => entry.id)).toEqual([keep.id, dupe.id]);
    expect(day.entryCount).toBe(2);
    expect(day.entries[0]?.name).toBe('Duplicate proof oats');
    expect(day.entries[0]?.kcal).toBeCloseTo(389, 1);

    // no confirm → refused, and nothing is deleted
    const refused = await callErr(app, 'delete_diary_entry', { date: TODAY, ids: [dupe.id] });
    expect(refused).toContain('confirm: true');
    expect(
      db.$client.prepare('SELECT COUNT(*) AS n FROM diary_entries').get() as { n: number },
    ).toMatchObject({ n: 2 });

    // an id that is not on that date → nothing deleted, not even the good ones
    const wrongDay = await callErr(app, 'delete_diary_entry', {
      date: addDays(TODAY, -1),
      ids: [dupe.id],
      confirm: true,
    });
    expect(wrongDay).toContain('nothing deleted');
    expect(
      db.$client.prepare('SELECT COUNT(*) AS n FROM diary_entries').get() as { n: number },
    ).toMatchObject({ n: 2 });

    const after = await callOk<{
      deleted: Array<{ id: number; name: string }>;
      deletedCount: number;
      day: { entryCount: number; totals: { kcal: number } };
    }>(app, 'delete_diary_entry', { date: TODAY, ids: [dupe.id], confirm: true });
    expect(after.deletedCount).toBe(1);
    expect(after.deleted.map((row) => row.id)).toEqual([dupe.id]);
    expect(after.day.entryCount).toBe(1);
    expect(after.day.totals.kcal).toBeCloseTo(389, 1);

    // the phone learns about it: the delete left a Lightfare tombstone
    const ref = db.$client.prepare('SELECT client_ref FROM device_deleted_refs').all() as Array<{
      client_ref: string;
    }>;
    expect(ref).toHaveLength(1);
    const deviceApp = buildApp(db, { syncToken: null });
    const qs = `?input=${encodeURIComponent(JSON.stringify({ from: TODAY, to: TODAY }))}`;
    const res = await deviceApp.request(`/trpc/device.days${qs}`);
    const body = (await res.json()) as {
      result: { data: { days: Array<{ deleted: string[] }> } };
    };
    expect(body.result.data.days[0]?.deleted).toContain(ref[0]?.client_ref);
  });

  it('log_water logs 500 ml; a repeat honestly double-logs; the day status carries the total', async () => {
    // AC1's chat half: log_water over MCP logs 500 ml
    const first = await callOk<{ id: number; ml: number; date: string }>(app, 'log_water', {
      ml: 500,
    });
    expect(first.ml).toBe(500);
    expect(first.date).toBe(TODAY);

    // NOT retry-safe, honestly: a repeated call adds another glass
    const second = await callOk<{ id: number; ml: number }>(app, 'log_water', { ml: 500 });
    expect(second.id).not.toBe(first.id);
    const rows = db.$client.prepare('SELECT COUNT(*) AS c FROM water_entries').get() as {
      c: number;
    };
    expect(rows.c).toBe(2);

    // the day status carries today's total against the settings goal
    const status = await callOk<{ water: { ml: number; goalMl: number } }>(
      app,
      'get_day_status',
      {},
    );
    expect(status.water.ml).toBe(1_000);
    expect(status.water.goalMl).toBe(2_500); // the code default
  });

  it('log_fast round-trips: idempotent start, open fast in day status, end → history with duration', async () => {
    // AC2's chat half: start with a named protocol
    const started = await callOk<{
      fast: { id: number; protocol: string; endedAtMs: number | null };
      alreadyOpen: boolean;
      note: string;
    }>(app, 'log_fast', { action: 'start', protocol: '16-8' });
    expect(started.fast.protocol).toBe('16-8');
    expect(started.fast.endedAtMs).toBeNull();
    expect(started.alreadyOpen).toBe(false);

    // idempotent per open fast: a repeat (even with another protocol)
    // returns the SAME running fast, unchanged
    const repeat = await callOk<{
      fast: { id: number; protocol: string };
      alreadyOpen: boolean;
    }>(app, 'log_fast', { action: 'start', protocol: '36h' });
    expect(repeat.fast.id).toBe(started.fast.id);
    expect(repeat.fast.protocol).toBe('16-8'); // unchanged, not overwritten
    expect(repeat.alreadyOpen).toBe(true);
    const fastRows = db.$client.prepare('SELECT COUNT(*) AS c FROM fasts').get() as { c: number };
    expect(fastRows.c).toBe(1);

    // the open fast is visible in get_day_status (AC2)
    const mid = await callOk<{
      fast: { protocol: string; elapsedMin: number } | null;
    }>(app, 'get_day_status', {});
    expect(mid.fast).not.toBeNull();
    expect(mid.fast?.protocol).toBe('16-8');
    expect(mid.fast?.elapsedMin).toBeGreaterThanOrEqual(0);

    // end → a history entry with a duration
    const ended = await callOk<{
      id: number;
      endedAtMs: number;
      durationMin: number | null;
    }>(app, 'log_fast', { action: 'end' });
    expect(ended.endedAtMs).toBeGreaterThan(0);
    expect(ended.durationMin).toBeGreaterThanOrEqual(0);

    // no open fast remains; a double-end is an honest error, never an invention
    const after = await callOk<{ fast: null }>(app, 'get_day_status', {});
    expect(after.fast).toBeNull();
    const doubleEnd = await callErr(app, 'log_fast', { action: 'end' });
    expect(doubleEnd).toContain('no open fast');
  });

  it('the Sunday loop: seeded week → hand-checked summary → push → one active enforced', async () => {
    await seedSyntheticWeek(db);

    // --- before any plan: adherence shows actuals only, suggestion defaults
    // to maintenance around the flat-trend expenditure (2,500 exactly) ---
    const before = await callOk<{
      adherence: Array<{ planned: unknown; actual: { kcal: number } }>;
      expenditure: { kcalPerDay: number | null; completeness: number };
      suggested: { reason: string; rawKcal: number | null; targets: { kcal: number } | null };
      flags: Array<{ code: string }>;
    }>(app, 'get_weekly_summary', {});
    expect(before.adherence).toHaveLength(7);
    expect(before.adherence.every((r) => r.planned === null)).toBe(true);
    expect(before.expenditure.kcalPerDay).toBe(2_500);
    expect(before.expenditure.completeness).toBe(1);
    expect(before.suggested.reason).toBe('ok');
    // no plan → rateGoal 0 → raw == expenditure; protein 1.6 g/kg × 80 kg
    expect(before.suggested.rawKcal).toBeCloseTo(2_500, 6);
    expect(before.suggested.targets?.kcal).toBeCloseTo(2_500, 6);
    expect(before.flags.map((f) => f.code)).toContain('no_active_plan');

    // --- push the plan the user confirmed in chat (two-step rule) ---
    const pushed = await callOk<{
      plan: { id: number; status: string; name: string };
      archivedPlanId: number | null;
    }>(app, 'push_nutrition_plan', {
      name: 'Cut week 1',
      weekStart: WIN_START,
      targets: { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 },
      rationale: ' Moderate deficit from the flat-trend expenditure estimate.',
      rateGoalKgPerWeek: -0.5,
    });
    expect(pushed.plan.status).toBe('active');
    expect(pushed.archivedPlanId).toBeNull();

    // --- exactly one active, and it answers with its own week's adherence ---
    const active = await callOk<{
      plan: { id: number; name: string; targets: { kcal: number } };
      adherence: Array<{ planned: { kcal: number } | null }>;
    }>(app, 'get_active_nutrition_plan', {});
    expect(active.plan.id).toBe(pushed.plan.id);
    expect(active.plan.targets.kcal).toBe(2_400);
    expect(active.adherence.length).toBe(7);
    // the plan week starts WIN_START, so every adherence day is planned
    expect(active.adherence.every((r) => r.planned !== null)).toBe(true);

    // --- the hand-checked weekly summary against the synthetic week ---
    //
    // flat 80 kg trend (Δtrend 0) → expenditure = mean intake = 2,500 exactly.
    // suggestion at rateGoal −0.5 kg/wk, bw 80: goal density = 80,000/13
    // kcal/kg → raw = 2500 − 0.5×(80000/13)/7 = 2060.4396; the ±300 cap from
    // the active 2400 clamps it to 2100; protein held 150; remaining
    // 2100−600 = 1500 split by the plan's 800:630 carb:fat energy ratio →
    // carbs 209.79, fat 73.43.
    const summary = await callOk<{
      window: { start: string; end: string; days: number };
      adherence: Array<{
        planned: { kcal: number } | null;
        actual: { kcal: number } | null;
        kcalDelta: number | null;
      }>;
      weight: { trendKg: number | null; rateKgPerWeek: number | null };
      expenditure: {
        kcalPerDay: number | null;
        meanDailyIntakeKcal: number | null;
        completeness: number;
        bodyweightKg: number | null;
      };
      suggested: {
        reason: string;
        rawKcal: number | null;
        targets: { kcal: number; proteinG: number; carbsG: number; fatG: number } | null;
      };
      flags: Array<{ code: string; detail: string }>;
      rateGoalKgPerWeek: number;
      timeOffExcluded: Array<{ date: string }>;
    }>(app, 'get_weekly_summary', {});

    expect(summary.window.start).toBe(WIN_START);
    expect(summary.adherence).toHaveLength(7);
    for (const row of summary.adherence) {
      expect(row.planned?.kcal).toBe(2_400);
      expect(row.actual?.kcal).toBe(2_500);
      expect(row.kcalDelta).toBe(100);
    }
    expect(summary.weight.trendKg).toBe(80);
    expect(summary.weight.rateKgPerWeek).toBe(0);
    expect(summary.expenditure.kcalPerDay).toBe(2_500);
    expect(summary.expenditure.meanDailyIntakeKcal).toBe(2_500);
    expect(summary.expenditure.bodyweightKg).toBe(80);
    expect(summary.suggested.reason).toBe('ok');
    expect(summary.suggested.rawKcal).toBeCloseTo(2_060.4396, 3);
    expect(summary.suggested.targets?.kcal).toBe(2_100);
    expect(summary.suggested.targets?.proteinG).toBe(150);
    expect(summary.suggested.targets?.carbsG).toBeCloseTo(((800 / 1_430) * 1_500) / 4, 3);
    expect(summary.suggested.targets?.fatG).toBeCloseTo(((630 / 1_430) * 1_500) / 9, 3);
    expect(summary.rateGoalKgPerWeek).toBe(-0.5);
    const codes = summary.flags.map((f) => f.code);
    expect(codes).toContain('adjustment_cap_applied');
    expect(codes).not.toContain('insufficient_data');
    expect(summary.timeOffExcluded).toEqual([]);

    // --- the second push archives the first: one active, history preserved ---
    const second = await callOk<{
      plan: { id: number; status: string };
      archivedPlanId: number | null;
    }>(app, 'push_nutrition_plan', {
      name: 'Cut week 2',
      weekStart: addDays(TODAY, 1),
      targets: { kcal: 2_500, proteinG: 160, carbsG: 210, fatG: 75 },
      rationale: 'Slightly higher after the estimate moved.',
      rateGoalKgPerWeek: -0.25,
    });
    expect(second.archivedPlanId).toBe(pushed.plan.id);

    const activeRows = db.$client
      .prepare("SELECT COUNT(*) AS c FROM nutrition_plans WHERE status = 'active'")
      .get() as { c: number };
    expect(activeRows.c).toBe(1);

    const history = await callOk<{
      plans: Array<{ id: number; status: string; rationale: string }>;
    }>(app, 'get_nutrition_plans', {});
    expect(history.plans).toHaveLength(2);
    expect(history.plans[0]?.status).toBe('active');
    expect(history.plans[1]?.status).toBe('completed');
    expect(history.plans[1]?.rationale).toContain('flat-trend expenditure');

    // --- validation refuses a per-day override outside the plan week ---
    const badPerDay = await callErr(app, 'push_nutrition_plan', {
      weekStart: WIN_START,
      targets: { kcal: 2_400, proteinG: 150, carbsG: 200, fatG: 70 },
      rationale: 'per-day override lands outside the week',
      perDay: { [addDays(WIN_START, 7)]: { kcal: 1_800 } },
    });
    expect(badPerDay).toContain('outside the plan week');

    const completed = await callOk<{ id: number; status: string }>(app, 'complete_nutrition_plan', {
      confirm: true,
    });
    expect(completed.status).toBe('completed');
    expect(completed.id).toBe(second.plan.id);

    const afterComplete = await callOk<{ plan: unknown }>(app, 'get_active_nutrition_plan', {});
    expect(afterComplete.plan).toBeNull();

    const repeat = await callErr(app, 'complete_nutrition_plan', { confirm: true });
    expect(repeat).toContain('no active plan');
  });

  it('list_exercises exposes the seeded library with per-movement setup and filters', async () => {
    const all = await callOk<{
      count: number;
      exercises: Array<{
        name: string;
        setup: string | null;
        muscleGroups: string[];
        families: string[];
        equipment: string[];
      }>;
    }>(app, 'list_exercises', {});
    expect(all.count).toBe(65); // 14 starter rows + the 51 Harambe movements

    const bench = all.exercises.find((exercise) => exercise.name === 'Bench Press');
    expect(bench).toMatchObject({
      setup: 'doubled',
      muscleGroups: ['chest', 'front-delts', 'triceps'],
      families: ['chest', 'shoulders', 'arms'],
      equipment: ['bar', 'platform'],
    });
    // the two no-setup cards stay null — never derived
    expect(all.exercises.find((exercise) => exercise.name === 'Push-ups')?.setup).toBeNull();

    const legsSingled = await callOk<{
      count: number;
      exercises: Array<{ name: string; setup: string | null; families: string[] }>;
    }>(app, 'list_exercises', { muscleGroup: 'legs', setup: 'singled' });
    expect(legsSingled.count).toBeGreaterThan(0);
    expect(legsSingled.exercises.every((e) => e.families.includes('legs'))).toBe(true);
    expect(legsSingled.exercises.every((e) => e.setup === 'singled')).toBe(true);
    expect(legsSingled.exercises.some((e) => e.name === 'Front Squat')).toBe(true);
  });

  it('get_exercise answers how-to, demo link and last performance for one movement', async () => {
    // the boot path fills the authored guides; a bare migrated database has none
    applyExerciseGuides(db);

    const zpress = await callOk<{
      id: number;
      name: string;
      setup: string | null;
      families: string[];
      guide: {
        instructionsMd: string | null;
        cuesMd: string | null;
        demoUrl: string | null;
        demoSource: string | null;
        demoMedia: string | null;
        gaps: string[];
      };
      lastPerformance: unknown;
    }>(app, 'get_exercise', { name: 'z press' });
    expect(zpress.name).toBe('Z Press');
    expect(zpress.setup).toBe('singled');
    expect(zpress.families).toContain('shoulders');
    expect(zpress.guide.gaps).toEqual([]);
    expect(zpress.guide.instructionsMd).toMatch(/^1\. Sit on the floor/);
    expect(zpress.guide.cuesMd).toContain('- Bar finishes over the ears');
    expect(zpress.guide.demoUrl).toMatch(/^https:\/\/cdn\.shopify\.com\//);
    expect(zpress.guide.demoSource).toBe('harambe_site');
    // never logged → null, never an invented performance
    expect(zpress.lastPerformance).toBeNull();

    // one logged session is enough for the last performance to resolve — and it
    // goes in through the session write path, with no archive row (W10 follow-up)
    const { openSession, upsertSet, closeSession } = await import('../features/workouts/sessions');
    const opened = openSession(db, {
      ref: 'mcp:test:zpress',
      date: '2026-12-08',
      title: 'Push A',
      exercises: [{ position: 0, name: 'Z Press', exerciseId: zpress.id, targetSets: 1 }],
    });
    const written = upsertSet(db, {
      ref: opened.ref,
      exercise: { position: 0, name: 'Z Press', exerciseId: zpress.id },
      position: 0,
      state: 'logged',
      reps: 6,
      kg: 20,
    });
    closeSession(db, { ref: opened.ref, version: written.version, durationMin: 30 });
    const logged = await callOk<{
      lastPerformance: {
        logId: number | null;
        sessionRef: string | null;
        date: string;
        sets: Array<{ reps: number; kg: number }>;
      };
    }>(app, 'get_exercise', { exerciseId: zpress.id });
    // a live session has no workout_logs row to point at — the ref is the address
    expect(logged.lastPerformance.logId).toBeNull();
    expect(logged.lastPerformance.sessionRef).toBe('mcp:test:zpress');
    expect(logged.lastPerformance.date).toBe('2026-12-08');
    expect(logged.lastPerformance.sets).toEqual([
      { setIndex: 0, reps: 6, kg: 20, rpe: null, banded: false },
    ]);

    // a row without an authored guide names the gap instead of inventing text
    const unguided = await callOk<{ guide: { gaps: string[]; instructionsMd: string | null } }>(
      app,
      'get_exercise',
      { name: 'Barbell Bench Press' },
    );
    expect(unguided.guide.instructionsMd).toBeNull();
    expect(unguided.guide.gaps).toEqual(['instructions', 'cues', 'demo']);

    // exactly one identity, and an unknown movement is an honest refusal
    expect(await callErr(app, 'get_exercise', { name: 'Z Press', exerciseId: zpress.id })).toMatch(
      /exactly one of exerciseId or name/,
    );
    expect(await callErr(app, 'get_exercise', { name: 'Snatch Grip Miracle' })).toMatch(
      /no exercise named "Snatch Grip Miracle"/,
    );
  });

  it('set_if_then_plan refuses without confirm and upserts one row per training day', async () => {
    const refusal = await callErr(app, 'set_if_then_plan', {
      days: [{ day: 'tuesday', cue: 'after work', action: 'Push session' }],
    });
    expect(refusal).toContain('set_if_then_plan requires confirm: true');
    expect(db.$client.prepare('SELECT COUNT(*) AS c FROM if_then_plans').get()).toEqual({ c: 0 });

    const written = await callOk<{
      plan: { days: Array<{ day: string; cue: string; action: string }> };
      replaced: unknown[];
      cleared: unknown[];
    }>(app, 'set_if_then_plan', {
      days: [
        { day: 'thursday', cue: 'after work', action: 'Pull session' },
        { day: 'tuesday', cue: 'after work', action: 'Push session' },
      ],
      confirm: true,
    });
    expect(written.plan.days).toEqual([
      { day: 'tuesday', cue: 'after work', action: 'Push session' },
      { day: 'thursday', cue: 'after work', action: 'Pull session' },
    ]);
    expect(written.replaced).toEqual([]);

    // a re-set replaces the day: one row per training day, and the prior row comes back
    const replaced = await callOk<{
      plan: { days: Array<{ day: string; cue: string; action: string }> };
      replaced: Array<{ day: string; cue: string }>;
    }>(app, 'set_if_then_plan', {
      days: [{ day: 'tuesday', cue: 'lunch break', action: 'Push session' }],
      confirm: true,
    });
    expect(replaced.replaced).toEqual([
      { day: 'tuesday', cue: 'after work', action: 'Push session' },
    ]);
    expect(replaced.plan.days.map((day) => day.day)).toEqual(['tuesday', 'thursday']);

    // reversible: clear removes the day and reports what it removed
    const cleared = await callOk<{
      plan: { days: Array<{ day: string }> };
      cleared: Array<{ day: string }>;
    }>(app, 'set_if_then_plan', { clear: ['thursday'], confirm: true });
    expect(cleared.cleared).toEqual([
      { day: 'thursday', cue: 'after work', action: 'Pull session' },
    ]);
    expect(cleared.plan.days.map((day) => day.day)).toEqual(['tuesday']);

    // a call with neither half is a refusal, not a silent no-op
    expect(await callErr(app, 'set_if_then_plan', { confirm: true })).toMatch(
      /needs days to write, clear to remove, or both/,
    );
  });

  it('coach_note is append-only: confirm required, sets untouched, repeat appends', async () => {
    const log = db
      .insert(workoutLogs)
      .values({
        date: '2026-12-08',
        sessionTitle: 'Push A',
        exercises: [
          { exerciseIndex: 0, name: 'Z Press', sets: [{ setIndex: 0, reps: 6, kg: 20 }] },
        ],
      })
      .returning({ id: workoutLogs.id })
      .get();
    const before = db.$client.prepare('SELECT * FROM workout_logs WHERE id = ?').get(log.id);

    const refusal = await callErr(app, 'coach_note', {
      workoutLogId: log.id,
      note: 'keep the same band next week',
    });
    expect(refusal).toContain('coach_note requires confirm: true');
    expect(db.$client.prepare('SELECT COUNT(*) AS c FROM coach_notes').get()).toEqual({ c: 0 });

    const note = await callOk<{
      id: number;
      date: string;
      sessionTitle: string | null;
      workoutLogId: number | null;
      author: string;
    }>(app, 'coach_note', {
      workoutLogId: log.id,
      exerciseName: 'Z Press',
      note: 'keep the same band next week',
      confirm: true,
    });
    expect(note).toMatchObject({
      date: '2026-12-08',
      sessionTitle: 'Push A',
      workoutLogId: log.id,
      author: 'coach',
    });
    // the logged session is byte-identical afterwards
    expect(db.$client.prepare('SELECT * FROM workout_logs WHERE id = ?').get(log.id)).toEqual(
      before,
    );

    await callOk(app, 'coach_note', {
      workoutLogId: log.id,
      note: 'add a rep on set one',
      confirm: true,
    });
    const rows = db.$client.prepare('SELECT COUNT(*) AS c FROM coach_notes').get() as { c: number };
    expect(rows.c).toBe(2);

    expect(
      await callErr(app, 'coach_note', { workoutLogId: 999, note: 'x', confirm: true }),
    ).toMatch(/no workout log 999/);
  });

  it('the workout block rides the same rails: push → one active → dated sessions → complete', async () => {
    // a two-week block starting today — the shape scripts/mcp-push-workout-plan.ts drives
    const twoWeeks = {
      name: 'MCP verify block A',
      startDate: TODAY,
      weeks: [
        {
          label: 'Week 1 — find the loads',
          sessions: [
            {
              title: 'Push day',
              dayOffset: 0,
              exercises: [
                // exerciseId 1 is the seeded Barbell Bench Press
                {
                  name: 'Barbell Bench Press',
                  exerciseId: 1,
                  sets: 4,
                  repTarget: '8-10',
                  rpeTarget: 8,
                  notes: 'add 2.5 kg when all sets hit 10',
                },
                { name: 'Overhead Press', sets: 3, repTarget: '8-10', loadScheme: 'RIR 2' },
              ],
            },
            {
              title: 'Leg day',
              dayOffset: 4,
              exercises: [{ name: 'Barbell Back Squat', sets: 4, repTarget: '8-10', rpeTarget: 8 }],
            },
          ],
        },
        {
          sessions: [
            {
              title: 'Pull day',
              dayOffset: 2,
              exercises: [{ name: 'Conventional Deadlift', sets: 3, repTarget: '5', rpeTarget: 7 }],
            },
          ],
        },
      ],
      rationale: 'MCP verify block — accumulation at fixed loads.',
    };

    const pushA = await callOk<{
      plan: { id: number; status: string; startDate: string };
      archivedPlanId: number | null;
    }>(app, 'push_workout_plan', twoWeeks);
    expect(pushA.plan.status).toBe('active');
    expect(pushA.plan.startDate).toBe(TODAY);
    expect(pushA.archivedPlanId).toBeNull();

    // the active read: every session dated from the grid, today's flagged
    const activeA = await callOk<{
      plan: { id: number };
      today: string;
      weekIndex: number;
      sessions: Array<{
        date: string;
        title: string;
        isToday: boolean;
        due: boolean;
        done: boolean;
      }>;
      completion: { planned: number; done: number; pct: number | null };
    }>(app, 'get_active_workout_plan', {});
    expect(activeA.plan.id).toBe(pushA.plan.id);
    expect(activeA.today).toBe(TODAY);
    expect(activeA.weekIndex).toBe(0);
    expect(activeA.sessions).toHaveLength(2);
    expect(activeA.sessions[0]).toMatchObject({
      date: TODAY,
      title: 'Push day',
      isToday: true,
      due: true,
      done: false,
    });
    expect(activeA.sessions[1]).toMatchObject({
      date: addDays(TODAY, 4),
      isToday: false,
      due: false,
    });
    // today's session is due and unlogged → 0%
    expect(activeA.completion).toEqual({ weekIndex: 0, planned: 1, done: 0, pct: 0 });

    // the second push archives the first — one active, history preserved
    const pushB = await callOk<{
      plan: { id: number; status: string };
      archivedPlanId: number | null;
    }>(app, 'push_workout_plan', {
      ...twoWeeks,
      name: 'MCP verify block B',
      rationale: 'Second push — should archive A.',
    });
    expect(pushB.plan.status).toBe('active');
    expect(pushB.archivedPlanId).toBe(pushA.plan.id);
    const activeCount = db.$client
      .prepare("SELECT COUNT(*) AS c FROM workout_plans WHERE status = 'active'")
      .get() as { c: number };
    expect(activeCount.c).toBe(1);
    const historyCount = db.$client.prepare('SELECT COUNT(*) AS c FROM workout_plans').get() as {
      c: number;
    };
    expect(historyCount.c).toBe(2);

    // refusal: an unknown exerciseId is rejected, not silently dropped
    const badId = await callErr(app, 'push_workout_plan', {
      startDate: TODAY,
      weeks: [
        {
          sessions: [
            {
              title: 'X',
              dayOffset: 0,
              exercises: [{ name: 'Ghost', exerciseId: 999, sets: 1, repTarget: '5' }],
            },
          ],
        },
      ],
      rationale: 'unknown exercise',
    });
    expect(badId).toContain('unknown exerciseId');

    // refusal: a dayOffset outside the week never lands
    const badOffset = await callErr(app, 'push_workout_plan', {
      startDate: TODAY,
      weeks: [
        {
          sessions: [
            { title: 'X', dayOffset: 7, exercises: [{ name: 'Y', sets: 1, repTarget: '5' }] },
          ],
        },
      ],
      rationale: 'bad offset',
    });
    expect(badOffset).toContain('dayOffset');

    const completed = await callOk<{ id: number; status: string }>(app, 'complete_workout_plan', {
      confirm: true,
    });
    expect(completed.status).toBe('completed');
    expect(completed.id).toBe(pushB.plan.id);
    const after = await callOk<{ plan: unknown }>(app, 'get_active_workout_plan', {});
    expect(after.plan).toBeNull();
    const repeat = await callErr(app, 'complete_workout_plan', { confirm: true });
    expect(repeat).toContain('no active workout plan');
  });

  it('get_weekly_summary carries the workouts block against seeded logs', async () => {
    // a plan whose current week has 4 sessions at-or-before today, 2 logged
    // → 50% — the AC4 hand-check shape (scripts/seed-synthetic-workouts.ts)
    const monday = addDays(TODAY, -6); // a week window guaranteed inside the plan
    const plan = {
      name: 'Summary verify block',
      startDate: monday,
      weeks: [
        {
          sessions: [
            {
              title: 'Push day',
              dayOffset: 0,
              exercises: [
                { name: 'Barbell Bench Press', sets: 4, repTarget: '8-10', rpeTarget: 8 },
              ],
            },
            {
              title: 'Pull day',
              dayOffset: 2,
              exercises: [{ name: 'Conventional Deadlift', sets: 3, repTarget: '5', rpeTarget: 7 }],
            },
            {
              title: 'Leg day',
              dayOffset: 4,
              exercises: [{ name: 'Barbell Back Squat', sets: 4, repTarget: '8-10', rpeTarget: 8 }],
            },
            {
              title: 'Arms + core day',
              dayOffset: 5,
              exercises: [{ name: 'Barbell Curl', sets: 3, repTarget: '10-12' }],
            },
          ],
        },
      ],
      rationale: 'Summary completion fixture.',
    };
    const pushed = await callOk<{ plan: { id: number } }>(app, 'push_workout_plan', plan);
    const planId = pushed.plan.id;

    // finish two of the four planned sessions through the same write path the
    // surfaces use — completion is a plan fact on the session tree (W12 retired
    // the archive's own logging path, and the archive no longer counts)
    const { openSession, closeSession } = await import('../features/workouts/sessions');
    for (const [weekIndex, sessionIndex] of [
      [0, 0],
      [0, 1],
    ] as const) {
      const opened = openSession(db, {
        ref: `mcp-summary-${weekIndex}${sessionIndex}`.padEnd(32, 'b'),
        date: addDays(monday, weekIndex * 7 + [0, 2, 4, 5][sessionIndex]!),
        title: plan.weeks[0]!.sessions[sessionIndex]!.title,
        plan: { planId, weekIndex, sessionIndex },
      });
      closeSession(db, { ref: opened.ref, version: opened.version, feltRpe: 7 });
    }

    const summary = await callOk<{
      workouts: {
        planName: string | null;
        weekIndex: number | null;
        sessionsPlanned: number;
        sessionsDone: number;
        completionPct: number | null;
        setsDone: number;
        tonnageKg: number | null;
        bandWorkJ: number | null;
        note: string;
      };
    }>(app, 'get_weekly_summary', {});
    expect(summary.workouts.planName).toBe('Summary verify block');
    expect(summary.workouts.weekIndex).toBe(0);
    // all four sessions sit at-or-before today (monday+5 <= today), two logged
    expect(summary.workouts.sessionsPlanned).toBe(4);
    expect(summary.workouts.sessionsDone).toBe(2);
    expect(summary.workouts.completionPct).toBe(50);
    expect(summary.workouts.note).toContain('2 of 4');
    // the two finished sessions recorded no sets this block can total, so no work
    // is invented for them — null, never 0 (card t_3b88d2d8)
    expect(summary.workouts.setsDone).toBe(0);
    expect(summary.workouts.tonnageKg).toBeNull();
    expect(summary.workouts.bandWorkJ).toBeNull();
    expect(summary.workouts.note).toContain('no sets logged');

    // the third session goes in through the Coach's own write path — the session
    // tree, with no archive row — and must show up as done with its work
    await callOk(app, 'log_workout', {
      date: addDays(monday, 4),
      planId,
      weekIndex: 0,
      sessionIndex: 2,
      sessionTitle: 'Leg day',
      exercises: [
        {
          name: 'Barbell Back Squat',
          exerciseId: 2,
          sets: [
            { setIndex: 0, reps: 5, kg: 100 },
            { setIndex: 1, reps: 5, kg: 100 },
            { setIndex: 2, reps: 4, kg: 100 },
          ],
        },
      ],
    });
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS n FROM workout_logs').get() as { n: number }).n,
    ).toBe(0); // nothing writes the archive any more — all three sessions are tree rows

    const after = await callOk<typeof summary>(app, 'get_weekly_summary', {});
    expect(after.workouts.sessionsDone).toBe(3);
    expect(after.workouts.completionPct).toBe(75);
    expect(after.workouts.note).toContain('3 of 4');
    expect(after.workouts.setsDone).toBe(3);
    expect(after.workouts.tonnageKg).toBe(1_400);
    expect(after.workouts.bandWorkJ).toBeNull();
  });

  it('get_last_exercise reads the newest performance and answers null when there is none', async () => {
    // two performances of the same movement, on the session tables get_last_exercise
    // now reads: the older one must not win
    const seed = (
      ref: string,
      date: string,
      title: string,
      sets: Array<{ reps: number; kg: number; rpe?: number }>,
    ) => {
      openSession(db, {
        ref,
        date,
        title,
        exercises: [
          { position: 0, name: 'Barbell Bench Press', exerciseId: 1, targetSets: sets.length },
        ],
      });
      for (const [position, set] of sets.entries()) {
        upsertSet(db, {
          ref,
          exercise: {
            position: 0,
            name: 'Barbell Bench Press',
            exerciseId: 1,
            targetSets: sets.length,
          },
          position,
          state: 'logged',
          reps: set.reps,
          kg: set.kg,
          ...(set.rpe === undefined ? {} : { rpe: set.rpe }),
        });
      }
      closeSession(db, { ref, version: 0 });
      return ref;
    };
    seed('mcp:bench-a', addDays(TODAY, -6), 'Bench day A', [
      { reps: 8, kg: 70 },
      { reps: 8, kg: 72.5 },
    ]);
    const newest = seed('mcp:bench-b', addDays(TODAY, -1), 'Bench day B', [
      { reps: 10, kg: 70 },
      { reps: 6, kg: 75, rpe: 9 },
    ]);

    const last = await callOk<{
      date: string;
      sessionRef: string;
      title: string;
      setPosition: number;
      reps: number;
      rpe: number | null;
      bandSummary: string | null;
      kg: number | null;
      forceBasis: string | null;
    }>(app, 'get_last_exercise', { exerciseId: 1 });
    expect(last).toMatchObject({
      date: addDays(TODAY, -1),
      sessionRef: newest,
      title: 'Bench day B',
      setPosition: 1,
      reps: 6,
      kg: 75,
      rpe: 9,
      bandSummary: null,
    });
    // a mass set has no band basis to explain — nothing invented either way
    expect(last.forceBasis).toBeNull();

    // a seeded library exercise nobody has performed: null, never a zero
    expect(await callOk(app, 'get_last_exercise', { exerciseId: 3 })).toBeNull();
    // a name that matches no library row and no log is equally null
    expect(await callOk(app, 'get_last_exercise', { name: 'Sled Drag' })).toBeNull();
  });
});

describe('MCP plan approval', () => {
  let db: Db;
  let app: Hono;
  const nutrition = {
    weekStart: '2026-12-29',
    targets: { kcal: 2400, proteinG: 150, carbsG: 200, fatG: 70 },
    perDay: { '2027-01-01': { kcal: 2100, carbsG: 170 } },
    rationale: 'Synthetic nutrition plan',
  };
  const exercise = { name: 'Bench press', exerciseId: 1, sets: 4, repTarget: '8-10' };
  const workout = {
    startDate: '2026-12-29',
    weeks: [
      { sessions: [{ title: 'Push', dayOffset: 1, exercises: [exercise] }] },
      { sessions: [{ title: 'Repeat', dayOffset: 2, exercises: [exercise] }] },
    ],
    rationale: 'Synthetic workout block',
  };

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db, { mealforge: null });
  });

  function planState() {
    const sqlite = db.$client;
    return JSON.stringify([
      sqlite.prepare('SELECT * FROM nutrition_plans ORDER BY id').all(),
      sqlite.prepare('SELECT * FROM workout_plans ORDER BY id').all(),
      sqlite.prepare('SELECT * FROM sqlite_sequence ORDER BY name').all(),
      sqlite.prepare('SELECT total_changes()').pluck().get(),
    ]);
  }

  const plans = [
    { kind: 'nutrition', input: nutrition, dateKey: 'weekStart', date: nutrition.weekStart },
    { kind: 'workout', input: workout, dateKey: 'startDate', date: workout.startDate },
  ] as const;

  it.each(plans)(
    'refuses omitted and false confirmation for $kind without a write',
    async ({ kind, input }) => {
      const { plan } = await callOk<{ plan: { id: number } }>(app, `push_${kind}_plan`, input);
      const tool = `complete_${kind}_plan`;
      const before = planState();
      for (const args of [{}, { confirm: false, id: plan.id }]) {
        const error = await callErr(app, tool, args);
        expect(error).toContain(`${tool} requires confirm: true`);
        expect(error).toContain('archives the active plan (history preserved)');
        expect(planState()).toBe(before);
      }
      expect(await callOk(app, tool, { confirm: true, id: plan.id })).toMatchObject({
        id: plan.id,
        status: 'completed',
      });
      await expect(callErr(app, tool, { confirm: true, id: plan.id })).resolves.toContain(
        'already completed',
      );
    },
  );

  it.each(plans)(
    'previews $kind without writes, then predicts the real push',
    async ({ kind, input, dateKey, date }) => {
      const tool = `push_${kind}_plan`;
      const table = `${kind}_plans`;
      const cold = planState();
      const preview = () =>
        callOk<{
          dryRun: true;
          wouldArchive: { planId: number } | null;
          incomingSummary: unknown;
          nextSequence: number;
        }>(app, tool, { ...input, dry_run: true });
      const firstPreview = await preview();
      expect(firstPreview).toMatchObject({ dryRun: true, wouldArchive: null, nextSequence: 1 });
      expect(planState()).toBe(cold);

      type PushResult = { plan: { id: number; status: string }; archivedPlanId: number | null };
      const first = await callOk<PushResult>(app, tool, { ...input, name: 'Existing' });
      expect(first).toMatchObject({
        plan: { id: firstPreview.nextSequence, status: 'active' },
        archivedPlanId: null,
      });
      // Simulate a removed highest id: MAX(id)+1 would predict the wrong row.
      const discarded = await callOk<PushResult>(app, tool, input);
      db.$client.prepare(`DELETE FROM ${table} WHERE id = ?`).run(discarded.plan.id);
      db.$client
        .prepare(`UPDATE ${table} SET status = 'active', completed_at = NULL WHERE id = ?`)
        .run(first.plan.id);

      const before = planState();
      const dry = await preview();
      expect(planState()).toBe(before);
      expect(dry.wouldArchive).toEqual({
        planId: first.plan.id,
        name: 'Existing',
        [dateKey]: date,
      });
      expect(dry.nextSequence).toBe(discarded.plan.id + 1);
      if (kind === 'nutrition') {
        expect(dry.incomingSummary).toMatchObject({
          rationale: nutrition.rationale,
          weekDates: [
            '2026-12-29',
            '2026-12-30',
            '2026-12-31',
            '2027-01-01',
            '2027-01-02',
            '2027-01-03',
            '2027-01-04',
          ],
          days: [
            { date: '2026-12-29', targets: nutrition.targets },
            { date: '2026-12-30', targets: nutrition.targets },
            { date: '2026-12-31', targets: nutrition.targets },
            { date: '2027-01-01', targets: { ...nutrition.targets, kcal: 2100, carbsG: 170 } },
            { date: '2027-01-02', targets: nutrition.targets },
            { date: '2027-01-03', targets: nutrition.targets },
            { date: '2027-01-04', targets: nutrition.targets },
          ],
        });
      } else {
        expect(dry.incomingSummary).toMatchObject({
          rationale: workout.rationale,
          weekDates: ['2026-12-29', '2027-01-05'],
          sessions: [
            {
              weekIndex: 0,
              sessionIndex: 0,
              title: 'Push',
              date: '2026-12-30',
              exercises: [exercise],
            },
            {
              weekIndex: 1,
              sessionIndex: 0,
              title: 'Repeat',
              date: '2027-01-07',
              exercises: [exercise],
            },
          ],
        });
      }

      const real = await callOk<PushResult>(app, tool, { ...input, dry_run: false });
      expect(real).toMatchObject({
        plan: { id: dry.nextSequence, status: 'active', rationale: input.rationale },
        archivedPlanId: first.plan.id,
      });
      expect(db.$client.prepare(`SELECT status FROM ${table} ORDER BY id`).pluck().all()).toEqual([
        'completed',
        'active',
      ]);
    },
  );

  it('keeps an authored finisher role through dry_run and the real push', async () => {
    const withRole = {
      startDate: TODAY,
      weeks: [
        {
          sessions: [
            {
              title: 'Upper A',
              dayOffset: 0,
              exercises: [{ name: 'Face Pull', sets: 2, repTarget: '20', role: 'finisher' }],
            },
          ],
        },
      ],
      rationale: 'the plan names its own finisher',
    };
    const preview = await callOk<{
      incomingSummary: { sessions: Array<{ exercises: unknown[] }> };
    }>(app, 'push_workout_plan', { ...withRole, dry_run: true });
    expect(preview.incomingSummary.sessions[0]?.exercises[0]).toMatchObject({
      role: 'finisher',
    });

    const pushed = await callOk<{
      plan: { weeks: Array<{ sessions: Array<{ exercises: Array<{ role?: string }> }> }> };
    }>(app, 'push_workout_plan', withRole);
    expect(pushed.plan.weeks[0]?.sessions[0]?.exercises[0]?.role).toBe('finisher');
  });

  it('pushes a plan with no role as role-less, and names the role in the tool description', async () => {
    // The other half of the role pin: the MCP input shape keeps `role` when it is
    // sent (above) and invents nothing when it is not, so the web's read-side
    // derivation is the only place a finisher is decided.
    const roleless = {
      startDate: TODAY,
      weeks: [
        {
          sessions: [
            {
              title: 'Upper A',
              dayOffset: 0,
              exercises: [{ name: 'Face Pull finisher', sets: 2, repTarget: '20' }],
            },
          ],
        },
      ],
      rationale: 'a plan that never named a role',
    };
    const pushed = await callOk<{
      plan: { weeks: Array<{ sessions: Array<{ exercises: Array<{ role?: string }> }> }> };
    }>(app, 'push_workout_plan', roleless);
    expect(pushed.plan.weeks[0]?.sessions[0]?.exercises[0]?.role ?? null).toBeNull();

    // A plan only carries a role if Coach knows to send one: the description is
    // the only place that teaches the field, so it is pinned. Without it the
    // third door exists in code and is never offered — the plateau this card pins.
    const list = (await rpc(app, 'tools/list')) as {
      tools: Array<{ name: string; description?: string }>;
    };
    const push = list.tools.find((tool) => tool.name === 'push_workout_plan');
    expect(push?.description ?? '').toMatch(/role/i);
    expect(push?.description ?? '').toMatch(/finisher/i);
  });

  it.each([
    [
      'push_nutrition_plan',
      { ...nutrition, targets: { ...nutrition.targets, kcal: undefined } },
      'kcal',
    ],
    [
      'push_nutrition_plan',
      { ...nutrition, perDay: { '2027-01-05': { kcal: 2400 } } },
      'outside the plan week',
    ],
    [
      'push_workout_plan',
      {
        ...workout,
        weeks: [{ sessions: [{ title: 'Bad offset', dayOffset: 7, exercises: [exercise] }] }],
      },
      'dayOffset',
    ],
    [
      'push_workout_plan',
      {
        ...workout,
        weeks: [
          {
            sessions: [
              { title: 'Bad id', dayOffset: 0, exercises: [{ ...exercise, exerciseId: 99999 }] },
            ],
          },
        ],
      },
      'unknown exerciseId',
    ],
  ] as const)(
    '%s rejects invalid preview and real payloads identically (%s, %s)',
    async (tool, input, error) => {
      const before = planState();
      const dry = await callErr(app, tool, { ...input, dry_run: true });
      expect(dry).toContain(error);
      expect(planState()).toBe(before);
      expect(await callErr(app, tool, input)).toBe(dry);
      expect(planState()).toBe(before);
    },
  );
});

// ---- P9: lookup_barcode over MCP ----

/** The OFF-shaped product a stub source returns for the barcode tests. */
const OFF_PRODUCT: ApiFoodDraft = {
  source: 'off',
  sourceRef: '012345678905',
  name: 'Sparkling water, lime',
  brand: 'Test Brand',
  barcode: '012345678905',
  provenance: 'label',
  per100g: { kcal: 21, proteinG: 0.79, carbsG: 4.37, fatG: 0.16, sodiumMg: 9 },
  micros: { potassium: { name: 'Potassium, K', unit: 'mg', value: 189 } },
  portions: [{ name: '1 can', grams: 330 }],
  nutrientCount: 6,
  searchText: 'Test Brand',
};

interface StubApi {
  api: FoodApi;
  calls: string[];
}

/**
 * A FoodApi stub: OFF and FatSecret answer from the arguments, nothing touches
 * the network. `off` / `fatsecret` say what each rung returns.
 */
function stubApi(opts: {
  off?: ApiFoodDraft | null;
  offFails?: string;
  fatsecret?: ApiFoodDraft | null;
  fatsecretEnabled?: boolean;
}): StubApi {
  const calls: string[] = [];
  const enabled = opts.fatsecretEnabled ?? true;
  const api: FoodApi = {
    usdaEnabled: false,
    searchUsda: async () => ({ ok: true, value: [] }),
    detailUsda: async () => ({ ok: false, reason: 'USDA is disabled' }),
    searchOff: async () => ({ ok: true, value: [] }),
    barcodeOff: async (code) => {
      calls.push(`off:${code}`);
      if (opts.offFails) return { ok: false, reason: opts.offFails };
      return { ok: true, value: opts.off ?? null };
    },
    fatsecretEnabled: enabled,
    searchFatsecret: async () => ({ ok: true, value: [] }),
    detailFatsecret: async () => ({ ok: false, reason: 'no detail' }),
    barcodeFatsecret: async (code) => {
      calls.push(`fatsecret:${code}`);
      if (!enabled) return { ok: false, reason: 'FatSecret is disabled' };
      return { ok: true, value: opts.fatsecret ?? null };
    },
    externalCalls: () => [],
  };
  return { api, calls };
}

interface LookupPayload {
  found: boolean;
  barcode: string;
  gtin13: string | null;
  via?: 'cache' | 'off' | 'fatsecret';
  attempts?: Array<{ source: string; available: boolean; reason: string | null }>;
  note?: string | null;
  food?: {
    id: number;
    source: string;
    sourceRef: string | null;
    barcode: string | null;
    name: string;
    brand: string | null;
    provenance: string;
    nutrientCount: number;
    per100g: { kcal?: number | null; proteinG?: number | null; sodiumMg?: number | null };
    portions: Array<{ name: string; grams: number }>;
    micros: Record<string, { value: number }>;
  };
}

describe('food library writes (MCP)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, new URL('../db/migrations', import.meta.url).pathname);
    app = buildApp(db);
  });

  const pulehu = {
    name: "Mo' Bettahs Pulehu Chicken, 4 oz",
    per100g: { kcal: 150, proteinG: 26, carbsG: 0, fatG: 6, sodiumMg: 380 },
    portions: [{ name: '4 oz', grams: 113 }],
    provenance: 'label' as const,
    sourceUrl: 'https://mobettahs.example/nutrition',
    clientRef: 'mobettahs:pulehu-chicken-4oz',
  };

  it('the same clientRef retries into one row, the same foodId, and the corrected values', async () => {
    const first = await callOk<{
      id: number;
      created: boolean;
      per100g: { sodiumMg: number | null };
    }>(app, 'create_food', pulehu);
    expect(first.created).toBe(true);
    expect(first.per100g.sodiumMg).toBe(380);

    const retry = await callOk<{
      id: number;
      created: boolean;
      per100g: { sodiumMg: number | null };
    }>(app, 'create_food', {
      ...pulehu,
      per100g: { ...pulehu.per100g, sodiumMg: 410 },
    });
    expect(retry.id).toBe(first.id);
    expect(retry.created).toBe(false);

    // exactly one row carries the ref — the existing unique index arbitrated it
    const rows = db.$client
      .prepare("SELECT COUNT(*) AS c FROM foods WHERE source = 'user' AND source_ref = ?")
      .get(pulehu.clientRef) as { c: number };
    expect(rows.c).toBe(1);

    const detail = await callOk<{ id: number; per100g: { sodiumMg: number | null } }>(
      app,
      'get_food',
      { id: first.id },
    );
    expect(detail.id).toBe(first.id);
    expect(detail.per100g.sodiumMg).toBe(410);
  });

  it('an uncited label is refused before any write, on create and on update; user stays unaffected', async () => {
    // the schema layer refuses it too, not only the service
    expect(CustomFoodInputSchema.safeParse({ ...pulehu, sourceUrl: undefined }).success).toBe(
      false,
    );

    const before = db.$client.prepare('SELECT COUNT(*) AS c FROM foods').get() as { c: number };
    await expect(
      createCustomFood(db, {
        name: 'Uncited label',
        per100g: { kcal: 100 },
        provenance: 'label',
      }),
    ).rejects.toThrow(/sourceUrl/);
    const after = db.$client.prepare('SELECT COUNT(*) AS c FROM foods').get() as { c: number };
    expect(after.c).toBe(before.c);

    // the user path is exactly today's row
    const user = await createCustomFood(db, {
      name: 'Uncited user food',
      per100g: { kcal: 100 },
    });
    expect(user.provenance).toBe('user');
    expect(user.sourceUrl).toBeNull();

    // flipping that row to label without a citation is refused before the UPDATE
    await expect(
      updateCustomFood(db, {
        id: user.id,
        name: user.name,
        per100g: { kcal: 100 },
        provenance: 'label',
      }),
    ).rejects.toThrow(/sourceUrl/);

    // …and an update that omits provenance keeps a stored label tier + citation
    const label = await createCustomFood(db, {
      ...pulehu,
      clientRef: undefined,
    });
    const kept = await updateCustomFood(db, {
      id: label.id,
      name: 'Renamed label food',
      per100g: { kcal: 151 },
    });
    expect(kept.provenance).toBe('label');
    expect(kept.sourceUrl).toBe(pulehu.sourceUrl);

    // a supplied clientRef may repeat the stored one but never move it
    const refed = await createCustomFood(db, pulehu);
    await expect(
      updateCustomFood(db, {
        id: refed.id,
        name: refed.name,
        per100g: { kcal: 150 },
        clientRef: 'mobettahs:other-food',
      }),
    ).rejects.toThrow(/immutable/);
    const unchanged = await callOk<{ sourceRef: string | null }>(app, 'get_food', {
      id: refed.id,
    });
    expect(unchanged.sourceRef).toBe(pulehu.clientRef);
  });

  it('round-trips create_food → get_food → get_food_portions → log_food → the diary', async () => {
    const created = await callOk<{
      id: number;
      provenance: string;
      sourceUrl: string | null;
      micros?: Record<string, { name: string; unit: string; value: number }>;
    }>(app, 'create_food', {
      ...pulehu,
      micros: { sodium: { name: 'Sodium, Na', unit: 'mg', value: 380 } },
    });

    const detail = await callOk<{
      provenance: string;
      sourceUrl: string | null;
      portions: Array<{ name: string; grams: number }>;
      micros?: Record<string, { value: number }>;
    }>(app, 'get_food', { id: created.id });
    expect(detail.provenance).toBe('label');
    expect(detail.sourceUrl).toBe(pulehu.sourceUrl);
    expect(detail.portions).toEqual([{ name: '4 oz', grams: 113 }]);
    expect(detail.micros?.sodium?.value).toBe(380);

    const portions = await callOk<{
      foodId: number;
      cached: boolean;
      portions: Array<{ name: string; grams: number }>;
    }>(app, 'get_food_portions', { foodId: created.id });
    expect(portions.cached).toBe(true);
    expect(portions.portions).toEqual([{ name: '4 oz', grams: 113 }]);

    const entry = await callOk<{ id: number; foodId: number | null; quantityKind: string }>(
      app,
      'log_food',
      { date: TODAY, mealType: 'dinner', foodId: created.id, portionName: '4 oz' },
    );
    const day = await getDay(db, TODAY);
    const logged = day.meals.dinner.find((row) => row.id === entry.id);
    expect(logged?.foodId).toBe(created.id);
    expect(logged?.quantityKind).not.toBe('quick');
    expect(logged?.quantityKind).toBe('portion');
  });

  it('list_foods returns the same rows as foods.recents, favorites, and searchLocal', async () => {
    const created = await createCustomFood(db, {
      ...pulehu,
      clientRef: undefined,
    });
    await setFavorite(db, created.id, true);
    await callOk(app, 'log_food', {
      date: TODAY,
      mealType: 'dinner',
      foodId: created.id,
      grams: 100,
    });

    const recent = await callOk<{ view: string; today: string; foods: Array<{ id: number }> }>(
      app,
      'list_foods',
      { view: 'recent' },
    );
    expect(recent.view).toBe('recent');
    expect(recent.today).toBe(TODAY);
    expect(recent.foods.map((f) => f.id)).toEqual((await recents(db, 12)).map((f) => f.id));

    const favorite = await callOk<{ foods: Array<{ id: number }> }>(app, 'list_foods', {
      view: 'favorite',
    });
    expect(favorite.foods.map((f) => f.id)).toEqual((await favorites(db, 24)).map((f) => f.id));

    const query = await callOk<{ foods: Array<{ id: number }> }>(app, 'list_foods', {
      view: 'query',
      query: 'pulehu',
    });
    expect(query.foods.map((f) => f.id)).toEqual(
      (await searchLocal(db, 'pulehu', 20)).results.map((f) => f.id),
    );

    // view 'query' without a query is an isError naming the missing field
    const missing = await callErr(app, 'list_foods', { view: 'query' });
    expect(missing).toContain('requires a query');
  });

  it('set_food_favorite is retry-safe and create_custom_food stays the alias', async () => {
    const created = await callOk<{ id: number; isFavorite: boolean }>(app, 'create_custom_food', {
      name: 'Alias toast',
      per100g: { kcal: 270 },
    });
    expect(created.isFavorite).toBe(false);

    const starred = await callOk<{ id: number; isFavorite: boolean }>(app, 'set_food_favorite', {
      id: created.id,
      favorite: true,
    });
    expect(starred.isFavorite).toBe(true);
    const again = await callOk<{ id: number; isFavorite: boolean }>(app, 'set_food_favorite', {
      id: created.id,
      favorite: true,
    });
    expect(again.isFavorite).toBe(true);
  });

  it('update_food keeps the portions and micros a partial payload never mentioned', async () => {
    const created = await callOk<{ id: number }>(app, 'create_food', {
      ...pulehu,
      micros: { sodium: { name: 'Sodium, Na', unit: 'mg', value: 380 } },
    });
    // a coach renaming the food sends only the field it means to change
    const renamed = await callOk<{
      name: string;
      portions: Array<{ name: string; grams: number }>;
      micros?: Record<string, { value: number }>;
      sourceUrl: string | null;
    }>(app, 'update_food', {
      id: created.id,
      name: "Mo' Bettahs Pulehu Chicken",
      per100g: { ...pulehu.per100g, sodiumMg: 410 },
    });
    expect(renamed.name).toBe("Mo' Bettahs Pulehu Chicken");
    expect(renamed.portions).toEqual([{ name: '4 oz', grams: 113 }]);
    expect(renamed.micros?.sodium?.value).toBe(380);
    expect(renamed.sourceUrl).toBe(pulehu.sourceUrl);
  });
});

describe('lookup_barcode (P9)', () => {
  let db: Db;

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, new URL('../db/migrations', import.meta.url).pathname);
  });

  it('FatSecret answers first in get_food shape, caches it, and answers from cache next time', async () => {
    const stub = stubApi({
      off: OFF_PRODUCT,
      fatsecret: { ...OFF_PRODUCT, source: 'fatsecret', sourceRef: '1477908', barcode: null },
    });
    const app = buildApp(db, { foodApi: stub.api, mealforge: null });

    const payload = await callOk<LookupPayload>(app, 'lookup_barcode', {
      barcode: '012345678905',
    });
    expect(payload.found).toBe(true);
    expect(payload.via).toBe('fatsecret');
    expect(payload.gtin13).toBe('0012345678905');
    expect(payload.food?.source).toBe('fatsecret');
    expect(payload.food?.provenance).toBe('label');
    expect(payload.food?.per100g.kcal).toBeCloseTo(21, 6);
    expect(payload.food?.per100g.sodiumMg).toBeCloseTo(9, 6);
    expect(payload.food?.portions).toEqual([{ name: '1 can', grams: 330 }]);
    expect(payload.food?.micros.potassium?.value).toBeCloseTo(189, 6);
    // the code is stored in GTIN-13 form so a UPC-A scan and an EAN-13 scan agree
    expect(payload.food?.barcode).toBe('0012345678905');
    // a FatSecret hit is the whole chain — OFF is never asked
    expect(stub.calls).toEqual(['fatsecret:012345678905']);
    expect(payload.attempts?.map((a) => a.source)).toEqual(['fatsecret']);

    // the same shape get_food answers: the row is loggable by id
    const byId = await callOk<{ id: number; name: string }>(app, 'get_food', {
      id: payload.food!.id,
    });
    expect(byId.id).toBe(payload.food!.id);
    expect(byId.name).toBe('Sparkling water, lime');

    // second lookup of the same box: zero network, cache hop
    const again = await callOk<LookupPayload>(app, 'lookup_barcode', {
      barcode: '012345678905',
    });
    expect(again.via).toBe('cache');
    expect(again.food?.id).toBe(payload.food!.id);
    expect(stub.calls).toEqual(['fatsecret:012345678905']);
  });

  it('falls through to OFF as the backup when FatSecret has no product', async () => {
    const stub = stubApi({ off: OFF_PRODUCT, fatsecret: null });
    const app = buildApp(db, { foodApi: stub.api, mealforge: null });

    const payload = await callOk<LookupPayload>(app, 'lookup_barcode', {
      barcode: '012345678905',
    });
    expect(payload.found).toBe(true);
    expect(payload.via).toBe('off');
    expect(payload.food?.source).toBe('off');
    expect(payload.attempts?.map((a) => a.source)).toEqual(['fatsecret', 'off']);
    // FatSecret was asked first, with the padded GTIN-13
    expect(stub.calls).toEqual(['fatsecret:012345678905', 'off:012345678905']);
  });

  it('answers an honest not-found that offers a custom food — never an error', async () => {
    const stub = stubApi({ off: null, fatsecret: null });
    const app = buildApp(db, { foodApi: stub.api, mealforge: null });

    const payload = await callOk<LookupPayload>(app, 'lookup_barcode', {
      barcode: '0009999999999',
    });
    expect(payload.found).toBe(false);
    expect(payload.note).toContain('custom food');
    expect(payload.attempts?.map((a) => [a.source, a.available])).toEqual([
      ['fatsecret', true],
      ['off', true],
    ]);
  });

  it('reports a failing source as an unavailable rung, not as not-found-in-the-world', async () => {
    const stub = stubApi({ offFails: 'Open Food Facts is unavailable right now: HTTP 503' });
    const app = buildApp(db, { foodApi: stub.api, mealforge: null });

    const payload = await callOk<LookupPayload>(app, 'lookup_barcode', {
      barcode: '0009999999999',
    });
    expect(payload.found).toBe(false);
    const off = payload.attempts?.find((a) => a.source === 'off');
    expect(off?.available).toBe(false);
    expect(off?.reason).toContain('503');
  });

  it('does not consult FatSecret when its keys are absent', async () => {
    const stub = stubApi({ off: null, fatsecretEnabled: false });
    const app = buildApp(db, { foodApi: stub.api, mealforge: null });

    const payload = await callOk<LookupPayload>(app, 'lookup_barcode', {
      barcode: '0009999999999',
    });
    expect(payload.found).toBe(false);
    expect(payload.attempts?.map((a) => a.source)).toEqual(['off']);
    expect(stub.calls).toEqual(['off:0009999999999']);
  });
});

describe('workout sessions over MCP (rebuild W10)', () => {
  let db: Db;
  let app: Hono;
  let white: { id: number };
  let yellow: { id: number };
  let plan: { id: number };

  // The wire shape of §13: the setup ONCE per set, the bands as identity, and the
  // attachments as an ordered list — a bar plus a door anchor is two entries.
  const set1 = () => ({
    setIndex: 0,
    reps: 20,
    romMm: 500,
    setup: { doubled: false },
    bands: [{ equipmentId: white.id }],
    attachments: [{ attachment: 'bar' }],
  });
  const set2 = () => ({
    setIndex: 1,
    reps: 17,
    romMm: 500,
    setup: { doubled: true, orientation: 'longways', spacers: 2 },
    bands: [{ equipmentId: white.id }, { equipmentId: yellow.id }],
    attachments: [{ attachment: 'bar' }, { attachment: 'door_anchor' }],
  });

  const floorPress = (sets: unknown[]) => [{ name: 'Floor Press', exerciseIndex: 0, sets }];

  const plannedPayload = (overrides: Record<string, unknown> = {}) => ({
    date: '2026-12-07',
    planId: plan.id,
    weekIndex: 0,
    sessionIndex: 0,
    sessionTitle: 'Floor Press day',
    exercises: floorPress([set1(), set2()]),
    ...overrides,
  });

  /** Every table the rebuild owns, plus the archive it must never touch. */
  const counts = () => {
    const one = (table: string) =>
      (db.$client.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
    return {
      sessions: one('workout_sessions'),
      exercises: one('workout_session_exercises'),
      sets: one('workout_sets'),
      bands: one('workout_set_bands'),
      attachments: one('workout_set_attachments'),
      legacyLogs: one('workout_logs'),
    };
  };

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, new URL('../db/migrations', import.meta.url).pathname);
    app = buildApp(db);

    white = createEquipment(db, {
      label: 'White',
      kind: 'band',
      bandSpec: {
        minForceN: 2.5 * NEWTONS_PER_KG,
        maxForceN: 8 * NEWTONS_PER_KG,
        restLengthMm: 1_200,
        maxElongationMm: 3_010,
      },
    });
    yellow = createEquipment(db, {
      label: 'Yellow',
      kind: 'band',
      bandSpec: {
        minForceN: 4 * NEWTONS_PER_KG,
        maxForceN: 12 * NEWTONS_PER_KG,
        restLengthMm: 1_200,
        maxElongationMm: 3_010,
      },
    });
    // the calibrated curve the force model reads (C, the ceiling ratio, the
    // elongation basis, the rest length in inches). createEquipment stores the
    // measured spec; calibration writes these columns, and the model's own math
    // is covered by the force tests — here they exist so a band set has a basis.
    const calibrate = (id: number) =>
      db.$client
        .prepare(
          'UPDATE equipment SET stiffness_lbf = ?, lambda_hi = ?, lambda_lo = ?, length_in = ? WHERE id = ?',
        )
        .run(9.5, 2.5, 1.5, 1_200 / 25.4, id);
    calibrate(white.id);
    calibrate(yellow.id);

    plan = pushWorkoutPlan(
      db,
      {
        name: 'Floor press block',
        startDate: '2026-12-07',
        weeks: [
          {
            sessions: [
              {
                title: 'Floor Press day',
                dayOffset: 0,
                exercises: [{ name: 'Floor Press', sets: 2, repTarget: '15-20' }],
              },
            ],
          },
        ],
        rationale: 'synthetic rebuild MCP fixture',
      },
      'coach',
    ).plan;
  });

  it('dry_run previews the whole session and writes nothing', async () => {
    const before = counts();
    const payload = await callOk<{
      dryRun: boolean;
      ref: string;
      wouldReplace: unknown;
      refused: string | null;
      needsConfirm: boolean;
      wouldWrite: {
        exercises: Array<{
          sets: Array<{
            position: number;
            attachmentSummary: string | null;
            bandSummary: string | null;
          }>;
        }>;
      };
    }>(app, 'log_workout', plannedPayload({ dry_run: true }));

    expect(payload.dryRun).toBe(true);
    expect(payload.ref).toBe(`mcp:${plan.id}:0:0`);
    expect(payload.wouldReplace).toBeNull();
    expect(payload.refused).toBeNull();
    expect(payload.needsConfirm).toBe(false);
    const sets = payload.wouldWrite.exercises[0]?.sets ?? [];
    expect(sets.map((set) => set.position)).toEqual([0, 1]);
    // the rig in words, before anything is written
    expect(sets[0]?.attachmentSummary).toBe('bar');
    expect(sets[1]?.attachmentSummary).toBe('bar + door anchor');
    expect(sets[1]?.bandSummary).toBe('White + Yellow doubled');
    expect(counts()).toEqual(before);
  });

  it('confirm writes once: the rows, the rig in words, and no second session on a repeat', async () => {
    const written = await callOk<{
      sessionRef: string;
      created: boolean;
      alreadyWritten: boolean;
      wrote: { exercises: number; sets: number; bands: number; attachments: number };
      session: {
        status: string;
        durationMin: number | null;
        exercises: Array<{
          sets: Array<{
            position: number;
            state: string;
            reps: number | null;
            kg: number | null;
            romMm: number | null;
            setup: Record<string, unknown>;
            bands: Array<{ equipmentId: number; label: string | null }>;
            attachments: Array<{ attachment: string }>;
            bandSummary: string | null;
            attachmentSummary: string | null;
            force: { workJ: number } | null;
            forceBasis: string | null;
          }>;
        }>;
      };
    }>(app, 'log_workout', plannedPayload({ durationMin: 42 }));

    expect(written.created).toBe(true);
    expect(written.alreadyWritten).toBe(false);
    expect(written.wrote).toEqual({ exercises: 1, sets: 2, bands: 3, attachments: 3 });
    expect(written.session.status).toBe('complete');
    expect(written.session.durationMin).toBe(42);

    const [first, second] = written.session.exercises[0]?.sets ?? [];
    expect(first).toMatchObject({ position: 0, state: 'logged', reps: 20, kg: null, romMm: 500 });
    // a band set has no mass: null, never 0 dressed up as a load
    expect(first?.setup).toEqual({
      doubled: false,
      orientation: null,
      spacers: null,
      platformId: null,
      ropeLoops: null,
    });
    expect(first?.bands).toMatchObject([{ equipmentId: white.id, label: 'White' }]);
    expect(first?.attachmentSummary).toBe('bar');
    expect(second?.attachmentSummary).toBe('bar + door anchor');
    expect(second?.bandSummary).toBe('White + Yellow doubled');
    expect(second?.bandSummary).not.toBeNull();
    // the force interval is a snapshot with its basis, not a silent null
    expect(second?.force?.workJ).toBeGreaterThan(0);
    expect(second?.forceBasis).toBe('complete');

    const after = counts();
    expect(after.legacyLogs).toBe(0); // the archive is never written by the bulk log
    const again = await callOk<{
      alreadyWritten: boolean;
      created: boolean;
      wrote: Record<string, number>;
    }>(app, 'log_workout', plannedPayload({ durationMin: 42 }));
    expect(again.alreadyWritten).toBe(true);
    expect(again.created).toBe(false);
    expect(again.wrote).toEqual({ exercises: 0, sets: 0, bands: 0, attachments: 0 });
    expect(counts()).toEqual(after);
  });

  it('recognises a repeat of a mass set with a measured sweep as the same call', async () => {
    // the load kind is the mass, not the presence of a romMm: a 100 kg squat with
    // a measured sweep must not read as a band set and refuse its own repeat
    const body = {
      date: '2026-12-06',
      sessionTitle: 'Squat with a measured sweep',
      // a minted ref, because a free session without one is a new session each call
      sessionRef: 'mcp:squat-sweep-1',
      exercises: [
        {
          name: 'Back Squat',
          exerciseIndex: 0,
          sets: [{ setIndex: 0, reps: 5, kg: 100, romMm: 500 }],
        },
      ],
    };
    const first = await callOk<{
      sessionRef: string;
      session: { exercises: Array<{ sets: Array<{ kg: number | null; romMm: number | null }> }> };
    }>(app, 'log_workout', body);
    expect(first.session.exercises[0]?.sets[0]?.kg).toBe(100);
    expect(first.session.exercises[0]?.sets[0]?.romMm).toBe(500);
    const repeat = await callOk<{ alreadyWritten: boolean; wrote: { sets: number } }>(
      app,
      'log_workout',
      body,
    );
    expect(repeat.alreadyWritten).toBe(true);
    expect(repeat.wrote.sets).toBe(0);
  });

  it('refuses a repeated call with a different payload: a receipt is not rewritten', async () => {
    await callOk(app, 'log_workout', plannedPayload());
    const refused = await callErr(
      app,
      'log_workout',
      plannedPayload({ exercises: floorPress([{ ...set1(), reps: 12 }]) }),
    );
    expect(refused).toContain('is complete');
    expect(refused).toContain('a receipt is not rewritten');
  });

  it('refuses to add sets to a live session without confirm, then corrects it in place', async () => {
    // the phone opened this slot first: same derived ref, one logged set
    const ref = `mcp:${plan.id}:0:0`;
    openSession(db, {
      ref,
      date: '2026-12-07',
      title: 'Floor Press day',
      plan: { planId: plan.id, weekIndex: 0, sessionIndex: 0 },
      exercises: [{ position: 0, name: 'Floor Press', targetSets: 2 }],
    });
    upsertSet(db, {
      ref,
      exercise: { position: 0, name: 'Floor Press', targetSets: 2 },
      position: 0,
      state: 'logged',
      reps: 20,
      romMm: 500,
      setup: { doubled: false },
      bands: [{ equipmentId: white.id }],
      attachments: [{ attachment: 'bar' }],
    });

    const refused = await callErr(app, 'log_workout', plannedPayload());
    expect(refused).toContain(`would replace session ${ref}`);
    expect(refused).toContain('1 logged set');

    const corrected = await callOk<{
      created: boolean;
      session: {
        status: string;
        exercises: Array<{ sets: Array<{ position: number; reps: number | null }> }>;
      };
    }>(app, 'log_workout', plannedPayload({ confirm: true }));
    expect(corrected.created).toBe(false);
    expect(corrected.session.status).toBe('complete');
    const sets = corrected.session.exercises[0]?.sets ?? [];
    expect(sets.map((set) => set.position)).toEqual([0, 1]);
    expect(sets[1]?.reps).toBe(17);
  });

  it('refuses a plan slot held by another session, naming it and leaving it alone', async () => {
    const phoneRef = 'phone:floor-press-1';
    openSession(db, {
      ref: phoneRef,
      date: '2026-12-07',
      title: 'Floor Press day',
      plan: { planId: plan.id, weekIndex: 0, sessionIndex: 0 },
      exercises: [{ position: 0, name: 'Floor Press', targetSets: 2 }],
    });
    upsertSet(db, {
      ref: phoneRef,
      exercise: { position: 0, name: 'Floor Press', targetSets: 2 },
      position: 0,
      state: 'logged',
      reps: 18,
      romMm: 500,
      setup: { doubled: false },
      bands: [{ equipmentId: white.id }],
      attachments: [{ attachment: 'bar' }],
    });

    const refused = await callErr(app, 'log_workout', plannedPayload({ confirm: true }));
    expect(refused).toContain(`held by session ${phoneRef}`);
    expect(refused).toContain('never replaces another session');

    const phone = sessionByRef(db, phoneRef);
    expect(phone?.status).toBe('active');
    expect(phone?.exercises[0]?.sets[0]?.reps).toBe(18);
  });

  it('logs a free session with a minted ref, and is idempotent when the caller mints one', async () => {
    const free = await callOk<{
      sessionRef: string;
      refMinted: boolean;
      session: { planId: number | null };
    }>(app, 'log_workout', {
      date: '2026-12-06',
      sessionTitle: 'One set',
      exercises: floorPress([set1()]),
    });
    expect(free.session.planId).toBeNull();
    expect(free.refMinted).toBe(true);
    expect(free.sessionRef.startsWith('mcp:2026-12-06:')).toBe(true);

    const body = {
      date: '2026-12-06',
      sessionTitle: 'One set',
      sessionRef: 'mcp:free-fixed-1',
      exercises: floorPress([set1()]),
    };
    const first = await callOk<{ sessionRef: string; refMinted: boolean }>(
      app,
      'log_workout',
      body,
    );
    expect(first.sessionRef).toBe('mcp:free-fixed-1');
    expect(first.refMinted).toBe(false);
    const repeat = await callOk<{ alreadyWritten: boolean; wrote: { sets: number } }>(
      app,
      'log_workout',
      body,
    );
    expect(repeat.alreadyWritten).toBe(true);
    expect(repeat.wrote.sets).toBe(0);
  });

  it('stores the tempo it was sent, in the session row and in the echo', async () => {
    const written = await callOk<{
      session: { exercises: Array<{ sets: Array<{ cadence: unknown }> }> };
    }>(app, 'log_workout', {
      date: '2026-12-06',
      sessionTitle: 'Tempo session',
      exercises: floorPress([
        { ...set1(), cadence: { downS: 2, pauseS: 1, upS: 2 } },
        { ...set2(), cadence: { downS: 3, upS: 1 } },
      ]),
    });
    const sets = written.session.exercises[0]?.sets ?? [];
    expect(sets[0]?.cadence).toEqual({ downS: 2, pauseS: 1, upS: 2 });
    // each phase is independently optional: an omitted phase stores null
    expect(sets[1]?.cadence).toEqual({ downS: 3, pauseS: null, upS: 1 });
  });

  it('stores an omitted tempo as null rather than a default', async () => {
    const written = await callOk<{
      session: { exercises: Array<{ sets: Array<{ cadence: unknown }> }> };
    }>(app, 'log_workout', {
      date: '2026-12-06',
      sessionTitle: 'Tempo-free session',
      exercises: floorPress([
        { setIndex: 0, reps: 12, kg: 20 },
        { setIndex: 1, reps: 10, kg: 20, rir: 2 },
      ]),
    });
    const sets = written.session.exercises[0]?.sets ?? [];
    expect(sets[0]?.cadence).toBeNull();
    expect(sets[1]?.cadence).toBeNull();
  });

  it('refuses a tempo phase outside the recorded range, naming cadence', async () => {
    const refused = await callErr(app, 'log_workout', {
      date: '2026-12-06',
      sessionTitle: 'Bad tempo',
      exercises: floorPress([{ ...set1(), cadence: { downS: 2, upS: 45 } }]),
    });
    expect(refused.toLowerCase()).toContain('cadence');
    expect(counts().sessions).toBe(0);
  });

  it('refuses a stack plus a nonzero kg — one kind of load', async () => {
    const refused = await callErr(app, 'log_workout', {
      date: '2026-12-06',
      sessionTitle: 'Bad set',
      exercises: floorPress([{ reps: 10, kg: 20, bands: [{ equipmentId: white.id }] }]),
    });
    expect(refused).toContain('one kind of load');
    expect(counts().sessions).toBe(0);
  });

  it('get_workout_session reads the stored session, and null for an unknown ref', async () => {
    const written = await callOk<{ sessionRef: string }>(app, 'log_workout', plannedPayload());
    const tree = await callOk<{
      ref: string;
      status: string;
      version: number;
      exercises: Array<{ name: string; sets: Array<{ attachmentSummary: string | null }> }>;
    }>(app, 'get_workout_session', { ref: written.sessionRef });
    expect(tree.ref).toBe(written.sessionRef);
    expect(tree.status).toBe('complete');
    expect(tree.version).toBe(1); // open → close is one transition
    expect(tree.exercises[0]?.name).toBe('Floor Press');
    expect(tree.exercises[0]?.sets[1]?.attachmentSummary).toBe('bar + door anchor');

    expect(await callOk(app, 'get_workout_session', { ref: 'mcp:nobody:0:0' })).toBeNull();
  });

  it('log_workout answers with history that already excludes the session it wrote', async () => {
    const earlier = await callOk<{ sessionRef: string }>(app, 'log_workout', {
      date: '2026-11-30',
      sessionTitle: 'Earlier floor press',
      sessionRef: 'mcp:floor-earlier',
      exercises: floorPress([{ ...set1(), reps: 16 }]),
    });
    const written = await callOk<{
      sessionRef: string;
      comparable: Array<{
        exerciseName: string;
        setIndex: number;
        comparable: {
          matches: Array<{ sessionRef: string; date: string; reps: number | null }>;
          none: unknown;
        };
      }>;
    }>(app, 'log_workout', {
      date: '2026-12-07',
      sessionTitle: 'Today floor press',
      exercises: floorPress([{ ...set1(), reps: 20 }]),
    });

    const entry = written.comparable.find((row) => row.setIndex === 0);
    expect(entry?.exerciseName).toBe('Floor Press');
    expect(entry?.comparable.none).toBeNull();
    expect(entry?.comparable.matches).toMatchObject([
      { sessionRef: earlier.sessionRef, date: '2026-11-30', reps: 16 },
    ]);

    // the read tool: today's own set leads unless it is excluded
    const both = await callOk<{ matches: Array<{ sessionRef: string }> }>(
      app,
      'get_comparable_sets',
      {
        name: 'Floor Press',
        setIndex: 0,
        setup: { doubled: false },
        bands: [{ equipmentId: white.id }],
        attachments: [{ attachment: 'bar' }],
        romMm: 500,
      },
    );
    expect(both.matches.map((match) => match.sessionRef)).toEqual([
      written.sessionRef,
      earlier.sessionRef,
    ]);

    const history = await callOk<{ matches: Array<{ sessionRef: string }> }>(
      app,
      'get_comparable_sets',
      {
        name: 'Floor Press',
        setIndex: 0,
        setup: { doubled: false },
        bands: [{ equipmentId: white.id }],
        attachments: [{ attachment: 'bar' }],
        romMm: 500,
        excludeSessionRef: written.sessionRef,
      },
    );
    expect(history.matches.map((match) => match.sessionRef)).toEqual([earlier.sessionRef]);
  });

  it('get_comparable_sets matches the whole rig only, never another position or a looser setup', async () => {
    // one stored set at position 1 with the doubled rig
    await callOk(app, 'log_workout', {
      date: '2026-12-07',
      sessionTitle: 'Floor press doubled',
      sessionRef: 'mcp:floor-doubled',
      exercises: floorPress([set2()]),
    });

    // position 0 has never been logged: nothing to compare, and no fallback
    const empty = await callOk<{
      matches: unknown[];
      none: { candidate: unknown; message: string } | null;
    }>(app, 'get_comparable_sets', {
      name: 'Floor Press',
      setIndex: 0,
      setup: { doubled: false },
      bands: [{ equipmentId: white.id }],
    });
    expect(empty.matches).toEqual([]);
    expect(empty.none?.candidate).toBeNull();
    expect(empty.none?.message).toContain('nothing to compare');

    // ... and the doubled rig at position 1 matches exactly one set
    const matched = await callOk<{
      matches: Array<{
        sessionRef: string;
        bandSummary: string | null;
        attachmentSummary: string | null;
      }>;
      none: unknown;
      comparedFrom: string;
    }>(app, 'get_comparable_sets', {
      name: 'Floor Press',
      setIndex: 1,
      setup: { doubled: true, orientation: 'longways', spacers: 2 },
      bands: [{ equipmentId: yellow.id }, { equipmentId: white.id }], // order is not the rig
      attachments: [{ attachment: 'door_anchor' }, { attachment: 'bar' }],
      romMm: 500,
    });
    expect(matched.none).toBeNull();
    expect(matched.comparedFrom).toBe('query');
    expect(matched.matches).toHaveLength(1);
    expect(matched.matches[0]?.bandSummary).toBe('White + Yellow doubled');
    expect(matched.matches[0]?.attachmentSummary).toBe('bar + door anchor');

    // a single White band at position 1 is a different rig: none, and the diff names it
    const wrong = await callOk<{
      matches: unknown[];
      none: { differingFields: string[]; candidate: { date: string } | null } | null;
    }>(app, 'get_comparable_sets', {
      name: 'Floor Press',
      setIndex: 1,
      setup: { doubled: false },
      bands: [{ equipmentId: white.id }],
    });
    expect(wrong.matches).toEqual([]);
    expect(wrong.none?.candidate?.date).toBe('2026-12-07');
    expect(wrong.none?.differingFields).toEqual(expect.arrayContaining(['bands', 'setup.doubled']));
  });

  it('refuses a comparison with no exercise identity at all', async () => {
    const refused = await callErr(app, 'get_comparable_sets', { setIndex: 0 });
    expect(refused).toContain('pass exerciseId or name');
  });

  it('says the only set at a position is the one the caller excluded', async () => {
    const sole = await callOk<{ sessionRef: string }>(app, 'log_workout', {
      date: '2026-12-07',
      sessionTitle: 'Only floor press',
      exercises: floorPress([set1()]),
    });
    const answer = await callOk<{
      matches: unknown[];
      none: { message: string; candidate: unknown };
    }>(app, 'get_comparable_sets', {
      name: 'Floor Press',
      setIndex: 0,
      excludeSessionRef: sole.sessionRef,
    });
    expect(answer.matches).toEqual([]);
    expect(answer.none.candidate).toBeNull();
    // not "never logged this" — it says which session was excluded
    expect(answer.none.message).toContain(sole.sessionRef);
    expect(answer.none.message).toContain('the session you excluded');
  });

  it('recalls the newest stored rig when the query states none', async () => {
    await callOk(app, 'log_workout', {
      date: '2026-12-07',
      sessionTitle: 'Floor press doubled',
      sessionRef: 'mcp:floor-doubled',
      exercises: floorPress([set2()]),
    });
    const recalled = await callOk<{
      comparedFrom: string;
      comparedSetup: { bands: number[]; doubled: boolean } | null;
      matches: unknown[];
      none: unknown;
    }>(app, 'get_comparable_sets', { exerciseId: undefined, name: 'Floor Press', setIndex: 1 });
    expect(recalled.comparedFrom).toBe('newest');
    expect(recalled.comparedSetup?.doubled).toBe(true);
    expect(recalled.comparedSetup?.bands).toEqual([white.id, yellow.id]);
    expect(recalled.none).toBeNull();
    expect(recalled.matches).toHaveLength(1);
  });
});

describe('band force model (MCP)', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, new URL('../db/migrations', import.meta.url).pathname);
    app = buildApp(db);
  });

  it('list_equipment reports the calibrated model and each band’s modelled range', async () => {
    const payload = await callOk<{
      count: number;
      bands: number;
      equipment: Array<{
        label: string;
        stiffnessLbf: number | null;
        lambdaHi: number | null;
        lambdaLo: number | null;
        lambdaLoBasis: string | null;
        forceModel: string | null;
        forceRangeLbf: { minLbf: number; maxLbf: number } | null;
        notes: string | null;
      }>;
    }>(app, 'list_equipment', {});

    expect(payload.count).toBe(8);
    expect(payload.bands).toBe(5);
    const white = payload.equipment.find((row) => row.label === 'White 38 in band');
    expect(white).toMatchObject({
      lambdaHi: 3,
      lambdaLoBasis: 'ratio_half_force',
      forceModel: 'neo_hookean_v1',
      forceRangeLbf: { minLbf: 20, maxLbf: 40 },
    });
    expect(white?.stiffnessLbf).toBeCloseTo(13.846_153_8, 6);
    expect(white?.notes).toContain('no manufacturer force curve exists');
    // a platform is not modelled and says so with nulls, not zeros
    const plate = payload.equipment.find((row) => row.label === 'CyberPlate');
    expect(plate?.forceRangeLbf).toBeNull();
    expect(plate?.stiffnessLbf).toBeNull();
  });

  it('band_force answers by band colour, in lbf and in·lbf', async () => {
    const read = await callOk<{
      stackForceTopLbf: number;
      stackForceBottomLbf: number;
      meanForceLbf: number;
      workTotalInLbf: number;
      estimated: boolean;
      note: string;
      bands: Array<{ label: string; forceTopLbf: number; workPerSetInLbf: number }>;
    }>(app, 'band_force', {
      stack: [{ label: 'White', doubled: true }],
      romIn: 20,
      reps: 10,
    });

    // the published max at the 3× ceiling, doubled; the model's bottom for a
    // 20 in rep sits higher than the chart's 20 lbf floor
    expect(read.stackForceTopLbf).toBe(80);
    expect(read.stackForceBottomLbf).toBe(63.98);
    expect(read.meanForceLbf).toBeCloseTo(72.06, 2);
    expect(read.workTotalInLbf).toBeCloseTo(14_411.58, 2);
    expect(read.bands[0]?.label).toBe('White 38 in band');
    expect(read.estimated).toBe(true);
    expect(read.note).toContain('ESTIMATE');
    expect(JSON.stringify(read).toLowerCase()).not.toMatch(/kg|mm|joule/);
  });

  it('band_force refuses an unknown band and a stretch past the manual’s limit', async () => {
    const missing = await callErr(app, 'band_force', {
      stack: [{ label: 'Chartreuse', doubled: false }],
      romIn: 20,
    });
    expect(missing).toContain('no equipment matches');
    expect(missing).toContain('list_equipment');

    const stretched = await callErr(app, 'band_force', {
      stack: [{ label: 'White', doubled: false }],
      romIn: 20,
      topLambda: 3.4,
    });
    expect(stretched).toContain('Never stretch a band more than 3x its original length');
  });
});

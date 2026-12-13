// The device surface against an in-memory database and a stub food API — no
// network, no live server (the whole suite runs offline; the food API is the
// same unreachable-port stub trpc.test.ts uses, and nothing here calls it).
//
// What is being pinned, in the contract's words (rev 2): a push is an ordered,
// idempotent upsert — the partial unique index is the arbiter, an identical
// replay is `accepted`, a newer edit replaces the row in place, and an older
// write is `stale` without touching the stored row; a batch commits as a whole
// while a single bad entry is reported per ref; a pushed entry keeps the totals
// the phone sent even when this server's catalogue changes; water is a day total
// and weight is one row per day, both with the same ordering rule; `days` reads
// a bounded window back by ref and omits rows it cannot key; `state` says null
// when no plan is active; and the optional token gates device.* and nothing else.

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeviceDaysSchema } from '@healthforge/shared/schemas';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from '../../app';
import { createDb, type Db, migrateDb } from '../../db/client';
import { createFoodApi } from '../foodapi';
import { createCustomFood } from '../foods/service';
import { pushNutritionPlan } from '../plans/service';
import { setWaterConfig } from '../settings/service';
import { pushBatch } from './service';

const MIGRATIONS = new URL('../../db/migrations', import.meta.url).pathname;

const TODAY = '2026-12-11';
const YESTERDAY = '2026-12-10';
const LAST_WEEK = '2026-12-04';

/** the phone's clock, epoch ms — the only ordering this contract has */
const T0 = 1_765_468_740_000;
const T1 = 1_765_468_800_000;
const T2 = T1 + 60_000;
const T3 = T2 + 60_000;

interface PushResult {
  accepted: string[];
  stale: string[];
  deleted: string[];
  water: string[];
  weights: string[];
  rejected: Array<{ clientRef: string; reason: string }>;
}

interface DaysResult {
  serverDate: string;
  days: Array<{
    date: string;
    entries: Array<{
      clientRef: string;
      updatedAt: number;
      mealType: string;
      name: string;
      grams: number | null;
      quantityKind: string;
      portionName: string | null;
      totals: {
        kcal: number;
        proteinG: number;
        carbsG: number;
        fatG: number;
        fiberG?: number | null;
        micros?: Record<string, { value: number }>;
      };
    }>;
    deleted: string[];
    waterMl: number | null;
    weightKg: number | null;
  }>;
}

function offlineFoodApi() {
  // tests never touch the network: USDA disabled, OFF pointed at an
  // unreachable port (fallback rung pinned there too)
  return createFoodApi({
    env: {
      USDA_API_KEY: '',
      OFF_BASE: 'http://127.0.0.1:9',
      OFF_FALLBACK_BASE: 'http://127.0.0.1:9',
    },
    doh: { resolve: async () => null, cachedFor: () => undefined },
  });
}

function upsert(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    clientRef: 'ref-oats',
    op: 'upsert',
    clientUpdatedAt: T1,
    date: TODAY,
    mealType: 'breakfast',
    name: 'Rolled oats, dry',
    grams: 60,
    quantityKind: 'grams',
    portionName: null,
    sourceRef: '1100000',
    totals: {
      kcal: 233.4,
      proteinG: 8.6,
      carbsG: 39.7,
      fatG: 4.2,
      fiberG: 6.1,
      sugarG: 0.6,
      sodiumMg: 3.6,
      micros: { potassium_mg: { name: 'Potassium', unit: 'mg', value: 220 } },
    },
    ...overrides,
  };
}

function countRows(db: Db, table: string): number {
  const row = db.$client.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
  return row.c;
}

/** every row of a table, for "the stored row did not change" assertions */
function rows(db: Db, table: string): unknown[] {
  return db.$client.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
}

describe('Lightfare device sync (contract v1 rev 2)', () => {
  let db: Db;
  let app: Hono;

  function newApp(opts: Parameters<typeof buildApp>[1] = {}): Hono {
    return buildApp(db, { foodApi: offlineFoodApi(), ...opts });
  }

  beforeEach(() => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = newApp({ syncToken: null, profile: '' });
  });

  async function query<T>(
    path: string,
    input?: unknown,
    headers: Record<string, string> = {},
    target: Hono = app,
  ): Promise<T> {
    const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await target.request(`/trpc/${path}${qs}`, { headers });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { data: T } };
    return body.result.data;
  }

  async function mutate<T>(
    path: string,
    input: unknown,
    headers: Record<string, string> = {},
    target: Hono = app,
  ): Promise<T> {
    const res = await target.request(`/trpc/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const body = (await res.json()) as { error?: { message?: string } };
      throw new Error(`tRPC ${path} failed (${res.status}): ${body.error?.message ?? 'unknown'}`);
    }
    const body = (await res.json()) as { result: { data: T } };
    return body.result.data;
  }

  async function push(input: unknown, headers: Record<string, string> = {}): Promise<PushResult> {
    return mutate<PushResult>('device.push', input, headers);
  }

  async function days(
    input: unknown,
    headers: Record<string, string> = {},
    target: Hono = app,
  ): Promise<DaysResult> {
    return query<DaysResult>('device.days', input, headers, target);
  }

  // ---- handshake ----

  it('handshake advertises protocol 1, the capabilities and the server day — and writes nothing', async () => {
    const before = ['diary_entries', 'water_entries', 'weight_entries'].map(
      (table) => [table, countRows(db, table)] as const,
    );
    const hello = await query<{
      protocol: number;
      server: { kind: string; version: string };
      capabilities: string[];
      today: string;
      timezone: string;
    }>('device.handshake');

    expect(hello.protocol).toBe(1);
    expect(hello.server.kind).toBe('healthforge');
    expect(hello.server.version).toMatch(/\d+\.\d+\.\d+/);
    // `history`: migration 0010 ran, so a past day is pullable (§2 of tasks.md)
    expect(hello.capabilities).toEqual([
      'entries',
      'water',
      'weights',
      'targets',
      'days',
      'history',
    ]);
    expect(hello.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(hello.timezone.length).toBeGreaterThan(0);

    expect(
      ['diary_entries', 'water_entries', 'weight_entries'].map(
        (table) => [table, countRows(db, table)] as const,
      ),
    ).toEqual(before);
  });

  // ---- the worked example: two upserts, a delete, water and a weigh-in ----

  it('applies one batch: two upserts, a delete, a water total and a weigh-in', async () => {
    // an entry the web logged earlier that the phone deletes
    const webEntry = await mutate<{ id: number }>('diary.logQuickAdd', {
      date: TODAY,
      mealType: 'lunch',
      name: 'Leftover pizza',
      kcal: 640,
    });
    db.$client
      .prepare('UPDATE diary_entries SET client_ref = ? WHERE id = ?')
      .run('ref-web-pizza', webEntry.id);

    const result = await push({
      entries: [
        upsert(),
        upsert({ clientRef: 'ref-yogurt', mealType: 'lunch', name: 'Greek yogurt', grams: 170 }),
        { clientRef: 'ref-web-pizza', op: 'delete', clientUpdatedAt: T1 },
      ],
      water: [{ date: TODAY, ml: 1750, clientUpdatedAt: T1 }],
      weights: [{ date: TODAY, kg: 84.2, clientUpdatedAt: T1 }],
    });

    expect(result).toEqual({
      accepted: ['ref-oats', 'ref-yogurt'],
      stale: [],
      deleted: ['ref-web-pizza'],
      water: [TODAY],
      weights: [TODAY],
      rejected: [],
    });

    // the web diary renders the pushed rows with no special case
    const day = await query<{
      entryCount: number;
      meals: Record<string, Array<{ name: string; kcal: number; quantityKind: string }>>;
    }>('diary.getDay', { date: TODAY });
    expect(day.entryCount).toBe(2);
    expect(day.meals.breakfast?.map((entry) => entry.name)).toEqual(['Rolled oats, dry']);
    expect(day.meals.breakfast?.[0]?.kcal).toBeCloseTo(233.4, 6);
    expect(day.meals.lunch?.map((entry) => entry.name)).toEqual(['Greek yogurt']);

    // …and the water card and weight chart read the pushed values
    const water = await query<{ ml: number; entries: unknown[] }>('trackers.waterDay', {
      date: TODAY,
    });
    expect(water.ml).toBe(1750);
    expect(water.entries).toHaveLength(1);
    const weight = await query<{ latest: { kg: number } | null }>('weight.series');
    expect(weight.latest?.kg).toBe(84.2);

    // pushed rows are marked as the phone's, not the web's
    const sources = db.$client
      .prepare('SELECT source FROM diary_entries ORDER BY id')
      .all() as Array<{ source: string }>;
    expect(sources.map((row) => row.source)).toEqual(['device', 'device']);
  });

  // ---- ordered idempotency: the index, not a read-then-write check ----

  it('answers an identical replay as accepted and writes one row per ref', async () => {
    const batch = {
      entries: [
        upsert(),
        upsert({ clientRef: 'ref-yogurt', mealType: 'lunch', name: 'Greek yogurt' }),
      ],
    };

    const first = await push(batch);
    expect(first.accepted).toEqual(['ref-oats', 'ref-yogurt']);
    expect(first.stale).toEqual([]);
    expect(countRows(db, 'diary_entries')).toBe(2);

    // a lost response, the identical batch again: no second row, no user-visible
    // error — every ref comes back accepted
    const second = await push(batch);
    expect(second.accepted).toEqual(['ref-oats', 'ref-yogurt']);
    expect(second.stale).toEqual([]);
    expect(second.rejected).toEqual([]);
    expect(countRows(db, 'diary_entries')).toBe(2);

    // the arbiter is the partial unique index: a second row with a stored ref is
    // refused by SQLite itself, which is what makes two racing pushes safe
    const refs = db.$client
      .prepare('SELECT client_ref FROM diary_entries ORDER BY client_ref')
      .all() as Array<{ client_ref: string }>;
    expect(refs.map((row) => row.client_ref)).toEqual(['ref-oats', 'ref-yogurt']);
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO diary_entries (date, meal_type, quantity_kind, grams, snapshot, kcal, client_ref, created_at, updated_at)
           VALUES ('${TODAY}', 'breakfast', 'grams', 60, '{}', 233, 'ref-oats', unixepoch() * 1000, unixepoch() * 1000)`,
        )
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('replaces a pushed entry in place when a newer clientUpdatedAt arrives', async () => {
    await push({ entries: [upsert()] });
    const id = (db.$client.prepare('SELECT id FROM diary_entries').get() as { id: number }).id;

    const edit = await push({
      entries: [
        upsert({
          clientUpdatedAt: T2,
          grams: 80,
          totals: { ...(upsert().totals as Record<string, number>), kcal: 311.2 },
        }),
      ],
    });

    expect(edit.accepted).toEqual(['ref-oats']);
    expect(edit.stale).toEqual([]);
    expect(countRows(db, 'diary_entries')).toBe(1);
    const row = db.$client
      .prepare('SELECT id, grams, kcal, client_updated_at FROM diary_entries')
      .get() as { id: number; grams: number; kcal: number; client_updated_at: number };
    // the same row, with the phone's newest numbers
    expect(row.id).toBe(id);
    expect(row.grams).toBe(80);
    expect(row.kcal).toBeCloseTo(311.2, 6);
    expect(row.client_updated_at).toBe(T2);
  });

  it('answers an out-of-order replay in stale and leaves the stored row byte-identical', async () => {
    await push({ entries: [upsert({ clientUpdatedAt: T2 })] });
    const before = rows(db, 'diary_entries');

    // an older queued write arrives after a newer one: refused, nothing written
    const late = await push({ entries: [upsert({ clientUpdatedAt: T1, grams: 45 })] });

    expect(late.accepted).toEqual([]);
    expect(late.stale).toEqual(['ref-oats']);
    expect(rows(db, 'diary_entries')).toEqual(before);

    // equal times are not older, so a replay at the same time is accepted
    const replay = await push({ entries: [upsert({ clientUpdatedAt: T2 })] });
    expect(replay.accepted).toEqual(['ref-oats']);
    expect(countRows(db, 'diary_entries')).toBe(1);
  });

  it('answers a delete of an absent ref in deleted — the second delete is not an error', async () => {
    const once = await push({
      entries: [{ clientRef: 'ref-never-logged', op: 'delete', clientUpdatedAt: T1 }],
    });
    expect(once.deleted).toEqual(['ref-never-logged']);

    const again = await push({
      entries: [{ clientRef: 'ref-never-logged', op: 'delete', clientUpdatedAt: T2 }],
    });
    expect(again.deleted).toEqual(['ref-never-logged']);
    expect(again.rejected).toEqual([]);
    expect(countRows(db, 'diary_entries')).toBe(0);
    // this server never held the ref, so there is nothing for a reader to adopt
    expect(countRows(db, 'device_deleted_refs')).toBe(0);
  });

  it('keeps an older upsert from resurrecting a deleted ref, and lets a newer edit back in', async () => {
    await push({ entries: [upsert({ clientUpdatedAt: T1 })] });
    await push({ entries: [{ clientRef: 'ref-oats', op: 'delete', clientUpdatedAt: T2 }] });
    expect(countRows(db, 'diary_entries')).toBe(0);

    // a retry of the pre-delete batch must not re-create the row
    const late = await push({ entries: [upsert({ clientUpdatedAt: T1 })] });
    expect(late.stale).toEqual(['ref-oats']);
    expect(countRows(db, 'diary_entries')).toBe(0);

    // a write newer than the delete is a real reappearance
    const later = await push({ entries: [upsert({ clientUpdatedAt: T3 })] });
    expect(later.accepted).toEqual(['ref-oats']);
    expect(countRows(db, 'diary_entries')).toBe(1);
  });

  // ---- one bad entry rejects nothing else ----

  it('rejects the entries with grams: 0 and commits the valid ones in the same batch', async () => {
    const result = await push({
      entries: [
        upsert(),
        upsert({ clientRef: 'ref-empty', grams: 0 }),
        upsert({ clientRef: 'ref-yogurt', mealType: 'lunch', name: 'Greek yogurt' }),
        upsert({ clientRef: 'ref-toast', mealType: 'dinner', name: 'Toast' }),
      ],
    });

    expect(result.accepted).toEqual(['ref-oats', 'ref-yogurt', 'ref-toast']);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.clientRef).toBe('ref-empty');
    expect(result.rejected[0]?.reason).toContain('grams');
    expect(countRows(db, 'diary_entries')).toBe(3);
  });

  it('refuses a batch whose entry carries no clientRef at all — nothing could be reported by ref', async () => {
    const { clientRef: _dropped, ...noRef } = upsert();
    const res = await app.request('/trpc/device.push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entries: [upsert({ clientRef: 'ref-ok' }), noRef] }),
    });
    expect(res.status).toBe(400);
    // and the good entry in that batch was not written: validation precedes writes
    expect(countRows(db, 'diary_entries')).toBe(0);
  });

  // ---- the totals are the phone's numbers, and stay that way ----

  it('stores the pushed totals and keeps them when this server’s catalogue changes', async () => {
    db.$client
      .prepare(
        `INSERT INTO foods (source, source_ref, name, provenance, nutrient_count, kcal, protein_g, carbs_g, fat_g, micros, portions, search_text, created_at, updated_at)
         VALUES ('usda', '1100000', 'Oats, from the catalogue', 'lab', 3, 389, 16.9, 66.3, 6.9, '{}', '[]', '', unixepoch() * 1000, unixepoch() * 1000)`,
      )
      .run();

    await push({ entries: [upsert()] });

    const read = async () => {
      const day = await query<{
        meals: Record<
          string,
          Array<{ name: string; kcal: number; proteinG: number; foodId: number | null }>
        >;
      }>('diary.getDay', { date: TODAY });
      return day.meals.breakfast?.[0];
    };

    const before = await read();
    expect(before?.name).toBe('Rolled oats, dry');
    expect(before?.kcal).toBeCloseTo(233.4, 6);
    expect(before?.proteinG).toBeCloseTo(8.6, 6);
    // the entry is never linked to the server's own food row
    expect(before?.foodId).toBeNull();

    // the phone's 233.4 kcal is what the row holds, not 389 × 0.6 recomputed
    // from the catalogue — so a catalogue rebuild cannot move it
    db.$client.prepare("UPDATE foods SET kcal = 999, name = 'Oats, edited'").run();
    const after = await read();
    expect(after).toEqual(before);

    // the micros the phone sent survive too, stored per-100g so the diary's own
    // quantity math reproduces them exactly
    const row = db.$client.prepare('SELECT snapshot FROM diary_entries LIMIT 1').get() as {
      snapshot: string;
    };
    const snapshot = JSON.parse(row.snapshot) as {
      micros: Record<string, { value: number }>;
      per100g: { kcal: number } | null;
    };
    expect(snapshot.micros.potassium_mg?.value).toBeCloseTo(220 * (100 / 60), 6);
    expect(snapshot.per100g?.kcal).toBeCloseTo(233.4 * (100 / 60), 6);

    // and `days` hands the whole-portion totals back exactly as they were sent
    const readBack = await days({ from: TODAY, to: TODAY });
    const entry = readBack.days[0]?.entries[0];
    expect(entry?.clientRef).toBe('ref-oats');
    expect(entry?.totals.kcal).toBeCloseTo(233.4, 6);
    expect(entry?.totals.proteinG).toBeCloseTo(8.6, 6);
    expect(entry?.totals.fiberG).toBeCloseTo(6.1, 6);
    expect(entry?.totals.micros?.potassium_mg?.value).toBeCloseTo(220, 6);
  });

  // ---- day totals, not deltas ----

  it('replaces the day’s water total on replay instead of stacking pours', async () => {
    await push({ water: [{ date: TODAY, ml: 1750, clientUpdatedAt: T1 }] });
    await push({ water: [{ date: TODAY, ml: 1750, clientUpdatedAt: T1 }] });
    const replay = await query<{ ml: number; entries: unknown[] }>('trackers.waterDay', {
      date: TODAY,
    });
    expect(replay.ml).toBe(1750);
    expect(replay.entries).toHaveLength(1);

    // a later, larger total replaces it — the phone keeps one row per day
    await push({ water: [{ date: TODAY, ml: 2100, clientUpdatedAt: T2 }] });
    const replaced = await query<{ ml: number; entries: unknown[] }>('trackers.waterDay', {
      date: TODAY,
    });
    expect(replaced.ml).toBe(2100);
    expect(replaced.entries).toHaveLength(1);
    expect(countRows(db, 'water_entries')).toBe(1);

    // …and another day is its own row
    await push({ water: [{ date: YESTERDAY, ml: 900, clientUpdatedAt: T1 }] });
    expect(countRows(db, 'water_entries')).toBe(2);
  });

  it('answers an older water total in stale and leaves the day alone', async () => {
    await push({ water: [{ date: TODAY, ml: 2100, clientUpdatedAt: T2 }] });
    const late = await push({ water: [{ date: TODAY, ml: 900, clientUpdatedAt: T0 }] });

    expect(late.stale).toEqual([TODAY]);
    expect(late.water).toEqual([]);
    const water = await query<{ ml: number }>('trackers.waterDay', { date: TODAY });
    expect(water.ml).toBe(2100);
    expect(countRows(db, 'water_entries')).toBe(1);
  });

  it('upserts one weigh-in per day, honouring the same ordering', async () => {
    await push({ weights: [{ date: TODAY, kg: 84.2, clientUpdatedAt: T1 }] });
    await push({ weights: [{ date: TODAY, kg: 83.9, clientUpdatedAt: T2 }] });

    expect(countRows(db, 'weight_entries')).toBe(1);
    const row = db.$client.prepare('SELECT kg FROM weight_entries').get() as { kg: number };
    expect(row.kg).toBe(83.9);

    // an older weigh-in is refused, so a replay cannot undo the newer one
    const late = await push({ weights: [{ date: TODAY, kg: 90, clientUpdatedAt: T0 }] });
    expect(late.stale).toEqual([TODAY]);
    expect(late.weights).toEqual([]);
    const after = db.$client.prepare('SELECT kg FROM weight_entries').get() as { kg: number };
    expect(after.kg).toBe(83.9);
  });

  // ---- atomicity ----

  it('stores nothing when the batch cannot commit', async () => {
    // a real commit failure, no test seam: the water table vanishes underneath
    // the transaction, so the water write throws after the entry insert and the
    // whole batch rolls back
    db.$client.exec('ALTER TABLE water_entries RENAME TO water_entries_gone');
    try {
      const res = await app.request('/trpc/device.push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          entries: [upsert()],
          water: [{ date: TODAY, ml: 1750, clientUpdatedAt: T1 }],
          weights: [{ date: TODAY, kg: 84.2, clientUpdatedAt: T1 }],
        }),
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: { message: string } };
      expect(body.error.message).toContain('did not commit');
    } finally {
      db.$client.exec('ALTER TABLE water_entries_gone RENAME TO water_entries');
    }

    // an error, never a partial accepted list: nothing landed
    expect(countRows(db, 'diary_entries')).toBe(0);
    expect(countRows(db, 'weight_entries')).toBe(0);
  });

  // ---- days: the reconcile read ----

  it('returns ref-keyed entries with their change time, and keys a row this server logs now', async () => {
    await push({ entries: [upsert({ clientUpdatedAt: T1 })] });
    // a row this server logs *now* is ref-at-write (tasks.md §1b): the phone
    // pulls it on the ordinary sync instead of waiting for a migration
    const logged = await mutate<{ id: number }>('diary.logQuickAdd', {
      date: TODAY,
      mealType: 'lunch',
      name: 'Leftover pizza',
      kcal: 640,
    });
    const stored = db.$client
      .prepare('SELECT client_ref, created_at FROM diary_entries WHERE id = ?')
      .get(logged.id) as { client_ref: string; created_at: number };
    expect(stored.client_ref).toBe(`hf:${logged.id}:${stored.created_at}`);

    const read = await days({ from: YESTERDAY, to: TODAY });
    expect(read.serverDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // every day asked for, in order
    expect(read.days.map((day) => day.date)).toEqual([YESTERDAY, TODAY]);
    expect(read.days[0]).toEqual({
      date: YESTERDAY,
      entries: [],
      deleted: [],
      waterMl: null,
      weightKg: null,
    });
    expect(read.days[1]?.entries.map((entry) => entry.clientRef).sort()).toEqual(
      ['ref-oats', stored.client_ref].sort(),
    );
    const pushed = read.days[1]?.entries.find((entry) => entry.clientRef === 'ref-oats');
    expect(pushed?.updatedAt).toBe(T1);
    expect(pushed?.mealType).toBe('breakfast');
  });

  it('writes nothing, and two reads of the same window are identical', async () => {
    await push({
      entries: [upsert()],
      water: [{ date: TODAY, ml: 1750, clientUpdatedAt: T1 }],
      weights: [{ date: TODAY, kg: 84.2, clientUpdatedAt: T1 }],
    });
    const before = ['diary_entries', 'water_entries', 'weight_entries', 'device_deleted_refs'].map(
      (table) => rows(db, table),
    );

    const first = await days({ from: LAST_WEEK, to: TODAY });
    const second = await days({ from: LAST_WEEK, to: TODAY });

    expect(first).toEqual(second);
    expect(
      ['diary_entries', 'water_entries', 'weight_entries', 'device_deleted_refs'].map((table) =>
        rows(db, table),
      ),
    ).toEqual(before);
  });

  it('reports a ref deleted since it was pushed, plus the day’s water and weigh-in', async () => {
    await push({ entries: [upsert(), upsert({ clientRef: 'ref-yogurt', name: 'Greek yogurt' })] });
    await push({
      entries: [{ clientRef: 'ref-yogurt', op: 'delete', clientUpdatedAt: T2 }],
      water: [{ date: TODAY, ml: 1750, clientUpdatedAt: T1 }],
      weights: [{ date: TODAY, kg: 84.2, clientUpdatedAt: T1 }],
    });

    const read = await days({ from: TODAY, to: TODAY });
    const day = read.days[0];
    expect(day?.entries.map((entry) => entry.clientRef)).toEqual(['ref-oats']);
    expect(day?.deleted).toEqual(['ref-yogurt']);
    expect(day?.waterMl).toBe(1750);
    expect(day?.weightKg).toBe(84.2);
  });

  it('propagates a row deleted in the web UI, so a phone that still holds it can drop it', async () => {
    const pushed = await push({ entries: [upsert()] });
    expect(pushed.accepted).toEqual(['ref-oats']);
    const id = (db.$client.prepare('SELECT id FROM diary_entries').get() as { id: number }).id;

    // the owner deletes the row on the web
    await mutate<unknown>('diary.deleteEntry', { id });

    const read = await days({ from: TODAY, to: TODAY });
    expect(read.days[0]?.entries).toEqual([]);
    expect(read.days[0]?.deleted).toEqual(['ref-oats']);
    // …and a web-only row leaves no tombstone: nothing to reconcile by ref
    expect(countRows(db, 'device_deleted_refs')).toBe(1);
  });

  it('refuses a window longer than 31 days, and a reversed one', async () => {
    const tooLong = await app.request(
      `/trpc/device.days?input=${encodeURIComponent(
        JSON.stringify({ from: '2026-11-01', to: '2026-12-11' }),
      )}`,
    );
    expect(tooLong.status).toBe(400);

    const reversed = await app.request(
      `/trpc/device.days?input=${encodeURIComponent(
        JSON.stringify({ from: TODAY, to: YESTERDAY }),
      )}`,
    );
    expect(reversed.status).toBe(400);

    // exactly 31 days is inside the contract
    const widest = await days({ from: '2026-11-11', to: TODAY });
    expect(widest.days).toHaveLength(31);
  });

  // ---- ref at write (tasks.md §1b) ----
  //
  // A backfill alone fixes yesterday and leaves today invisible. Every write
  // path this server owns must key its row in the same transaction as the
  // insert, so the phone's ordinary pull sees what was logged a minute ago.

  it('keys logFood, logQuickAdd, copyMeal and copyDay rows as they are written', async () => {
    const food = await createCustomFood(db, {
      name: 'Chicken breast',
      brand: null,
      per100g: { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 },
      portions: [],
    });

    const logged = await mutate<{ id: number }>('diary.logFood', {
      date: TODAY,
      mealType: 'breakfast',
      foodId: food.id,
      quantity: { kind: 'grams', grams: 150 },
    });
    const quick = await mutate<{ id: number }>('diary.logQuickAdd', {
      date: TODAY,
      mealType: 'lunch',
      name: 'Restaurant ramen',
      kcal: 650,
      proteinG: 25,
    });
    // the copy paths create rows too: they must not leave a NULL behind
    const copiedDay = await mutate<{ copied: number }>('diary.copyDay', {
      fromDate: TODAY,
      toDate: YESTERDAY,
    });
    const copiedMeal = await mutate<{ copied: number }>('diary.copyMeal', {
      fromDate: TODAY,
      toDate: YESTERDAY,
      mealType: 'breakfast',
    });
    expect(copiedDay.copied).toBe(2);
    expect(copiedMeal.copied).toBe(1);

    // every row this server wrote carries hf:<id>:<created_at> — deterministic
    // in the row's own identity, and no two rows can share one
    const stored = db.$client
      .prepare('SELECT id, created_at, client_ref FROM diary_entries ORDER BY id')
      .all() as Array<{ id: number; created_at: number; client_ref: string | null }>;
    expect(stored).toHaveLength(5);
    for (const row of stored) expect(row.client_ref).toBe(`hf:${row.id}:${row.created_at}`);
    expect(new Set(stored.map((row) => row.client_ref)).size).toBe(5);

    // …and the pull returns them: yesterday's copy and today's originals
    const read = await days({ from: YESTERDAY, to: TODAY });
    const yesterday = read.days[0];
    const today = read.days[1];
    expect(yesterday?.entries).toHaveLength(3);
    expect(today?.entries).toHaveLength(2);
    const refOf = (id: number) => stored.find((row) => row.id === id)?.client_ref;
    expect(today?.entries.map((entry) => entry.clientRef).sort()).toEqual(
      [refOf(logged.id), refOf(quick.id)].sort(),
    );
    const chicken = today?.entries.find((entry) => entry.clientRef === refOf(logged.id));
    expect(chicken).toMatchObject({
      name: 'Chicken breast',
      grams: 150,
      mealType: 'breakfast',
      // 165 kcal/100 g × 150 g — the totals the web row always carried
      totals: { kcal: 247.5 },
    });
    // the copy of that row is its own row with its own ref
    const copied = yesterday?.entries.find((entry) => entry.name === 'Chicken breast');
    expect(copied?.clientRef).toMatch(/^hf:\d+:\d+$/);
    expect(copied?.clientRef).not.toBe(refOf(logged.id));
  });

  it('a custom food logged in grams carries its micros into device.days', async () => {
    const food = await createCustomFood(db, {
      name: "Mo' Bettahs Pulehu Chicken, 4 oz",
      brand: null,
      per100g: { kcal: 150, proteinG: 26, carbsG: 0, fatG: 6, fiberG: 0 },
      portions: [],
      micros: {
        sodium: { name: 'Sodium, Na', unit: 'mg', value: 400 },
        potassium: { name: 'Potassium, K', unit: 'mg', value: 300 },
        cholesterol: { name: 'Cholesterol', unit: 'mg', value: 55 },
      },
    });
    expect(food.nutrientCount).toBe(8);

    await mutate<unknown>('diary.logFood', {
      date: TODAY,
      mealType: 'dinner',
      foodId: food.id,
      quantity: { kind: 'grams', grams: 150 },
    });

    const read = await days({ from: TODAY, to: TODAY });
    const entry = read.days[0]?.entries[0];
    expect(entry).toMatchObject({
      name: "Mo' Bettahs Pulehu Chicken, 4 oz",
      grams: 150,
      quantityKind: 'grams',
      mealType: 'dinner',
    });
    // per-100 g × 150 g: 400 → 600, 300 → 450, 55 → 82.5
    expect(entry?.totals.micros?.sodium?.value).toBeCloseTo(600, 6);
    expect(entry?.totals.micros?.potassium?.value).toBeCloseTo(450, 6);
    expect(entry?.totals.micros?.cholesterol?.value).toBeCloseTo(82.5, 6);
  });

  it('a custom food without micros still logs and reads back an empty vector', async () => {
    const food = await createCustomFood(db, {
      name: 'Plain toast',
      brand: null,
      per100g: { kcal: 270, proteinG: 9, carbsG: 49, fatG: 3.2 },
      portions: [],
    });
    expect(food.nutrientCount).toBe(4);
    expect(food.micros).toEqual({});

    await mutate<unknown>('diary.logFood', {
      date: TODAY,
      mealType: 'breakfast',
      foodId: food.id,
      quantity: { kind: 'grams', grams: 50 },
    });
    const read = await days({ from: TODAY, to: TODAY });
    const entry = read.days[0]?.entries[0];
    expect(entry?.quantityKind).toBe('grams');
    expect(entry?.totals.micros).toEqual({});
    // 270 kcal/100 g × 50 g — unchanged from before the vector existed
    expect(entry?.totals.kcal).toBeCloseTo(135, 6);
  });

  // ---- state ----

  it('returns null targets and no plan when nothing is active', async () => {
    const state = await query<{
      serverDate: string;
      targets: Record<string, number | null> | null;
      plan: unknown;
      waterGoalMl: number;
      weightKg: number | null;
    }>('device.state');

    expect(state.serverDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(state.targets).toBeNull();
    expect(state.plan).toBeNull();
    expect(state.waterGoalMl).toBe(2500);
    expect(state.weightKg).toBeNull();
  });

  it('reports the active plan’s targets, the water goal and the latest weigh-in', async () => {
    await push({
      weights: [
        { date: YESTERDAY, kg: 84.4, clientUpdatedAt: T1 },
        { date: TODAY, kg: 84.2, clientUpdatedAt: T1 },
      ],
    });
    await setWaterConfig(db, { goalMl: 3000 });
    await pushNutritionPlan(
      db,
      {
        name: 'Week 3 cut',
        weekStart: TODAY,
        targets: { kcal: 2100, proteinG: 160, carbsG: 190, fatG: 70 },
        perDay: {},
        rationale: 'owner-approved cut',
      },
      'manual',
    );

    const state = await query<{
      targets: Record<string, number | null> | null;
      plan: { name: string; weekStart: string } | null;
      waterGoalMl: number;
      weightKg: number | null;
    }>('device.state');

    expect(state.targets).toEqual({
      kcal: 2100,
      proteinG: 160,
      carbsG: 190,
      fatG: 70,
      // the wire carries it; this server keeps no net-carb ceiling
      netCarbCeilingG: null,
    });
    expect(state.plan).toEqual({ name: 'Week 3 cut', weekStart: TODAY });
    expect(state.waterGoalMl).toBe(3000);
    expect(state.weightKg).toBe(84.2);
  });

  // ---- the optional bearer token ----

  describe('LIGHTFARE_SYNC_TOKEN', () => {
    const token = 'a-shared-secret';
    let guarded: Hono;

    beforeEach(() => {
      guarded = newApp({ syncToken: token });
    });

    it('answers 401 without the header — and writes nothing', async () => {
      const res = await guarded.request('/trpc/device.push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entries: [upsert()] }),
      });
      expect(res.status).toBe(401);
      expect(countRows(db, 'diary_entries')).toBe(0);

      // every device.* procedure, not just push
      const hello = await guarded.request('/trpc/device.handshake');
      expect(hello.status).toBe(401);
      const state = await guarded.request('/trpc/device.state');
      expect(state.status).toBe(401);
      const range = await guarded.request(
        `/trpc/device.days?input=${encodeURIComponent(JSON.stringify({ from: TODAY, to: TODAY }))}`,
      );
      expect(range.status).toBe(401);

      // a wrong token is as good as none
      const wrong = await guarded.request('/trpc/device.handshake', {
        headers: { authorization: 'Bearer not-the-token' },
      });
      expect(wrong.status).toBe(401);
    });

    it('accepts the header, and leaves every other procedure alone', async () => {
      const auth = { authorization: `Bearer ${token}` };
      const hello = await query<{ protocol: number }>('device.handshake', undefined, auth, guarded);
      expect(hello.protocol).toBe(1);

      const pushed = await mutate<PushResult>(
        'device.push',
        { entries: [upsert()] },
        auth,
        guarded,
      );
      expect(pushed.accepted).toEqual(['ref-oats']);

      const read = await days({ from: TODAY, to: TODAY }, auth, guarded);
      expect(read.days[0]?.entries[0]?.clientRef).toBe('ref-oats');

      // …and the web's own procedures need no token on the same server
      const day = await query<{ entryCount: number }>('diary.getDay', { date: TODAY }, {}, guarded);
      expect(day.entryCount).toBe(1);
    });

    it('accepts unauthenticated calls when no token is configured', async () => {
      const pushed = await push({ entries: [upsert()] });
      expect(pushed.accepted).toEqual(['ref-oats']);
    });
  });

  // ---- LIGHTFARE_PROFILE=nutrition ----

  describe('LIGHTFARE_PROFILE=nutrition', () => {
    let nutrition: Hono;

    beforeEach(() => {
      nutrition = newApp({ profile: 'nutrition' });
    });

    it('mounts only foods/diary/trackers/weight/plans/coverage/device (plus health)', async () => {
      // the mounted half answers
      expect(
        (await query<{ protocol: number }>('device.handshake', undefined, {}, nutrition)).protocol,
      ).toBe(1);
      expect(
        (await query<{ entryCount: number }>('diary.getDay', { date: TODAY }, {}, nutrition))
          .entryCount,
      ).toBe(0);
      expect((await query<{ status: string }>('health', undefined, {}, nutrition)).status).toBe(
        'ok',
      );
      expect(
        await query<unknown>('trackers.waterDay', { date: TODAY }, {}, nutrition),
      ).toBeTruthy();
      expect(await query<unknown>('weight.series', undefined, {}, nutrition)).toBeTruthy();
      expect(await query<{ plan: unknown }>('plans.active', undefined, {}, nutrition)).toBeTruthy();
      expect(await query<unknown>('coverage.week', undefined, {}, nutrition)).toBeTruthy();
      expect(await query<unknown>('foods.recents', {}, {}, nutrition)).toBeTruthy();
      expect((await days({ from: TODAY, to: TODAY }, {}, nutrition)).days).toHaveLength(1);

      // the unasked-for half is absent, not merely hidden
      for (const path of [
        'workouts.active',
        'progress.list',
        'recipes.list',
        'equipment.list',
        'settings.getGoals',
        'data.export',
        'weekly.summary',
      ]) {
        const res = await nutrition.request(`/trpc/${path}`);
        expect(res.status, `${path} should not be mounted`).toBe(404);
      }
    });

    it('serves no MCP endpoint in that profile', async () => {
      const nutritionMcp = await nutrition.request('/mcp', { method: 'POST' });
      expect(nutritionMcp.status).toBe(404);
      // (the full surface mounts it; the handler itself answers, not 404)
      const fullMcp = await app.request('/mcp', { method: 'POST' });
      expect(fullMcp.status).not.toBe(404);
    });
  });
});

// ---- the backfilled history (migration 0010) -------------------------------
//
// The card's own proof, against the shapes the web and MCP really write: a
// file database at `user_version 9` holding a day of server-logged rows plus one
// device row, migrated to 10 by the shipped folder, then read back through
// `device.days` — and a push on a backfilled ref landing on the same row.

const HISTORY_DAY = '2026-12-07';
/** the phone's own ref for the one row it pushed, before the backfill ran */
const DEVICE_REF = 'lf:1:1765468700000';
const DEVICE_TIME = 1_765_468_700_000;

/** A folder holding migrations 0000..`last` — a database's state before the rest shipped. */
function migrationsThrough(tmp: string, last: string): string {
  const dir = join(tmp, `through-${last}`);
  mkdirSync(join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ tag: string }>;
  };
  const end = journal.entries.findIndex((entry) => entry.tag === last);
  if (end === -1) throw new Error(`no migration tagged ${last}`);
  journal.entries = journal.entries.slice(0, end + 1);
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal, null, 2));
  for (const entry of journal.entries) {
    copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(dir, `${entry.tag}.sql`));
  }
  return dir;
}

describe('backfilled history: a user_version 9 database, upgraded and pulled', () => {
  let tmp: string;
  let db: Db;
  let app: Hono;
  /** the three rows this server logged itself, with the identity 0010 builds the ref from */
  let logged: Array<{ id: number; name: string; grams: number | null; createdAt: number }>;

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'healthforge-history-'));
    db = createDb(join(tmp, 'history.db'));
    // the field state this card is about: sync shipped, nothing backfilled yet
    migrateDb(db, migrationsThrough(tmp, '0009_device_sync'));
    expect(db.$client.pragma('user_version', { simple: true })).toBe(9);

    // a catalogue row, then three entries exactly as the pre-ref-at-write code
    // left them: snapshot and totals stored, `client_ref` NULL. This is the
    // field state 0010 exists to repair — a row logged by today's code already
    // carries a ref (that is tasks.md §1b, proven separately below).
    db.$client
      .prepare(
        `INSERT INTO foods (source, provenance, name, nutrient_count, kcal, protein_g, carbs_g, fat_g, fiber_g, sugar_g, sodium_mg, search_text, created_at, updated_at)
         VALUES ('user', 'user', 'Rolled oats, dry', 7, 389, 16.9, 66.3, 6.9, 10.6, 1, 2, '', unixepoch() * 1000, unixepoch() * 1000)`,
      )
      .run();
    const seedLegacy = (input: {
      meal: string;
      name: string;
      grams: number | null;
      per100g: Record<string, number> | null;
      totals: { kcal: number; proteinG: number; carbsG: number; fatG: number };
      createdAt: number;
    }): void => {
      const snapshot = {
        name: input.name,
        brand: null,
        provenance: 'user',
        nutrientCount: 7,
        per100g: input.per100g,
        micros: {},
        capturedAt: new Date(input.createdAt).toISOString(),
      };
      db.$client
        .prepare(
          `INSERT INTO diary_entries (date, meal_type, food_id, quantity_kind, grams, portion_name, snapshot, kcal, protein_g, carbs_g, fat_g, fiber_g, sugar_g, sodium_mg, source, created_at, updated_at)
           VALUES (?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, 0, 0, 0, 'web', ?, ?)`,
        )
        .run(
          HISTORY_DAY,
          input.meal,
          input.grams === null ? 'quick' : 'grams',
          input.grams,
          JSON.stringify(snapshot),
          input.totals.kcal,
          input.totals.proteinG,
          input.totals.carbsG,
          input.totals.fatG,
          input.createdAt,
          input.createdAt,
        );
    };
    const oats = { kcal: 389, proteinG: 16.9, carbsG: 66.3, fatG: 6.9 };
    seedLegacy({
      meal: 'breakfast',
      name: 'Rolled oats, dry',
      grams: 60,
      per100g: oats,
      totals: { kcal: 233.4, proteinG: 10.14, carbsG: 39.78, fatG: 4.14 },
      createdAt: 1765000000000,
    });
    seedLegacy({
      meal: 'lunch',
      name: 'Rolled oats, dry',
      grams: 100,
      per100g: oats,
      totals: { kcal: 389, proteinG: 16.9, carbsG: 66.3, fatG: 6.9 },
      createdAt: 1765000000001,
    });
    seedLegacy({
      meal: 'dinner',
      name: 'Leftover pizza',
      grams: null,
      per100g: null,
      totals: { kcal: 640, proteinG: 28, carbsG: 72, fatG: 26 },
      createdAt: 1765000900000,
    });
    // …and one row the phone pushed before the upgrade: it already has a ref
    pushBatch(db, {
      entries: [
        {
          clientRef: DEVICE_REF,
          op: 'upsert',
          clientUpdatedAt: DEVICE_TIME,
          date: HISTORY_DAY,
          mealType: 'snack',
          name: 'Skyr',
          grams: 150,
          quantityKind: 'grams',
          portionName: null,
          totals: { kcal: 96, proteinG: 16, carbsG: 4, fatG: 0.3 },
        },
      ],
      water: [],
      weights: [],
    });

    logged = db.$client
      .prepare(
        'SELECT id, created_at, grams, snapshot FROM diary_entries WHERE client_ref IS NULL ORDER BY id',
      )
      .all()
      .map((row) => {
        const { id, created_at, grams, snapshot } = row as {
          id: number;
          created_at: number;
          grams: number | null;
          snapshot: string;
        };
        return {
          id,
          createdAt: created_at,
          grams,
          name: (JSON.parse(snapshot) as { name: string }).name,
        };
      });
    expect(logged).toHaveLength(3);
    // nothing is addressable yet — this is the bug the card fixes
    expect(
      db.$client.prepare('SELECT client_ref FROM diary_entries WHERE client_ref IS NOT NULL').all(),
    ).toHaveLength(1);

    // the boot path of a real install: same database, the shipped folder
    migrateDb(db, MIGRATIONS);
    expect(db.$client.pragma('user_version', { simple: true })).toBe(14);
    app = buildApp(db, { foodApi: offlineFoodApi(), syncToken: null, profile: '' });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  async function readDay(): Promise<DaysResult> {
    const qs = `?input=${encodeURIComponent(JSON.stringify({ from: HISTORY_DAY, to: HISTORY_DAY }))}`;
    const res = await app.request(`/trpc/device.days${qs}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { data: DaysResult } };
    return body.result.data;
  }

  it('every web row gains hf:<id>:<created_at>, and the day comes back with meals, grams and totals', async () => {
    const read = await readDay();
    // the response is a valid contract payload, not just the right numbers
    expect(DeviceDaysSchema.safeParse(read).success).toBe(true);

    const day = read.days[0];
    if (day === undefined) throw new Error('no day returned');
    expect(day.date).toBe(HISTORY_DAY);
    // three rows logged here plus the one the phone pushed: all four, distinct
    expect(day.entries).toHaveLength(4);
    const refs = day.entries.map((entry) => entry.clientRef);
    expect(new Set(refs).size).toBe(4);

    // each backfilled ref is exactly the deterministic string 0010 computes
    for (const row of logged) {
      expect(refs).toContain(`hf:${row.id}:${row.createdAt}`);
    }
    // …and the phone's own ref was never rewritten
    expect(refs).toContain(DEVICE_REF);

    const oats = day.entries.find(
      (entry) => entry.clientRef === `hf:${logged[0]?.id}:${logged[0]?.createdAt}`,
    );
    expect(oats).toMatchObject({
      name: 'Rolled oats, dry',
      grams: 60,
      mealType: 'breakfast',
      quantityKind: 'grams',
      // 389 kcal/100 g × 60 g — the totals the web row always carried
      totals: { kcal: 233.4, proteinG: 10.14, carbsG: 39.78, fatG: 4.14 },
    });

    const pizza = day.entries.find((entry) => entry.name === 'Leftover pizza');
    expect(pizza).toMatchObject({
      // a quick add has no grams: the read says so instead of inventing a quantity
      grams: null,
      quantityKind: 'quick',
      mealType: 'dinner',
      totals: { kcal: 640, proteinG: 28, carbsG: 72, fatG: 26 },
    });

    const skyr = day.entries.find((entry) => entry.clientRef === DEVICE_REF);
    expect(skyr).toMatchObject({ name: 'Skyr', grams: 150, updatedAt: DEVICE_TIME });
  });

  it('adopting-then-editing: a push on a backfilled ref updates that row in place', async () => {
    const read = await readDay();
    const adopted = read.days[0]?.entries[0];
    if (adopted === undefined) throw new Error('no entry to adopt');
    const ref = adopted.clientRef;
    expect(ref).toMatch(/^hf:\d+:\d+$/);
    const rowsBefore = countRows(db, 'diary_entries');

    const edited = await (async () => {
      const res = await app.request('/trpc/device.push', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          entries: [
            {
              clientRef: ref,
              op: 'upsert',
              clientUpdatedAt: T2,
              date: HISTORY_DAY,
              mealType: 'breakfast',
              name: adopted.name,
              grams: 90,
              quantityKind: 'grams',
              portionName: null,
              totals: { kcal: 350.1, proteinG: 15.21, carbsG: 59.67, fatG: 6.21 },
            },
          ],
        }),
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { result: { data: PushResult } }).result.data;
    })();
    // the upsert landed on the existing row: nothing was created
    expect(edited).toEqual({
      accepted: [ref],
      stale: [],
      deleted: [],
      water: [],
      weights: [],
      rejected: [],
    });
    expect(countRows(db, 'diary_entries')).toBe(rowsBefore);

    const reread = await readDay();
    const day = reread.days[0];
    expect(day?.entries).toHaveLength(4);
    const updated = day?.entries.find((entry) => entry.clientRef === ref);
    expect(updated).toMatchObject({ grams: 90, totals: { kcal: 350.1 }, updatedAt: T2 });

    // …and the ordering rule holds for an adopted row too: its stored phone time
    // is the one this push just wrote, so an older write is `stale`
    const res = await app.request('/trpc/device.push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        entries: [
          {
            clientRef: ref,
            op: 'upsert',
            clientUpdatedAt: T1,
            date: HISTORY_DAY,
            mealType: 'breakfast',
            name: adopted.name,
            grams: 60,
            quantityKind: 'grams',
            portionName: null,
            totals: { kcal: 233.4, proteinG: 10.14, carbsG: 39.78, fatG: 4.14 },
          },
        ],
      }),
    });
    const stale = ((await res.json()) as { result: { data: PushResult } }).result.data;
    expect(stale.stale).toEqual([ref]);
    expect(stale.accepted).toEqual([]);
    expect(
      (
        db.$client.prepare('SELECT grams FROM diary_entries WHERE client_ref = ?').get(ref) as {
          grams: number;
        }
      ).grams,
    ).toBe(90);
  });
});

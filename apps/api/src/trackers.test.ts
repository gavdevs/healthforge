// P6 small trackers (FR-6/FR-7): service + tRPC tests with hand-checked
// expectations — the weekly roll-ups (AC5's math), the day status additions
// (AC2), and the fast lifecycle's honest edges. The MCP halves (log_water,
// log_fast over the wire) live in mcp.test.ts.

import { addDays, dateKeyToLocalMs, todayKey } from '@healthforge/shared/utils';
import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';
import { createDb, type Db, migrateDb } from './db/client';
import { setWaterConfig } from './features/settings/service';
import {
  deleteFast,
  endFast,
  fastingWeekRollup,
  listFasts,
  startFast,
  updateFast,
  waterWeekRollup,
} from './features/trackers/service';
import { dayStatus, weeklySummary } from './features/weekly/service';

const MIGRATIONS = new URL('./db/migrations', import.meta.url).pathname;

const TODAY = todayKey();

describe('P6 small trackers', () => {
  let db: Db;
  let app: Hono;

  beforeEach(async () => {
    db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    app = buildApp(db);
  });

  // ---- tRPC plumbing (the dashboard's surface) ----

  async function trpcQuery<T>(path: string, input?: unknown): Promise<T> {
    const qs = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = await app.request(`/trpc/${path}${qs}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { data: T } };
    return body.result.data;
  }

  async function trpcMutate<T>(path: string, input: unknown): Promise<T> {
    const res = await app.request(`/trpc/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const errBody = (await res.json()) as { error?: { message?: string } };
      throw new Error(
        `tRPC ${path} failed (${res.status}): ${errBody.error?.message ?? 'unknown'}`,
      );
    }
    const body = (await res.json()) as { result: { data: T } };
    return body.result.data;
  }

  it('water: one-tap log over tRPC, goal from settings, delete removes exactly the row', async () => {
    const logged = await trpcMutate<{ id: number; ml: number }>('trackers.waterLog', {
      date: TODAY,
      ml: 500,
    });
    expect(logged.ml).toBe(500);

    await trpcMutate('trackers.waterLog', { date: TODAY, ml: 250 });

    const day = await trpcQuery<{ ml: number; goalMl: number; entries: unknown[] }>(
      'trackers.waterDay',
      { date: TODAY },
    );
    expect(day.ml).toBe(750);
    expect(day.goalMl).toBe(2_500); // the code default
    expect(day.entries).toHaveLength(2);

    // the goal bar follows the settings goal
    await trpcMutate('trackers.waterSetGoal', { goalMl: 3_000 });
    const afterGoal = await trpcQuery<{ goalMl: number }>('trackers.waterDay', { date: TODAY });
    expect(afterGoal.goalMl).toBe(3_000);

    await trpcMutate('trackers.waterDelete', { id: logged.id });
    const afterDelete = await trpcQuery<{ ml: number; entries: unknown[] }>('trackers.waterDay', {
      date: TODAY,
    });
    expect(afterDelete.ml).toBe(250);
    expect(afterDelete.entries).toHaveLength(1);
  });

  it('water history zero-fills the window (FR-7 per-day history)', async () => {
    await trpcMutate('trackers.waterLog', { date: TODAY, ml: 1_000 });
    await trpcMutate('trackers.waterLog', { date: addDays(TODAY, -1), ml: 1_500 });
    const history = await trpcQuery<Array<{ date: string; ml: number }>>('trackers.waterHistory', {
      days: 7,
    });
    expect(history).toHaveLength(7);
    expect(history.at(-1)).toEqual({ date: TODAY, ml: 1_000 });
    expect(history.at(-2)).toEqual({ date: addDays(TODAY, -1), ml: 1_500 });
    expect(history[0]?.ml).toBe(0); // the zero-filled days
  });

  it('the water week roll-up is the hand-checked average (AC5 math)', async () => {
    // 1,000 + 1,500 + 2,000 = 4,500 ml over a 7-day window → avg 642.86 ml/day
    await trpcMutate('trackers.waterLog', { date: TODAY, ml: 1_000 });
    await trpcMutate('trackers.waterLog', { date: addDays(TODAY, -1), ml: 1_500 });
    await trpcMutate('trackers.waterLog', { date: addDays(TODAY, -3), ml: 2_000 });

    const start = addDays(TODAY, -6);
    const rollup = await waterWeekRollup(db, start, TODAY);
    expect(rollup.goalMl).toBe(2_500);
    expect(rollup.totalMl).toBe(4_500);
    expect(rollup.avgMlPerDay).toBeCloseTo(4_500 / 7, 6);
    expect(rollup.days).toHaveLength(7);
    expect(
      rollup.days.every((d) => d.ml === 0 || d.ml === 1_000 || d.ml === 1_500 || d.ml === 2_000),
    ).toBe(true);
    expect(rollup.note).toContain('643 ml/day');
  });

  it('the fasting week roll-up clamps honestly at the window edges (AC5 math)', async () => {
    const start = addDays(TODAY, -6);
    // a full fast inside the window: 12:00 → 20:00 two days ago = 480 min
    const dayMinus2 = addDays(TODAY, -2);
    const inWindowStart = dateKeyToLocalMs(dayMinus2) + 12 * 3_600_000;
    const inWindowEnd = dateKeyToLocalMs(dayMinus2) + 20 * 3_600_000;
    // a fast straddling the window's left edge: 22:00 three-days-before-start
    // → 02:00 on the start date = 120 min inside the window
    const beforeStart = dateKeyToLocalMs(addDays(start, -1)) + 22 * 3_600_000;
    const intoStart = dateKeyToLocalMs(start) + 2 * 3_600_000;

    const f1 = await startFast(db, {
      protocol: '16-8',
      startedAt: isoLocal(inWindowStart),
    });
    await endFast(db, { endedAt: isoLocal(inWindowEnd) });
    const f2 = await startFast(db, {
      protocol: 'circadian',
      startedAt: isoLocal(beforeStart),
    });
    await endFast(db, { endedAt: isoLocal(intoStart) });

    const rollup = await fastingWeekRollup(db, start, TODAY);
    // newest first: f1 (two days ago) rides above f2 (straddling the edge)
    expect(rollup.fasts.map((f) => f.id)).toEqual([f1.fast.id, f2.fast.id]);
    expect(rollup.fasts[0]?.durationMin).toBe(480); // 12:00 → 20:00
    expect(rollup.fasts[1]?.durationMin).toBe(240); // 22:00 → 02:00 next day
    // hand-check: 480 (inside) + 120 (the straddle's inside part)
    expect(rollup.minutesInWindow).toBe(600);
    expect(rollup.openFast).toBeNull();

    // an open fast started inside the window rides along, clamped at now
    const openStart = dateKeyToLocalMs(addDays(TODAY, -1)) + 18 * 3_600_000;
    const f3 = await startFast(db, { protocol: '18-6', startedAt: isoLocal(openStart) });
    const withOpen = await fastingWeekRollup(db, start, TODAY);
    expect(withOpen.openFast?.id).toBe(f3.fast.id);
    expect(withOpen.minutesInWindow).toBeGreaterThan(600);
    await endFast(db, {});
  });

  it('the weekly summary carries both roll-ups against a seeded week', async () => {
    await trpcMutate('trackers.waterLog', { date: TODAY, ml: 1_000 });
    await trpcMutate('trackers.waterLog', { date: addDays(TODAY, -1), ml: 1_500 });
    const openStart = dateKeyToLocalMs(addDays(TODAY, -1)) + 20 * 3_600_000;
    await startFast(db, { protocol: '16-8', startedAt: isoLocal(openStart) });

    const summary = await weeklySummary(db, { today: TODAY });
    expect(summary.water.totalMl).toBe(2_500);
    expect(summary.water.avgMlPerDay).toBeCloseTo(2_500 / 7, 6);
    expect(summary.fasting.openFast).not.toBeNull();
    expect(summary.fasting.minutesInWindow).toBeGreaterThanOrEqual(
      (Date.now() - openStart) / 60_000 - 1,
    );

    // the day status carries the tracker state (AC1/AC2's shared surface)
    const status = await dayStatus(db, TODAY);
    expect(status.water).toEqual({ ml: 1_000, goalMl: 2_500 });
    expect(status.fast?.protocol).toBe('16-8');
  });

  it('fast lifecycle: idempotent start, editable timestamps, honest refusals', async () => {
    // a future start is refused — never a fast that hasn't begun
    const futureIso = isoLocal(Date.now() + 3_600_000 * 5);
    await expect(startFast(db, { startedAt: futureIso })).rejects.toThrow(/future/);

    // explicit timestamps: start 08:00, end 16:00 = 480 min — on a PRIOR day,
    // past by construction at any wall-clock hour (a today-anchored start is
    // in the future before ~08:00 and trips the refusal above)
    const dayStart = dateKeyToLocalMs(addDays(TODAY, -1)) + 8 * 3_600_000;
    const dayEnd = dateKeyToLocalMs(addDays(TODAY, -1)) + 16 * 3_600_000;
    const s = await startFast(db, { protocol: '16-8', startedAt: isoLocal(dayStart) });
    expect(s.alreadyOpen).toBe(false);

    // the idempotent repeat: same row, unchanged protocol
    const repeat = await startFast(db, { protocol: '36h' });
    expect(repeat.alreadyOpen).toBe(true);
    expect(repeat.fast.id).toBe(s.fast.id);
    expect(repeat.fast.protocol).toBe('16-8');

    const ended = await endFast(db, { endedAt: isoLocal(dayEnd) });
    expect(ended.durationMin).toBe(480);

    // editable timestamps (FR-6): shift the end to 17:00 → 540 min
    const edited = await updateFast(db, {
      id: s.fast.id,
      endedAt: isoLocal(dayEnd + 3_600_000),
    });
    expect(edited.durationMin).toBe(540);

    // an end before the start is refused
    await expect(
      updateFast(db, { id: s.fast.id, endedAt: isoLocal(dayStart - 3_600_000) }),
    ).rejects.toThrow(/cannot end before/);

    // re-open while another fast runs → the one-open error, not a UNIQUE leak
    const other = await startFast(db, { protocol: 'custom' });
    await expect(updateFast(db, { id: s.fast.id, endedAt: null })).rejects.toThrow(/already open/);

    // history lists newest first; delete removes exactly the row
    const list = await listFasts(db);
    expect(list[0]?.id).toBe(other.fast.id);
    await deleteFast(db, other.fast.id);
    expect((await listFasts(db)).map((f) => f.id)).toEqual([s.fast.id]);
  });

  it('the settings water goal is readable through the day status', async () => {
    await setWaterConfig(db, { goalMl: 3_200 });
    const status = await dayStatus(db, TODAY);
    expect(status.water.goalMl).toBe(3_200);
  });
});

/** Render epoch ms as a naked server-local ISO (the app's convention). */
function isoLocal(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

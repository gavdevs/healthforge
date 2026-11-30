// The P6 small trackers (FR-6/FR-7, spec §2.9/§5): one service behind both
// surfaces — the tRPC routes the dashboard calls and the log_water/log_fast
// MCP tools Coach calls from chat. Deliberately tiny: no streaks, no badges,
// no zone math. Fasting is a log with a live timer (one open fast, enforced
// by the fasts_one_open partial unique index); water is a pure append log.

import type {
  DayFastStatus,
  DayWater,
  DayWaterStatus,
  EndFastInput,
  FastingWeekRollup,
  FastProtocol,
  FastView,
  LogWaterInput,
  StartFastInput,
  UpdateFastInput,
  WaterEntryView,
  WaterWeekRollup,
} from '@healthforge/shared/schemas';
import { FastProtocolSchema } from '@healthforge/shared/schemas';
import { addDays, dateKeyToLocalMs, localIsoToMs, todayKey } from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { fasts, waterEntries } from '../../db/schema';
import { getWaterConfig } from '../settings/service';

// ---- water (FR-7): one tap adds a row; the daily total is derived ----

export async function logWater(db: Db, input: LogWaterInput): Promise<WaterEntryView> {
  const date = input.date ?? todayKey();
  const result = await db
    .insert(waterEntries)
    .values({ date, ml: input.ml })
    .returning({ id: waterEntries.id, createdAt: waterEntries.createdAt });
  const row = result[0];
  if (!row)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'water insert returned no row' });
  // honest by construction: a repeat call appended — NOT retry-safe (§6)
  return { id: row.id, date, ml: input.ml, createdAtMs: row.createdAt.getTime() };
}

export async function waterDay(db: Db, date: string): Promise<DayWater> {
  const rows = await db
    .select()
    .from(waterEntries)
    .where(eq(waterEntries.date, date))
    .orderBy(asc(waterEntries.createdAt), asc(waterEntries.id));
  const { goalMl } = await getWaterConfig(db);
  const ml = rows.reduce((acc, r) => acc + r.ml, 0);
  return {
    date,
    ml,
    goalMl,
    entries: rows.map((r) => ({
      id: r.id,
      date: r.date,
      ml: r.ml,
      createdAtMs: r.createdAt.getTime(),
    })),
  };
}

/** Per-day totals over [today − days + 1, today], zero-filled for every day. */
export async function waterHistory(
  db: Db,
  days = 7,
  today = todayKey(),
): Promise<Array<{ date: string; ml: number }>> {
  const start = addDays(today, -(days - 1));
  const rows = db.$client
    .prepare(
      'SELECT date, SUM(ml) AS ml FROM water_entries WHERE date >= ? AND date <= ? GROUP BY date',
    )
    .all(start, today) as Array<{ date: string; ml: number }>;
  const byDate = new Map(rows.map((r) => [r.date, r.ml]));
  const out: Array<{ date: string; ml: number }> = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    out.push({ date, ml: byDate.get(date) ?? 0 });
  }
  return out;
}

export async function deleteWaterEntry(db: Db, id: number): Promise<void> {
  const rows = await db
    .select({ id: waterEntries.id })
    .from(waterEntries)
    .where(eq(waterEntries.id, id));
  if (rows.length === 0) {
    throw new TRPCError({ code: 'NOT_FOUND', message: `water entry ${id} not found` });
  }
  await db.delete(waterEntries).where(eq(waterEntries.id, id));
}

/** The day-status block: today's total against the goal (AC1's surface). */
export async function dayWaterStatus(db: Db, date: string): Promise<DayWaterStatus> {
  const day = await waterDay(db, date);
  return { ml: day.ml, goalMl: day.goalMl };
}

/** The summary's 7-day roll-up (the P2 card's deferred piece). */
export async function waterWeekRollup(
  db: Db,
  windowStart: string,
  windowEnd: string,
): Promise<WaterWeekRollup> {
  const { goalMl } = await getWaterConfig(db);
  const rows = db.$client
    .prepare(
      'SELECT date, SUM(ml) AS ml FROM water_entries WHERE date >= ? AND date <= ? GROUP BY date',
    )
    .all(windowStart, windowEnd) as Array<{ date: string; ml: number }>;
  const byDate = new Map(rows.map((r) => [r.date, r.ml]));
  const days: Array<{ date: string; ml: number }> = [];
  let totalMl = 0;
  for (let d = windowStart; d <= windowEnd; d = addDays(d, 1)) {
    const ml = byDate.get(d) ?? 0;
    days.push({ date: d, ml });
    totalMl += ml;
  }
  const dayCount = days.length;
  const avgMlPerDay = dayCount > 0 ? totalMl / dayCount : 0;
  return {
    goalMl,
    totalMl,
    avgMlPerDay,
    days,
    note: `avg ${Math.round(avgMlPerDay)} ml/day vs the ${goalMl} ml goal — unlogged days count as zero`,
  };
}

// ---- fasting (FR-6): one tap starts, one tap ends, timestamps editable ----

interface FastRow {
  id: number;
  startedAt: Date;
  endedAt: Date | null;
  protocol: FastProtocol;
  notes: string | null;
}

const FAST_COLUMNS = {
  id: fasts.id,
  startedAt: fasts.startedAt,
  endedAt: fasts.endedAt,
  protocol: fasts.protocol,
  notes: fasts.notes,
};

function toFastView(row: FastRow): FastView {
  const startedAtMs = row.startedAt.getTime();
  const endedAtMs = row.endedAt !== null ? row.endedAt.getTime() : null;
  return {
    id: row.id,
    startedAtMs,
    endedAtMs,
    protocol: row.protocol,
    notes: row.notes,
    durationMin: endedAtMs !== null ? Math.round((endedAtMs - startedAtMs) / 60_000) : null,
  };
}

async function openFastRow(db: Db): Promise<FastRow | null> {
  const rows = await db.select(FAST_COLUMNS).from(fasts).where(isNull(fasts.endedAt)).limit(1);
  return rows[0] ?? null;
}

export async function openFastView(db: Db): Promise<FastView | null> {
  const row = await openFastRow(db);
  return row !== null ? toFastView(row) : null;
}

/**
 * Start a fast. Idempotent per open fast (§6): when one already runs, the
 * call returns it unchanged — never a duplicate, never an error.
 */
export async function startFast(
  db: Db,
  input: StartFastInput,
): Promise<{ fast: FastView; alreadyOpen: boolean; note: string }> {
  const open = await openFastRow(db);
  if (open !== null) {
    return {
      fast: toFastView(open),
      alreadyOpen: true,
      note: `a fast is already open (since ${open.startedAt.toISOString()}) — returned unchanged`,
    };
  }
  const startedAtMs = input.startedAt !== undefined ? localIsoToMs(input.startedAt) : Date.now();
  if (startedAtMs > Date.now() + 60_000) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'a fast cannot start in the future — edit the timestamp after it began',
    });
  }
  const protocol = input.protocol ?? 'custom';
  const result = await db
    .insert(fasts)
    .values({ startedAt: new Date(startedAtMs), protocol, notes: input.notes ?? null })
    .returning(FAST_COLUMNS);
  const row = result[0];
  if (!row)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'fast insert returned no row' });
  return {
    fast: toFastView(row),
    alreadyOpen: false,
    note: `fast started (${protocol}) — the timer runs in the app and in get_day_status`,
  };
}

export async function endFast(db: Db, input: EndFastInput): Promise<FastView> {
  const open = await openFastRow(db);
  if (open === null) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'no open fast to end' });
  }
  const endedAtMs = input.endedAt !== undefined ? localIsoToMs(input.endedAt) : Date.now();
  if (endedAtMs <= open.startedAt.getTime()) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'the fast cannot end before it started — edit the timestamps instead',
    });
  }
  const result = await db
    .update(fasts)
    .set({ endedAt: new Date(endedAtMs), notes: input.notes ?? open.notes, updatedAt: new Date() })
    .where(eq(fasts.id, open.id))
    .returning(FAST_COLUMNS);
  const row = result[0];
  if (!row)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'fast update returned no row' });
  return toFastView(row);
}

/** Editable timestamps (FR-6): fix a mis-logged fast, or re-open one. */
export async function updateFast(db: Db, input: UpdateFastInput): Promise<FastView> {
  const existing = (await db.select(FAST_COLUMNS).from(fasts).where(eq(fasts.id, input.id)))[0];
  if (existing === undefined) {
    throw new TRPCError({ code: 'NOT_FOUND', message: `fast ${input.id} not found` });
  }
  const startedAtMs =
    input.startedAt !== undefined ? localIsoToMs(input.startedAt) : existing.startedAt.getTime();
  const endedAtMs =
    input.endedAt === null
      ? null
      : input.endedAt !== undefined
        ? localIsoToMs(input.endedAt)
        : existing.endedAt !== null
          ? existing.endedAt.getTime()
          : null;
  if (endedAtMs !== null && endedAtMs <= startedAtMs) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'the fast cannot end before it started',
    });
  }
  if (endedAtMs === null) {
    // re-opening must not race the one-open partial unique — check first so
    // the owner gets the sentence, not a raw constraint error
    const open = await openFastRow(db);
    if (open !== null && open.id !== input.id) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'another fast is already open — end it before re-opening this one',
      });
    }
  }
  try {
    const result = await db
      .update(fasts)
      .set({
        startedAt: new Date(startedAtMs),
        endedAt: endedAtMs !== null ? new Date(endedAtMs) : null,
        ...(input.protocol !== undefined ? { protocol: input.protocol } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        updatedAt: new Date(),
      })
      .where(eq(fasts.id, input.id))
      .returning(FAST_COLUMNS);
    const row = result[0];
    if (!row)
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'fast update returned no row',
      });
    return toFastView(row);
  } catch (error) {
    // belt and braces: a concurrent re-open still trips the partial unique
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('UNIQUE constraint failed: fasts.profile_id')) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'another fast is already open — end it before re-opening this one',
      });
    }
    throw error;
  }
}

export async function deleteFast(db: Db, id: number): Promise<void> {
  const rows = await db.select({ id: fasts.id }).from(fasts).where(eq(fasts.id, id));
  if (rows.length === 0) {
    throw new TRPCError({ code: 'NOT_FOUND', message: `fast ${id} not found` });
  }
  await db.delete(fasts).where(eq(fasts.id, id));
}

/** History, newest first — the open fast rides along at the top. */
export async function listFasts(db: Db, limit = 20): Promise<FastView[]> {
  const rows = await db
    .select(FAST_COLUMNS)
    .from(fasts)
    .orderBy(sql`${fasts.startedAt} DESC`, sql`${fasts.id} DESC`)
    .limit(limit);
  return rows.map(toFastView);
}

/** The day-status block: the running fast and its elapsed minutes (AC2). */
export async function dayFastStatus(db: Db): Promise<DayFastStatus | null> {
  const open = await openFastRow(db);
  if (open === null) return null;
  return {
    startedAtMs: open.startedAt.getTime(),
    protocol: FastProtocolSchema.parse(open.protocol),
    elapsedMin: Math.max(0, Math.round((Date.now() - open.startedAt.getTime()) / 60_000)),
  };
}

/**
 * The summary's 7-day fasting roll-up: every fast overlapping the window,
 * with minutes-in-window honestly clamped at the edges (an open fast
 * clamps at the server's now, not the window end).
 */
export async function fastingWeekRollup(
  db: Db,
  windowStart: string,
  windowEnd: string,
): Promise<FastingWeekRollup> {
  const startMs = dateKeyToLocalMs(windowStart);
  const endMs = dateKeyToLocalMs(windowEnd) + 86_400_000; // exclusive
  const nowMs = Date.now();
  const rows = await db
    .select(FAST_COLUMNS)
    .from(fasts)
    .where(
      and(
        sql`${fasts.startedAt} < ${endMs}`,
        or(isNull(fasts.endedAt), sql`${fasts.endedAt} >= ${startMs}`),
      ),
    )
    .orderBy(sql`${fasts.startedAt} DESC`, sql`${fasts.id} DESC`);

  const views = rows.map(toFastView);
  const open = views.find((v) => v.endedAtMs === null) ?? null;
  let minutesInWindow = 0;
  for (const row of rows) {
    const begin = Math.max(row.startedAt.getTime(), startMs);
    const end = Math.min(row.endedAt !== null ? row.endedAt.getTime() : nowMs, endMs);
    if (end > begin) minutesInWindow += (end - begin) / 60_000;
  }
  const hours = Math.round((minutesInWindow / 60) * 10) / 10;
  return {
    fasts: views,
    openFast: open,
    minutesInWindow: Math.round(minutesInWindow),
    note:
      views.length === 0
        ? 'no fasting this week'
        : `${views.length} fast${views.length === 1 ? '' : 's'} in the window · ${hours} h fasting${open !== null ? ' (one still open — clamped at now)' : ''}`,
  };
}

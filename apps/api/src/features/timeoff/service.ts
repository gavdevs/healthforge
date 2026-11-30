// Time-off windows (spec §7 guardrails): small CRUD the web UI owns. A
// window marks a stretch of days (vacation, illness) that the engine
// excludes from averages and flags in the weekly summary.

import type { TimeOffWindowInput, TimeOffWindowView } from '@healthforge/shared/schemas';
import { TimeOffWindowSchema } from '@healthforge/shared/schemas';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { timeOffWindows } from '../../db/schema';

function toView(row: {
  id: number;
  startDate: string;
  endDate: string;
  label: string;
  notes: string | null;
}): TimeOffWindowView {
  return {
    id: row.id,
    startDate: row.startDate,
    endDate: row.endDate,
    label: row.label,
    notes: row.notes,
  };
}

export async function listTimeOffWindows(db: Db): Promise<TimeOffWindowView[]> {
  const rows = await db.select().from(timeOffWindows);
  return rows.map(toView).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

export async function createTimeOffWindow(
  db: Db,
  input: TimeOffWindowInput,
): Promise<TimeOffWindowView> {
  const validated = TimeOffWindowSchema.parse(input);
  const result = await db
    .insert(timeOffWindows)
    .values({
      startDate: validated.startDate,
      endDate: validated.endDate,
      label: validated.label,
      notes: validated.notes ?? null,
    })
    .returning({ id: timeOffWindows.id });
  const inserted = result[0];
  if (!inserted)
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'window insert returned no row',
    });
  const rows = await db
    .select()
    .from(timeOffWindows)
    .where(eq(timeOffWindows.id, inserted.id))
    .limit(1);
  const row = rows[0];
  if (!row)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'window vanished after insert' });
  return toView(row);
}

export async function deleteTimeOffWindow(db: Db, id: number): Promise<void> {
  const rows = await db
    .select({ id: timeOffWindows.id })
    .from(timeOffWindows)
    .where(eq(timeOffWindows.id, id))
    .limit(1);
  if (rows.length === 0) {
    throw new TRPCError({ code: 'NOT_FOUND', message: `time-off window ${id} not found` });
  }
  await db.delete(timeOffWindows).where(eq(timeOffWindows.id, id));
}

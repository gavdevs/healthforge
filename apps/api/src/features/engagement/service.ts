import type {
  EngagementEventView,
  EngagementRollup,
  SessionDoor,
  SessionEvent,
  SessionEventKind,
} from '@healthforge/shared/schemas';
import { desc, gte } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { engagementEvents } from '../../db/schema';
import { rollupWeeks, rollupWindowStart } from './rollup';

// Local engagement log (engagement delta): one service behind the tRPC surface
// and the rollup. Writes are idempotent on (device, at, kind) — a replayed POST
// answers as a duplicate instead of double-counting — and every read stays in
// this SQLite file. Nothing here performs an outbound request.

export interface RecordEventResult {
  recorded: boolean;
  duplicate: boolean;
  id: number | null;
}

type Row = typeof engagementEvents.$inferSelect;

function viewOf(row: Row): EngagementEventView {
  return {
    id: row.id,
    device: row.device,
    at: row.at,
    kind: row.kind as SessionEventKind,
    ...(row.door != null ? { door: row.door as SessionDoor } : {}),
    ...(row.secondsToFirstSet != null ? { secondsToFirstSet: row.secondsToFirstSet } : {}),
    ...(row.setsPlanned != null ? { setsPlanned: row.setsPlanned } : {}),
    ...(row.setsCompleted != null ? { setsCompleted: row.setsCompleted } : {}),
    variantSuggested: row.variantSuggested,
  };
}

/** Idempotent insert: the unique key decides, and a replay never throws. */
export async function recordEvent(db: Db, input: SessionEvent): Promise<RecordEventResult> {
  const inserted = await db
    .insert(engagementEvents)
    .values({
      device: input.device,
      at: input.at,
      kind: input.kind,
      door: input.door ?? null,
      secondsToFirstSet: input.secondsToFirstSet ?? null,
      setsPlanned: input.setsPlanned ?? null,
      setsCompleted: input.setsCompleted ?? null,
      variantSuggested: input.variantSuggested ?? false,
    })
    .onConflictDoNothing({
      target: [engagementEvents.device, engagementEvents.at, engagementEvents.kind],
    })
    .returning({ id: engagementEvents.id });

  const row = inserted[0];
  return row === undefined
    ? { recorded: false, duplicate: true, id: null }
    : { recorded: true, duplicate: false, id: row.id };
}

/** Newest first — the debug panel's last events. */
export async function recentEvents(db: Db, limit: number): Promise<EngagementEventView[]> {
  const rows = await db
    .select()
    .from(engagementEvents)
    .orderBy(desc(engagementEvents.at), desc(engagementEvents.id))
    .limit(limit);
  return rows.map(viewOf);
}

/** The four doors over `weeks` local Monday-anchored weeks, oldest first. */
export async function weeklyRollup(
  db: Db,
  weeks: number,
  now: number = Date.now(),
): Promise<EngagementRollup> {
  const rows = await db
    .select()
    .from(engagementEvents)
    .where(gte(engagementEvents.at, rollupWindowStart(weeks, now)));
  return rollupWeeks(rows.map(viewOf), weeks, now);
}

// Lightfare device sync — the reference server half of contract v1 rev 2
// (Lightfare docs/sync-protocol.md, commit e249012; normative). One additive
// surface: an ordered, idempotent batch push of diary upserts and deletes, day
// water totals and weigh-ins; the reconcile read a phone pulls a window of days
// from; and the state read. Nothing here re-resolves a pushed entry against this
// server's food catalogue: the phone's numbers are what get stored, so the two
// catalogues never have to agree.
//
// Ordering is the phone's clock alone (`clientUpdatedAt`, epoch ms): the server
// refuses an older write and answers it in `stale`, and never corrects a phone
// whose clock disagrees with its own. Uniqueness is the partial unique index on
// (profile_id, client_ref) — the upsert is one statement guarded by that index,
// never a read-then-write check.
//
// Everything written by a push is marked `source: 'device'`; the web diary
// renders those rows exactly like its own (same table, same snapshot rule).

import {
  ClientRefSchema,
  DEVICE_CAPABILITIES,
  DEVICE_PROTOCOL,
  DEVICE_SERVER_KIND,
  type DeviceDay,
  type DeviceDayEntry,
  type DeviceDays,
  type DeviceDaysInput,
  type DeviceEntryDelete,
  DeviceEntryOpSchema,
  type DeviceEntryUpsert,
  type DeviceHandshake,
  type DevicePushInput,
  type DevicePushResult,
  type DeviceRejection,
  type DeviceState,
  type DeviceTargets,
  type DeviceTotals,
} from '@healthforge/shared/schemas';
import { addDays, dailyTargetsFor, todayKey } from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, between, desc, eq, isNotNull, sql } from 'drizzle-orm';

import type { Db } from '../../db/client';
import {
  deviceDeletedRefs,
  diaryEntries,
  type EntrySnapshot,
  waterEntries,
  weightEntries,
} from '../../db/schema';
import { getActiveNutritionPlan } from '../plans/service';
import { getWaterConfig } from '../settings/service';

/** single-user v1; the unique index is (profile_id, client_ref) for P-later */
const PROFILE_ID = 1;

/** Reported by handshake. Informational only — the protocol number is the gate. */
const SERVER_VERSION = '0.1.0';

export function handshake(): DeviceHandshake {
  return {
    protocol: DEVICE_PROTOCOL,
    server: {
      kind: DEVICE_SERVER_KIND,
      version: process.env.HEALTHFORGE_VERSION ?? SERVER_VERSION,
    },
    capabilities: [...DEVICE_CAPABILITIES],
    today: todayKey(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

// ---- validation, per entry -------------------------------------------------

interface PlannedBatch {
  upserts: DeviceEntryUpsert[];
  deletes: DeviceEntryDelete[];
  rejected: DeviceRejection[];
}

/**
 * Validate each entry on its own (contract §device.push: `rejected` is per ref
 * and rejects nothing else in the batch). An entry whose `clientRef` itself is
 * unusable cannot be answered by ref, so that is a wire-level refusal of the
 * whole batch rather than a silent drop — the phone always sends a UUID.
 */
function planEntries(entries: ReadonlyArray<unknown>): PlannedBatch {
  const planned: PlannedBatch = { upserts: [], deletes: [], rejected: [] };
  entries.forEach((raw, index) => {
    const ref = ClientRefSchema.safeParse(
      typeof raw === 'object' && raw !== null && 'clientRef' in raw
        ? (raw as { clientRef: unknown }).clientRef
        : undefined,
    );
    if (!ref.success) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: `entries[${index}] carries no usable clientRef (1–64 chars) — a rejected entry is reported by ref`,
      });
    }
    const parsed = DeviceEntryOpSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.join('.') ?? '';
      planned.rejected.push({
        clientRef: ref.data,
        reason:
          issue === undefined
            ? 'invalid entry'
            : path === ''
              ? issue.message
              : `${path}: ${issue.message}`,
      });
      return;
    }
    if (parsed.data.op === 'upsert') {
      planned.upserts.push(parsed.data);
    } else {
      planned.deletes.push(parsed.data);
    }
  });
  return planned;
}

// ---- the snapshot the phone sent, stored ----------------------------------

/**
 * Store the pushed totals as a diary snapshot. The wire carries *entry* totals
 * (what the user saw) while the diary's snapshot holds *per-100g* values that
 * its own quantity edits re-scale — so the totals are divided by the quantity
 * once, exactly invertible, and the macro columns keep the totals verbatim.
 * Nothing is looked up in `foods`: a catalogue rebuild cannot move these rows.
 */
function snapshotOf(entry: DeviceEntryUpsert): EntrySnapshot {
  const { totals, name } = entry;
  const factor = 100 / entry.grams;
  const micros = Object.fromEntries(
    Object.entries(totals.micros ?? {}).map(([key, micro]) => [
      key,
      { ...micro, value: micro.value * factor },
    ]),
  );
  const reported = [
    totals.fiberG,
    totals.sugarG,
    totals.sodiumMg,
    ...Object.values(totals.micros ?? {}),
  ].filter((value) => value !== undefined && value !== null).length;
  return {
    name,
    brand: null,
    // the phone reported these numbers; this server did not analyse the food
    provenance: 'user',
    nutrientCount: 4 + reported,
    per100g: {
      kcal: totals.kcal * factor,
      proteinG: totals.proteinG * factor,
      carbsG: totals.carbsG * factor,
      fatG: totals.fatG * factor,
      fiberG: totals.fiberG == null ? null : totals.fiberG * factor,
      sugarG: totals.sugarG == null ? null : totals.sugarG * factor,
      sodiumMg: totals.sodiumMg == null ? null : totals.sodiumMg * factor,
    },
    micros,
    // the label convention behind the phone's carb total is the phone's
    // business, not this server's — left unresolved rather than guessed
    capturedAt: new Date().toISOString(),
  };
}

/** The row values a push writes, for both the insert and the conflict update. */
function rowValues(entry: DeviceEntryUpsert, now: Date) {
  const snapshot = snapshotOf(entry);
  return {
    profileId: PROFILE_ID,
    date: entry.date,
    mealType: entry.mealType,
    // never resolved against `foods` — the phone's snapshot is the entry
    foodId: null,
    quantityKind: entry.quantityKind,
    grams: entry.grams,
    portionName: entry.quantityKind === 'portion' ? (entry.portionName ?? null) : null,
    snapshot,
    kcal: entry.totals.kcal,
    proteinG: entry.totals.proteinG,
    carbsG: entry.totals.carbsG,
    fatG: entry.totals.fatG,
    fiberG: entry.totals.fiberG ?? 0,
    sugarG: entry.totals.sugarG ?? 0,
    sodiumMg: entry.totals.sodiumMg ?? 0,
    source: 'device' as const,
    clientRef: entry.clientRef,
    clientUpdatedAt: entry.clientUpdatedAt,
    updatedAt: now,
  };
}

/**
 * Apply one batch. One synchronous better-sqlite3 transaction (§3 of the
 * contract): the entries, the deletes, the day totals and the weigh-ins commit
 * together or not at all, and a transaction that cannot commit stores nothing.
 *
 * Each entry is ONE upsert statement against the partial unique index, with the
 * ordering rule in the statement's own WHERE clause: a conflict whose stored
 * `client_updated_at` is newer than the incoming one updates nothing, so an
 * empty RETURNING is exactly a `stale` answer. There is no read-then-write
 * uniqueness check anywhere in this path.
 */
export function pushBatch(db: Db, input: DevicePushInput): DevicePushResult {
  const { upserts, deletes, rejected } = planEntries(input.entries);
  const accepted: string[] = [];
  const stale: string[] = [];
  const deleted: string[] = [];
  const water: string[] = [];
  const weights: string[] = [];
  const now = new Date();

  try {
    db.transaction((tx) => {
      for (const entry of upserts) {
        // A ref deleted since it was last pushed: the tombstone's write time is
        // the truth, so an older change must not resurrect the row. Anything at
        // or after it is a real edit and clears the tombstone.
        const tombstone = tx
          .select({ deletedAt: deviceDeletedRefs.deletedAt })
          .from(deviceDeletedRefs)
          .where(
            and(
              eq(deviceDeletedRefs.profileId, PROFILE_ID),
              eq(deviceDeletedRefs.clientRef, entry.clientRef),
            ),
          )
          .limit(1)
          .all()[0];
        if (tombstone !== undefined && entry.clientUpdatedAt < tombstone.deletedAt) {
          stale.push(entry.clientRef);
          continue;
        }

        const values = rowValues(entry, now);
        // the conflict target's own columns are not rewritten; everything else
        // is the incoming write, so an accepted upsert replaces the row in place
        const { profileId: _profileId, clientRef: _clientRef, ...incoming } = values;
        const landed = tx
          .insert(diaryEntries)
          .values(values)
          .onConflictDoUpdate({
            // the partial unique index is the arbiter; the target repeats its
            // predicate so SQLite can infer it
            target: [diaryEntries.profileId, diaryEntries.clientRef],
            targetWhere: sql`${diaryEntries.clientRef} IS NOT NULL`,
            set: incoming,
            // an incoming write older than the stored one updates nothing;
            // NULL (a row that never carried a phone time) loses to anything
            setWhere: sql`coalesce(${diaryEntries.clientUpdatedAt}, -1) <= ${entry.clientUpdatedAt}`,
          })
          .returning({ id: diaryEntries.id })
          .all();
        if (landed.length === 0) {
          stale.push(entry.clientRef);
          continue;
        }
        if (tombstone !== undefined) {
          tx.delete(deviceDeletedRefs)
            .where(
              and(
                eq(deviceDeletedRefs.profileId, PROFILE_ID),
                eq(deviceDeletedRefs.clientRef, entry.clientRef),
              ),
            )
            .run();
        }
        accepted.push(entry.clientRef);
      }

      // deletes are idempotent: an absent ref is still answered in `deleted`.
      // The tombstone is what `days` reports, so a ref this server never held
      // leaves none — there is nothing for a reader to reconcile.
      for (const op of deletes) {
        const stored = tx
          .select({
            id: diaryEntries.id,
            date: diaryEntries.date,
            clientUpdatedAt: diaryEntries.clientUpdatedAt,
          })
          .from(diaryEntries)
          .where(
            and(eq(diaryEntries.profileId, PROFILE_ID), eq(diaryEntries.clientRef, op.clientRef)),
          )
          .limit(1)
          .all()[0];
        if (
          stored !== undefined &&
          stored.clientUpdatedAt !== null &&
          stored.clientUpdatedAt > op.clientUpdatedAt
        ) {
          // an older delete must not destroy a newer edit
          stale.push(op.clientRef);
          continue;
        }
        if (stored !== undefined) {
          tx.delete(diaryEntries).where(eq(diaryEntries.id, stored.id)).run();
          tx.insert(deviceDeletedRefs)
            .values({
              profileId: PROFILE_ID,
              clientRef: op.clientRef,
              date: stored.date,
              deletedAt: op.clientUpdatedAt,
            })
            .onConflictDoUpdate({
              target: [deviceDeletedRefs.profileId, deviceDeletedRefs.clientRef],
              set: { date: stored.date, deletedAt: op.clientUpdatedAt },
            })
            .run();
        } else {
          // no row and no tombstone: the phone already dropped it, so there is
          // nothing to record; an existing tombstone keeps the newest time so a
          // replay of the old entry batch cannot slip past it
          tx.update(deviceDeletedRefs)
            .set({ deletedAt: op.clientUpdatedAt })
            .where(
              and(
                eq(deviceDeletedRefs.profileId, PROFILE_ID),
                eq(deviceDeletedRefs.clientRef, op.clientRef),
              ),
            )
            .run();
        }
        deleted.push(op.clientRef);
      }

      // water is a day total, not a glass: replace whatever that day held, so a
      // replay can never stack a second pour — unless the stored write is newer
      for (const day of input.water) {
        const stored = tx
          .select({ maxAt: sql<number | null>`max(${waterEntries.clientUpdatedAt})` })
          .from(waterEntries)
          .where(and(eq(waterEntries.profileId, PROFILE_ID), eq(waterEntries.date, day.date)))
          .all()[0];
        if (stored?.maxAt != null && day.clientUpdatedAt < stored.maxAt) {
          stale.push(day.date);
          continue;
        }
        tx.delete(waterEntries)
          .where(and(eq(waterEntries.profileId, PROFILE_ID), eq(waterEntries.date, day.date)))
          .run();
        tx.insert(waterEntries)
          .values({
            profileId: PROFILE_ID,
            date: day.date,
            ml: day.ml,
            clientUpdatedAt: day.clientUpdatedAt,
          })
          .run();
        water.push(day.date);
      }

      // weights upsert by (profile, date) — one weigh-in per day, same ordering
      for (const weighIn of input.weights) {
        const landed = tx
          .insert(weightEntries)
          .values({
            profileId: PROFILE_ID,
            date: weighIn.date,
            kg: weighIn.kg,
            clientUpdatedAt: weighIn.clientUpdatedAt,
          })
          .onConflictDoUpdate({
            target: [weightEntries.profileId, weightEntries.date],
            set: { kg: weighIn.kg, clientUpdatedAt: weighIn.clientUpdatedAt, updatedAt: now },
            setWhere: sql`coalesce(${weightEntries.clientUpdatedAt}, -1) <= ${weighIn.clientUpdatedAt}`,
          })
          .returning({ date: weightEntries.date })
          .all();
        if (landed.length === 0) {
          stale.push(weighIn.date);
        } else {
          weights.push(weighIn.date);
        }
      }
    });
  } catch (error) {
    // the contract's failure mode: an error, never a partial `accepted` list
    const message = error instanceof Error ? error.message : String(error);
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: `the batch did not commit — nothing was stored: ${message}`,
    });
  }

  return { accepted, stale, deleted, water, weights, rejected };
}

// ---- the reconcile read ----------------------------------------------------

/**
 * The totals a stored entry stands for, recovered from the per-100g snapshot
 * (× grams / 100) so the phone reads back exactly what it sent — including a
 * nutrient it did not report, which stays null rather than becoming a zero.
 */
function totalsOf(row: {
  grams: number | null;
  snapshot: EntrySnapshot;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}): DeviceTotals {
  const per100g = row.snapshot.per100g;
  if (per100g === null) {
    // no per-100g vector to scale (never written by a push): the macro columns
    // are the totals, and nothing beyond them is known
    return {
      kcal: row.kcal,
      proteinG: row.proteinG,
      carbsG: row.carbsG,
      fatG: row.fatG,
      fiberG: null,
      sugarG: null,
      sodiumMg: null,
      micros: {},
    };
  }
  const factor = (row.grams ?? 0) / 100;
  // the ÷100 that stored a per-100g snapshot is inverted here; rounding at six
  // decimals (micrograms) removes float noise so 6.1 g reads back as 6.1
  const round = (value: number): number => Math.round(value * 1e6) / 1e6;
  const scaled = (value: number | null | undefined): number | null =>
    value == null ? null : round(value * factor);
  return {
    kcal: round((per100g.kcal ?? 0) * factor),
    proteinG: round((per100g.proteinG ?? 0) * factor),
    carbsG: round((per100g.carbsG ?? 0) * factor),
    fatG: round((per100g.fatG ?? 0) * factor),
    fiberG: scaled(per100g.fiberG),
    sugarG: scaled(per100g.sugarG),
    sodiumMg: scaled(per100g.sodiumMg),
    micros: Object.fromEntries(
      Object.entries(row.snapshot.micros ?? {}).map(([key, micro]) => [
        key,
        { ...micro, value: round(micro.value * factor) },
      ]),
    ),
  };
}

/**
 * A bounded range read that writes nothing (contract §device.days): every entry
 * keyed by its ref with the change time the phone last sent, the refs deleted
 * since, and the day's water total and weigh-in.
 *
 * Since migration 0010 every row this server logged before device sync existed
 * carries a backfilled `hf:<id>:<created_at>` ref, and every row written since
 * is keyed at insert time (`db/refs.ts`), so history and today are both served
 * here — and a push on one of those refs updates the row in place. Only a row
 * that reached the table without a ref is omitted: the phone cannot merge a row
 * it cannot key, so no ref is invented at read time.
 *
 * The response carries every day in the requested range in order, so the phone
 * can tell "nothing to adopt" from "not asked".
 */
export async function getDays(db: Db, range: DeviceDaysInput): Promise<DeviceDays> {
  const [rows, gone, water, weights] = await Promise.all([
    db
      .select()
      .from(diaryEntries)
      .where(
        and(
          eq(diaryEntries.profileId, PROFILE_ID),
          isNotNull(diaryEntries.clientRef),
          between(diaryEntries.date, range.from, range.to),
        ),
      ),
    db
      .select({ clientRef: deviceDeletedRefs.clientRef, date: deviceDeletedRefs.date })
      .from(deviceDeletedRefs)
      .where(
        and(
          eq(deviceDeletedRefs.profileId, PROFILE_ID),
          isNotNull(deviceDeletedRefs.date),
          between(deviceDeletedRefs.date, range.from, range.to),
        ),
      ),
    db
      .select({ date: waterEntries.date, ml: waterEntries.ml })
      .from(waterEntries)
      .where(
        and(
          eq(waterEntries.profileId, PROFILE_ID),
          between(waterEntries.date, range.from, range.to),
        ),
      ),
    db
      .select({ date: weightEntries.date, kg: weightEntries.kg })
      .from(weightEntries)
      .where(
        and(
          eq(weightEntries.profileId, PROFILE_ID),
          between(weightEntries.date, range.from, range.to),
        ),
      ),
  ]);

  const entriesByDate = new Map<string, DeviceDayEntry[]>();
  for (const row of rows) {
    if (row.clientRef === null) continue; // narrowed by the WHERE, not by trust
    const entry: DeviceDayEntry = {
      clientRef: row.clientRef,
      // the phone's clock is the only ordering in this contract; a row that has
      // a ref but no phone time (only reachable by hand) falls back to ours
      updatedAt: row.clientUpdatedAt ?? row.updatedAt.getTime(),
      mealType: row.mealType as DeviceDayEntry['mealType'],
      name: row.snapshot.name,
      grams: row.grams,
      quantityKind: row.quantityKind as DeviceDayEntry['quantityKind'],
      portionName: row.portionName,
      totals: totalsOf(row),
    };
    const day = entriesByDate.get(row.date) ?? [];
    day.push(entry);
    entriesByDate.set(row.date, day);
  }

  const deletedByDate = new Map<string, string[]>();
  for (const row of gone) {
    if (row.date === null) continue;
    const day = deletedByDate.get(row.date) ?? [];
    day.push(row.clientRef);
    deletedByDate.set(row.date, day);
  }

  // a day can hold several web-logged glasses, so the day's total is the sum
  const waterByDate = new Map<string, number>();
  for (const row of water) {
    waterByDate.set(row.date, (waterByDate.get(row.date) ?? 0) + row.ml);
  }
  const weightByDate = new Map<string, number>();
  for (const row of weights) {
    weightByDate.set(row.date, row.kg);
  }

  const days: DeviceDay[] = [];
  for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
    days.push({
      date,
      entries: entriesByDate.get(date) ?? [],
      deleted: deletedByDate.get(date) ?? [],
      waterMl: waterByDate.get(date) ?? null,
      weightKg: weightByDate.get(date) ?? null,
    });
  }

  return { serverDate: todayKey(), days };
}

// ---- the state read --------------------------------------------------------

/**
 * `targets` and `plan` are null — not zeroed — when no plan is active, and the
 * phone keeps its locally computed targets. Today's per-day overlay is applied
 * when the active plan covers today, so this read agrees with the web diary's
 * goal bar; before the plan's week starts the plan's base targets answer.
 */
export async function getState(db: Db): Promise<DeviceState> {
  const serverDate = todayKey();
  const plan = getActiveNutritionPlan(db);
  const { goalMl } = await getWaterConfig(db);
  const latest = await db
    .select({ kg: weightEntries.kg })
    .from(weightEntries)
    .where(eq(weightEntries.profileId, PROFILE_ID))
    .orderBy(desc(weightEntries.date))
    .limit(1);

  let targets: DeviceTargets | null = null;
  let planView: DeviceState['plan'] = null;
  if (plan !== null) {
    const effective = dailyTargetsFor(plan, serverDate) ?? plan.targets;
    targets = {
      kcal: effective.kcal,
      proteinG: effective.proteinG,
      carbsG: effective.carbsG,
      fatG: effective.fatG,
      // the wire carries it; this server keeps no net-carb ceiling
      netCarbCeilingG: null,
    };
    planView = { name: plan.name ?? `Plan ${plan.id}`, weekStart: plan.weekStart };
  }

  return {
    serverDate,
    targets,
    plan: planView,
    waterGoalMl: goalMl,
    weightKg: latest[0]?.kg ?? null,
  };
}

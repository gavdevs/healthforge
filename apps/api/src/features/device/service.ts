// Lightfare device sync — the reference server half of contract v1
// (Lightfare docs/sync-protocol.md, commit f75610b; normative). One additive
// surface: a batch push of diary ops, day water totals and weigh-ins, and the
// read a phone syncs against. Nothing here re-resolves a pushed entry against
// this server's food catalogue: the phone's numbers are what get stored, so the
// two catalogues never have to agree.
//
// Everything written by a push is marked `source: 'device'`; the web diary
// renders those rows exactly like its own (same table, same snapshot rule).

import {
  ClientRefSchema,
  DEVICE_CAPABILITIES,
  DEVICE_PROTOCOL,
  DEVICE_SERVER_KIND,
  type DeviceEntryLog,
  DeviceEntryOpSchema,
  type DeviceHandshake,
  type DevicePushInput,
  type DevicePushResult,
  type DeviceRejection,
  type DeviceState,
  type DeviceTargets,
} from '@healthforge/shared/schemas';
import { dailyTargetsFor, todayKey } from '@healthforge/shared/utils';
import { TRPCError } from '@trpc/server';
import { and, desc, eq } from 'drizzle-orm';

import type { Db } from '../../db/client';
import { diaryEntries, type EntrySnapshot, waterEntries, weightEntries } from '../../db/schema';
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
  logs: DeviceEntryLog[];
  deletes: string[];
  rejected: DeviceRejection[];
}

/**
 * Validate each entry on its own (contract §device.push: `rejected` is per ref
 * and rejects nothing else in the batch). An entry whose `clientRef` itself is
 * unusable cannot be answered by ref, so that is a wire-level refusal of the
 * whole batch rather than a silent drop — the phone always sends a UUID.
 */
function planEntries(entries: ReadonlyArray<unknown>): PlannedBatch {
  const planned: PlannedBatch = { logs: [], deletes: [], rejected: [] };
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
    if (parsed.data.op === 'log') {
      planned.logs.push(parsed.data);
    } else {
      planned.deletes.push(parsed.data.clientRef);
    }
  });
  return planned;
}

// ---- the snapshot the phone sent, stored --------------------------------

/**
 * Store the pushed totals as a diary snapshot. The wire carries *entry* totals
 * (what the user saw) while the diary's snapshot holds *per-100g* values that
 * its own quantity edits re-scale — so the totals are divided by the quantity
 * once, exactly invertible, and the macro columns keep the totals verbatim.
 * Nothing is looked up in `foods`: a catalogue rebuild cannot move these rows.
 */
function snapshotOf(entry: DeviceEntryLog): EntrySnapshot {
  const { snapshot, name } = entry;
  const factor = 100 / entry.grams;
  const micros = Object.fromEntries(
    Object.entries(snapshot.micros ?? {}).map(([key, micro]) => [
      key,
      { ...micro, value: micro.value * factor },
    ]),
  );
  const reported = [
    snapshot.fiberG,
    snapshot.sugarG,
    snapshot.sodiumMg,
    ...Object.values(snapshot.micros ?? {}),
  ].filter((value) => value !== undefined && value !== null).length;
  return {
    name,
    brand: null,
    // the phone reported these numbers; this server did not analyse the food
    provenance: 'user',
    nutrientCount: 4 + reported,
    per100g: {
      kcal: snapshot.kcal * factor,
      proteinG: snapshot.proteinG * factor,
      carbsG: snapshot.carbsG * factor,
      fatG: snapshot.fatG * factor,
      fiberG: snapshot.fiberG == null ? null : snapshot.fiberG * factor,
      sugarG: snapshot.sugarG == null ? null : snapshot.sugarG * factor,
      sodiumMg: snapshot.sodiumMg == null ? null : snapshot.sodiumMg * factor,
    },
    micros,
    // the label convention behind the phone's carb total is the phone's
    // business, not this server's — left unresolved rather than guessed
    capturedAt: new Date().toISOString(),
  };
}

/**
 * Apply one batch. One synchronous better-sqlite3 transaction (§3 of the
 * contract): the entries, the deletes, the day totals and the weigh-ins commit
 * together or not at all, and a transaction that cannot commit stores nothing.
 *
 * Idempotency is the database's: `onConflictDoNothing` plus the partial unique
 * index on (profile_id, client_ref) decide the winner, so a retried push — or
 * two pushes racing — leaves exactly one row and reports the other ref as a
 * duplicate. There is no read-then-write check anywhere in this path.
 */
export function pushBatch(db: Db, input: DevicePushInput): DevicePushResult {
  const { logs, deletes, rejected } = planEntries(input.entries);
  const accepted: string[] = [];
  const duplicates: string[] = [];
  const now = new Date();

  try {
    db.transaction((tx) => {
      for (const entry of logs) {
        const inserted = tx
          .insert(diaryEntries)
          .values({
            profileId: PROFILE_ID,
            date: entry.date,
            mealType: entry.mealType,
            // never resolved against `foods` — the phone's snapshot is the entry
            foodId: null,
            quantityKind: entry.quantityKind,
            grams: entry.grams,
            portionName: entry.quantityKind === 'portion' ? (entry.portionName ?? null) : null,
            snapshot: snapshotOf(entry),
            kcal: entry.snapshot.kcal,
            proteinG: entry.snapshot.proteinG,
            carbsG: entry.snapshot.carbsG,
            fatG: entry.snapshot.fatG,
            fiberG: entry.snapshot.fiberG ?? 0,
            sugarG: entry.snapshot.sugarG ?? 0,
            sodiumMg: entry.snapshot.sodiumMg ?? 0,
            source: 'device',
            clientRef: entry.clientRef,
          })
          // no conflict target: the partial unique index on (profile_id,
          // client_ref) is the only uniqueness this table has, and letting
          // SQLite raise the conflict is what makes the index the arbiter
          .onConflictDoNothing()
          .returning({ id: diaryEntries.id })
          .all();
        if (inserted.length === 0) {
          duplicates.push(entry.clientRef);
        } else {
          accepted.push(entry.clientRef);
        }
      }

      // deletes are idempotent: an absent ref is still answered in `deleted`
      for (const ref of deletes) {
        tx.delete(diaryEntries)
          .where(and(eq(diaryEntries.profileId, PROFILE_ID), eq(diaryEntries.clientRef, ref)))
          .run();
      }

      // water is a day total, not a glass: replace whatever that day held, so a
      // replay can never stack a second pour
      for (const day of input.water) {
        tx.delete(waterEntries)
          .where(and(eq(waterEntries.profileId, PROFILE_ID), eq(waterEntries.date, day.date)))
          .run();
        tx.insert(waterEntries).values({ profileId: PROFILE_ID, date: day.date, ml: day.ml }).run();
      }

      // weights upsert by (profile, date) — one weigh-in per day, as the
      // server's own unique index requires
      for (const weighIn of input.weights) {
        tx.insert(weightEntries)
          .values({ profileId: PROFILE_ID, date: weighIn.date, kg: weighIn.kg })
          .onConflictDoUpdate({
            target: [weightEntries.profileId, weightEntries.date],
            set: { kg: weighIn.kg, updatedAt: now },
          })
          .run();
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

  return {
    accepted,
    duplicates,
    deleted: deletes,
    water: input.water.map((day) => day.date),
    weights: input.weights.map((weighIn) => weighIn.date),
    rejected,
  };
}

// ---- the read the phone syncs against --------------------------------------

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

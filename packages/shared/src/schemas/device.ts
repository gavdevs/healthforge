import { z } from 'zod';

import { MealTypeSchema } from './diary';
import { DateKeySchema, MicroEntrySchema } from './foods';

// Lightfare device sync — protocol v1, contract rev 2. The normative definition
// is the Lightfare repo's `docs/sync-protocol.md` (commit e249012); the phone and
// this server are both tested against it, and a field whose meaning changes
// there is protocol 2. These objects are the server's wire contract: the device
// router validates with them and the phone's payloads are shaped from them.
//
// Dates are local calendar days (never timestamps), meal types are the diary's
// four (the phone maps BREAKFAST/LUNCH/DINNER/SNACKS itself), numbers are
// canonical units only — grams, millilitres, kilograms — and every write carries
// the phone's own change time (`clientUpdatedAt`, epoch ms) so the server can
// refuse an older write instead of silently keeping it.

/** This document's version. A client that sees another number pushes nothing. */
export const DEVICE_PROTOCOL = 1;

export const DEVICE_SERVER_KIND = 'healthforge';

/**
 * What this server implements — the phone only uses what it advertises.
 * `history` says migration 0010 has run, so diary rows logged here before device
 * sync existed carry a backfilled `hf:<id>:<created_at>` ref and are pullable.
 * It is a property of the build the migration ships with, which is why it is a
 * constant: an older server does not list it, and a client that ignores unknown
 * capabilities reads the response unchanged (contract §handshake).
 */
export const DEVICE_CAPABILITIES = [
  'entries',
  'water',
  'weights',
  'targets',
  'days',
  'history',
] as const;

/** `clientRef` is opaque to the server, stable for the life of the entry. */
export const CLIENT_REF_MAX = 64;

export const ClientRefSchema = z.string().trim().min(1).max(CLIENT_REF_MAX);

/**
 * The phone's change time, epoch milliseconds (contract §Data shapes). It is the
 * only ordering the server uses, and only to refuse an older write: the server
 * never corrects a phone whose clock disagrees with its own.
 */
export const ClientUpdatedAtSchema = z.number().int().nonnegative();

/** The two quantity kinds a push may carry (quick adds stay a web/MCP thing). */
export const DeviceQuantityKindSchema = z.enum(['grams', 'portion']);

/**
 * What a day entry can say about its quantity when the server reads it back: the
 * two a push carries, plus `quick`. A web quick-add stores no grams at all, so a
 * backfilled one reads back as `quick` with `grams: null` and its macro totals —
 * the truthful shape, since there is no quantity to divide. A phone cannot push
 * `quick`; an adopted quick row is edited into grams or a portion, which is the
 * first moment a quantity exists.
 */
export const DeviceDayQuantityKindSchema = z.enum(['grams', 'portion', 'quick']);

/**
 * The nutrient totals the phone showed for this entry — **whole-portion** values,
 * what the user read on the row, not a per-100g vector. The server stores them
 * verbatim (dividing once if it keeps a per-100g snapshot) and never re-resolves
 * them against its own food catalogue, so the two catalogues need not agree.
 */
export const DeviceTotalsSchema = z.object({
  kcal: z.number().finite().nonnegative(),
  proteinG: z.number().finite().nonnegative(),
  carbsG: z.number().finite().nonnegative(),
  fatG: z.number().finite().nonnegative(),
  fiberG: z.number().finite().nonnegative().nullish(),
  sugarG: z.number().finite().nonnegative().nullish(),
  sodiumMg: z.number().finite().nonnegative().nullish(),
  /** canonical nutrient key → {name, unit, value}; totals for the entry */
  micros: z.record(z.string(), MicroEntrySchema).optional(),
});
export type DeviceTotals = z.infer<typeof DeviceTotalsSchema>;

export const DeviceEntryUpsertSchema = z.object({
  clientRef: ClientRefSchema,
  op: z.literal('upsert'),
  clientUpdatedAt: ClientUpdatedAtSchema,
  date: DateKeySchema,
  mealType: MealTypeSchema,
  name: z.string().trim().min(1).max(200),
  grams: z.number().finite().positive().max(100_000),
  quantityKind: DeviceQuantityKindSchema,
  /** display label for `quantityKind: "portion"`, e.g. "1 cup" */
  portionName: z.string().trim().min(1).max(64).nullish(),
  /**
   * The phone's pointer into its own catalogue. Accepted and deliberately not
   * resolved or stored — the entry's values are the totals above.
   */
  sourceRef: z.string().max(64).nullish(),
  totals: DeviceTotalsSchema,
});
export type DeviceEntryUpsert = z.infer<typeof DeviceEntryUpsertSchema>;

export const DeviceEntryDeleteSchema = z.object({
  clientRef: ClientRefSchema,
  op: z.literal('delete'),
  clientUpdatedAt: ClientUpdatedAtSchema,
});
export type DeviceEntryDelete = z.infer<typeof DeviceEntryDeleteSchema>;

export const DeviceEntryOpSchema = z.discriminatedUnion('op', [
  DeviceEntryUpsertSchema,
  DeviceEntryDeleteSchema,
]);
export type DeviceEntryOp = z.infer<typeof DeviceEntryOpSchema>;

/** A day's water total. 0 is a measured zero; null would be "not reported". */
export const DeviceWaterSchema = z.object({
  date: DateKeySchema,
  ml: z.number().finite().nonnegative().max(50_000),
  clientUpdatedAt: ClientUpdatedAtSchema,
});
export type DeviceWater = z.infer<typeof DeviceWaterSchema>;

/** One weigh-in per day — the server upserts by (profile, date). */
export const DeviceWeightSchema = z.object({
  date: DateKeySchema,
  kg: z.number().finite().positive().max(500),
  clientUpdatedAt: ClientUpdatedAtSchema,
});
export type DeviceWeight = z.infer<typeof DeviceWeightSchema>;

/**
 * The push input stays deliberately loose on `entries`: the contract answers a
 * bad entry per ref in `rejected` instead of failing the batch, so the batch has
 * to reach the service even when a member fails `DeviceEntryOpSchema`. Each entry
 * is validated on its own inside `features/device/service.ts`. Water and weights
 * have no per-ref bucket to be reported in, so they are validated here and a bad
 * row refuses the batch.
 */
export const DevicePushSchema = z.object({
  entries: z.array(z.unknown()).max(500).default([]),
  water: z.array(DeviceWaterSchema).max(100).default([]),
  weights: z.array(DeviceWeightSchema).max(100).default([]),
});
export type DevicePushInput = z.infer<typeof DevicePushSchema>;

export const DeviceRejectionSchema = z.object({
  clientRef: z.string(),
  reason: z.string(),
});
export type DeviceRejection = z.infer<typeof DeviceRejectionSchema>;

/**
 * Every list is a list of what the batch actually did, in arrival order.
 * `stale` carries the identifiers of writes that lost to a newer stored one — an
 * entry ref, or a day's `date` for water and weights, which have no ref.
 */
export const DevicePushResultSchema = z.object({
  accepted: z.array(z.string()),
  stale: z.array(z.string()),
  deleted: z.array(z.string()),
  water: z.array(z.string()),
  weights: z.array(z.string()),
  rejected: z.array(DeviceRejectionSchema),
});
export type DevicePushResult = z.infer<typeof DevicePushResultSchema>;

export const DeviceHandshakeSchema = z.object({
  protocol: z.literal(DEVICE_PROTOCOL),
  server: z.object({ kind: z.string(), version: z.string() }),
  capabilities: z.array(z.string()),
  /** the server's local day — a warning for the phone, never a correction */
  today: DateKeySchema,
  timezone: z.string(),
});
export type DeviceHandshake = z.infer<typeof DeviceHandshakeSchema>;

/**
 * The active plan's targets. `netCarbCeilingG` is part of the wire shape but
 * this server holds no net-carb ceiling, so it is always null here.
 */
export const DeviceTargetsSchema = z.object({
  kcal: z.number().finite(),
  proteinG: z.number().finite(),
  carbsG: z.number().finite(),
  fatG: z.number().finite(),
  netCarbCeilingG: z.number().finite().nullable(),
});
export type DeviceTargets = z.infer<typeof DeviceTargetsSchema>;

export const DevicePlanSchema = z.object({
  name: z.string(),
  weekStart: DateKeySchema,
});
export type DevicePlan = z.infer<typeof DevicePlanSchema>;

/** `targets` and `plan` are null when no plan is active — never zeroed. */
export const DeviceStateSchema = z.object({
  serverDate: DateKeySchema,
  targets: DeviceTargetsSchema.nullable(),
  plan: DevicePlanSchema.nullable(),
  waterGoalMl: z.number().finite(),
  /** the most recent weigh-in the server holds, or null when it has none */
  weightKg: z.number().finite().nullable(),
});
export type DeviceState = z.infer<typeof DeviceStateSchema>;

// ---- device.days — the reconcile read --------------------------------------

/** The contract's ceiling: the phone asks for the open day plus six. */
export const DEVICE_DAYS_MAX = 31;

const MS_PER_DAY = 86_400_000;

/** Inclusive day span of two YYYY-MM-DD keys; both are validated first. */
export function daySpan(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_PER_DAY + 1;
}

export const DeviceDaysInputSchema = z
  .object({
    from: DateKeySchema,
    to: DateKeySchema,
  })
  .refine((range) => range.from <= range.to, {
    message: 'from must not be after to',
    path: ['from'],
  })
  .refine((range) => daySpan(range.from, range.to) <= DEVICE_DAYS_MAX, {
    message: `a range of at most ${DEVICE_DAYS_MAX} days`,
    path: ['to'],
  });
export type DeviceDaysInput = z.infer<typeof DeviceDaysInputSchema>;

/**
 * One pushed entry as the server holds it: keyed by the phone's ref, carrying
 * the write time the phone last sent, and the totals the phone showed. Entries
 * with no ref are never returned — the phone cannot merge a row it cannot key.
 */
export const DeviceDayEntrySchema = z.object({
  clientRef: z.string(),
  /** the clientUpdatedAt the phone last sent, epoch ms — the merge ordering */
  updatedAt: z.number().int(),
  mealType: MealTypeSchema,
  name: z.string(),
  grams: z.number().finite().nullable(),
  quantityKind: DeviceDayQuantityKindSchema,
  portionName: z.string().nullable(),
  totals: DeviceTotalsSchema,
});
export type DeviceDayEntry = z.infer<typeof DeviceDayEntrySchema>;

/**
 * One day of the range. `waterMl` and `weightKg` are null when the server holds
 * nothing for that day (not reported), never a zero standing in for "unknown".
 */
export const DeviceDaySchema = z.object({
  date: DateKeySchema,
  entries: z.array(DeviceDayEntrySchema),
  /** refs this server no longer holds, so the phone drops its copy */
  deleted: z.array(z.string()),
  waterMl: z.number().finite().nullable(),
  weightKg: z.number().finite().nullable(),
});
export type DeviceDay = z.infer<typeof DeviceDaySchema>;

export const DeviceDaysSchema = z.object({
  serverDate: DateKeySchema,
  /** every day in the requested range, in order, empty days included */
  days: z.array(DeviceDaySchema),
});
export type DeviceDays = z.infer<typeof DeviceDaysSchema>;

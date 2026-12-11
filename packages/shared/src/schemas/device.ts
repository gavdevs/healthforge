import { z } from 'zod';

import { MealTypeSchema } from './diary';
import { DateKeySchema, MicroEntrySchema } from './foods';

// Lightfare device sync — protocol v1. The normative definition is the
// Lightfare repo's `docs/sync-protocol.md` (commit f75610b); the phone and this
// server are both tested against it, and a field whose meaning changes there is
// protocol 2. These objects are the server's wire contract: the device router
// validates with them and the phone's payloads are shaped from them.
//
// Dates are local calendar days (never timestamps), meal types are the diary's
// four (the phone maps BREAKFAST/LUNCH/DINNER/SNACKS itself), and numbers are
// canonical units only — grams, millilitres, kilograms.

/** This document's version. A client that sees another number pushes nothing. */
export const DEVICE_PROTOCOL = 1;

export const DEVICE_SERVER_KIND = 'healthforge';

/** What this server implements — the phone only uses what it advertises. */
export const DEVICE_CAPABILITIES = ['entries', 'water', 'weights', 'targets'] as const;

/** `clientRef` is opaque to the server, stable for the life of the entry. */
export const CLIENT_REF_MAX = 64;

export const ClientRefSchema = z.string().trim().min(1).max(CLIENT_REF_MAX);

/** The two quantity kinds the wire carries (quick adds stay a web/MCP thing). */
export const DeviceQuantityKindSchema = z.enum(['grams', 'portion']);

/**
 * The nutrient totals the phone showed for this entry — what the user saw, not
 * a per-100g vector. The server stores them verbatim and never re-resolves them
 * against its own food catalogue, so the two catalogues need not agree.
 */
export const DeviceSnapshotSchema = z.object({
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

export const DeviceEntryLogSchema = z.object({
  clientRef: ClientRefSchema,
  op: z.literal('log'),
  date: DateKeySchema,
  mealType: MealTypeSchema,
  name: z.string().trim().min(1).max(200),
  grams: z.number().finite().positive().max(100_000),
  quantityKind: DeviceQuantityKindSchema,
  /** display label for `quantityKind: "portion"`, e.g. "1 cup" */
  portionName: z.string().trim().min(1).max(64).nullish(),
  /**
   * The phone's pointer into its own catalogue. Accepted and deliberately not
   * resolved or stored — the entry's values are the snapshot above.
   */
  sourceRef: z.string().max(64).nullish(),
  snapshot: DeviceSnapshotSchema,
});
export type DeviceEntryLog = z.infer<typeof DeviceEntryLogSchema>;

export const DeviceEntryDeleteSchema = z.object({
  clientRef: ClientRefSchema,
  op: z.literal('delete'),
});
export type DeviceEntryDelete = z.infer<typeof DeviceEntryDeleteSchema>;

export const DeviceEntryOpSchema = z.discriminatedUnion('op', [
  DeviceEntryLogSchema,
  DeviceEntryDeleteSchema,
]);
export type DeviceEntryOp = z.infer<typeof DeviceEntryOpSchema>;

/** A day's water total. 0 is a measured zero; null would be "not reported". */
export const DeviceWaterSchema = z.object({
  date: DateKeySchema,
  ml: z.number().finite().nonnegative().max(50_000),
});
export type DeviceWater = z.infer<typeof DeviceWaterSchema>;

/** One weigh-in per day — the server upserts by (profile, date). */
export const DeviceWeightSchema = z.object({
  date: DateKeySchema,
  kg: z.number().finite().positive().max(500),
});
export type DeviceWeight = z.infer<typeof DeviceWeightSchema>;

/**
 * The push input stays deliberately loose on `entries`: the contract answers a
 * bad entry per ref in `rejected` instead of failing the batch, so the batch has
 * to reach the service even when a member fails `DeviceEntryOpSchema`. Each
 * entry is validated on its own inside `features/device/service.ts`. Water and
 * weights have no per-ref bucket to be reported in, so they are validated here
 * and a bad row refuses the batch.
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

/** Every list is a list of what the batch actually did, in arrival order. */
export const DevicePushResultSchema = z.object({
  accepted: z.array(z.string()),
  duplicates: z.array(z.string()),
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

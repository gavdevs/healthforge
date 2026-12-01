// Settings service: typed key→JSON rows. Defaults live in code (shared
// schemas), so a fresh database needs no seeding step.

import {
  DEFAULT_ENGINE_CONFIG,
  DEFAULT_TREND_CONFIG,
  DEFAULT_UNITS_DISPLAY,
  DEFAULT_WATER_CONFIG,
  type EngineConfig,
  EngineConfigSchema,
  type Goals,
  GoalsSchema,
  type SetGoalsInput,
  SetGoalsSchema,
  type TrendConfig,
  TrendConfigSchema,
  type UnitsDisplay,
  UnitsDisplaySchema,
  type WaterConfig,
  WaterConfigSchema,
  type WeightUnit,
  WeightUnitSchema,
} from '@healthforge/shared/schemas';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client';
import { settings } from '../../db/schema';

export async function getSetting<T>(db: Db, key: string, schema: z.ZodType<T>): Promise<T | null> {
  const rows = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
  if (rows.length === 0) return null;
  const parsed = schema.safeParse(rows[0]?.value);
  if (!parsed.success) {
    console.warn(`[settings] key "${key}" failed validation — using defaults`);
    return null;
  }
  return parsed.data;
}

export async function setSetting(db: Db, key: string, value: unknown): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
}

// ---- goals (the diary's simple settings-level bar — full plan lifecycle is P2) ----

export async function getGoals(db: Db): Promise<Goals> {
  return (await getSetting(db, 'goals', GoalsSchema)) ?? {};
}

export async function setGoals(db: Db, input: SetGoalsInput): Promise<Goals> {
  const validated = SetGoalsSchema.parse(input);
  await setSetting(db, 'goals', validated);
  return validated;
}

// ---- trend tunables (spec §7) ----

export async function getTrendConfig(db: Db): Promise<TrendConfig> {
  return (await getSetting(db, 'trend', TrendConfigSchema)) ?? DEFAULT_TREND_CONFIG;
}

export async function setTrendConfig(db: Db, input: TrendConfig): Promise<TrendConfig> {
  const merged = TrendConfigSchema.parse({ ...DEFAULT_TREND_CONFIG, ...input });
  await setSetting(db, 'trend', merged);
  return merged;
}

// ---- engine tunables (spec §7/§10.3: defaults, owner-tunable) ----

export async function getEngineConfig(db: Db): Promise<EngineConfig> {
  return (await getSetting(db, 'engine', EngineConfigSchema)) ?? DEFAULT_ENGINE_CONFIG;
}

export async function setEngineConfig(
  db: Db,
  input: { [K in keyof EngineConfig]?: EngineConfig[K] | undefined },
): Promise<EngineConfig> {
  const merged = EngineConfigSchema.parse({ ...DEFAULT_ENGINE_CONFIG, ...input });
  await setSetting(db, 'engine', merged);
  return merged;
}

// ---- display units (storage stays metric) ----

// One `units` settings row (P12): `display` is the US/metric preference that
// every readout honours; `weight` is kept as the older explicit override so a
// pre-P12 row keeps answering, and is written alongside display so the two
// never disagree.
const UnitsSchema = z.object({
  display: UnitsDisplaySchema.default('us'),
  weight: WeightUnitSchema.optional(),
});

export async function getUnitsDisplay(db: Db): Promise<UnitsDisplay> {
  return (await getSetting(db, 'units', UnitsSchema))?.display ?? DEFAULT_UNITS_DISPLAY;
}

export async function setUnitsDisplay(db: Db, display: UnitsDisplay): Promise<UnitsDisplay> {
  const current = (await getSetting(db, 'units', UnitsSchema)) ?? {
    display: DEFAULT_UNITS_DISPLAY,
  };
  const merged = UnitsSchema.parse({
    ...current,
    display,
    weight: display === 'us' ? 'lb' : 'kg',
  });
  await setSetting(db, 'units', merged);
  return merged.display;
}

export async function getWeightUnit(db: Db): Promise<WeightUnit> {
  const stored = await getSetting(db, 'units', UnitsSchema);
  if (stored?.weight !== undefined) return stored.weight;
  // no explicit weight override: the display preference decides
  return (stored?.display ?? DEFAULT_UNITS_DISPLAY) === 'us' ? 'lb' : 'kg';
}

export async function setWeightUnit(db: Db, unit: WeightUnit): Promise<WeightUnit> {
  const current = (await getSetting(db, 'units', UnitsSchema)) ?? {
    display: DEFAULT_UNITS_DISPLAY,
  };
  const merged = UnitsSchema.parse({
    ...current,
    weight: unit,
    display: unit === 'lb' ? 'us' : 'metric',
  });
  await setSetting(db, 'units', merged);
  return merged.weight ?? unit;
}

// ---- water goal (FR-7 — the daily bar's target) ----

export async function getWaterConfig(db: Db): Promise<WaterConfig> {
  return (await getSetting(db, 'water', WaterConfigSchema)) ?? DEFAULT_WATER_CONFIG;
}

export async function setWaterConfig(db: Db, input: WaterConfig): Promise<WaterConfig> {
  const validated = WaterConfigSchema.parse(input);
  await setSetting(db, 'water', validated);
  return validated;
}

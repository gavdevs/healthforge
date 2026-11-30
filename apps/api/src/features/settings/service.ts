// Settings service: typed key→JSON rows. Defaults live in code (shared
// schemas), so a fresh database needs no seeding step.

import { eq } from 'drizzle-orm';
import { z } from 'zod';

import type { Db } from '../../db/client';
import { settings } from '../../db/schema';
import {
  DEFAULT_TREND_CONFIG,
  GoalsSchema,
  SetGoalsSchema,
  TrendConfigSchema,
  WeightUnitSchema,
  type Goals,
  type SetGoalsInput,
  type TrendConfig,
  type WeightUnit,
} from '@healthforge/shared/schemas';

export async function getSetting<T>(db: Db, key: string, schema: z.ZodType<T>): Promise<T | null> {
  const rows = await db.select().from(settings).where(eq(settings.key, key)).limit(1);
  if (rows.length === 0) return null;
  const parsed = schema.safeParse(rows[0]!.value);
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

// ---- display units (storage stays metric) ----

const UnitsSchema = z.object({ weight: WeightUnitSchema });

export async function getWeightUnit(db: Db): Promise<WeightUnit> {
  return (await getSetting(db, 'units', UnitsSchema))?.weight ?? 'kg';
}

export async function setWeightUnit(db: Db, unit: WeightUnit): Promise<WeightUnit> {
  const current = (await getSetting(db, 'units', UnitsSchema)) ?? { weight: 'kg' };
  const merged = UnitsSchema.parse({ ...current, weight: unit });
  await setSetting(db, 'units', merged);
  return merged.weight;
}

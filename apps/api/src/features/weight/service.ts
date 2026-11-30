// Weight logging (FR-4) + trend (spec §7 trend only). Raw entries are stored;
// the trend is always computed via the shared implementation — never stored
// as truth. One weigh-in per day (unique profile+date, upsert on re-weigh).

import { eq } from 'drizzle-orm';
import { addDays, todayKey, weightTrend, type WeightTrend } from '@healthforge/shared/utils';
import type { WeightLogInput, WeightUnit } from '@healthforge/shared/schemas';

import type { Db } from '../../db/client';
import { weightEntries } from '../../db/schema';

import { getTrendConfig, getWeightUnit } from '../settings/service';

export interface WeightEntryView {
  id: number;
  date: string;
  kg: number;
  notes: string | null;
}

export interface WeightSeries {
  unit: WeightUnit;
  days: number;
  entries: WeightEntryView[];
  trend: WeightTrend;
  /** latest raw weigh-in, when one exists */
  latest: WeightEntryView | null;
}

export async function logWeight(db: Db, input: WeightLogInput): Promise<WeightEntryView> {
  await db
    .insert(weightEntries)
    .values({ date: input.date, kg: input.kg, notes: input.notes ?? null })
    .onConflictDoUpdate({
      target: [weightEntries.profileId, weightEntries.date],
      set: { kg: input.kg, notes: input.notes ?? null, updatedAt: new Date() },
    });
  const rows = await db
    .select()
    .from(weightEntries)
    .where(eq(weightEntries.date, input.date))
    .limit(1);
  const row = rows[0]!;
  return { id: row.id, date: row.date, kg: row.kg, notes: row.notes };
}

export async function weightSeries(db: Db, days: number): Promise<WeightSeries> {
  const cutoff = addDays(todayKey(), -days);
  const rows = await db.select().from(weightEntries);
  const inRange = rows
    .filter((r) => r.date >= cutoff)
    .sort((a, b) => a.date.localeCompare(b.date));
  const entries: WeightEntryView[] = inRange.map((r) => ({
    id: r.id,
    date: r.date,
    kg: r.kg,
    notes: r.notes,
  }));

  const config = await getTrendConfig(db);
  const trend = weightTrend(
    entries.map((e) => ({ date: e.date, kg: e.kg })),
    config.halfLifeDays,
    config.rateWindowDays,
  );

  return {
    unit: await getWeightUnit(db),
    days,
    entries,
    trend,
    latest: entries.length > 0 ? entries[entries.length - 1]! : null,
  };
}

// Domain tables per the master spec §5 — P1 subset (foods, diary, weight,
// settings). Drizzle conventions mirror mealforge's schema.ts: auto-increment
// integer ids, timestamp_ms columns, JSON-mode text, partial/unique indexes.
//
// The FTS5 search indexes (food_fts, food_fts_trigram) live as raw SQL in
// migration 0002 alongside this drizzle-managed schema — drizzle does not
// manage virtual tables (spec §4).
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type { MicroVector, Per100gValues } from '@healthforge/shared/utils';

/** Snapshot captured at log time (spec §5 snapshot rule). */
export interface EntrySnapshot {
  name: string;
  brand: string | null;
  provenance: 'lab' | 'label' | 'user';
  nutrientCount: number;
  /** per-100g values the entry was computed from; null for quick entries */
  per100g: Per100gValues | null;
  micros: MicroVector;
}

export const foods = sqliteTable(
  'foods',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    // single-user v1; the column exists so a second profile is additive (§3.1)
    profileId: integer('profile_id').notNull().default(1),
    // 'usda' | 'off' | 'user' (recipe arrives with the P5 bridge)
    source: text('source').notNull(),
    // USDA fdcId / OFF id-or-barcode; null for user foods
    sourceRef: text('source_ref'),
    barcode: text('barcode'),
    name: text('name').notNull(),
    brand: text('brand'),
    // 'lab' (analytical) | 'label' (manufacturer/crowd label) | 'user'
    provenance: text('provenance').notNull(),
    nutrientCount: integer('nutrient_count').notNull().default(0),
    // per-100g core values — label foods legitimately lack fields (§2.6)
    kcal: real('kcal'),
    proteinG: real('protein_g'),
    carbsG: real('carbs_g'),
    fatG: real('fat_g'),
    fiberG: real('fiber_g'),
    sugarG: real('sugar_g'),
    sodiumMg: real('sodium_mg'),
    // full nutrient vector beyond the core: canonical key → {name, unit, value}
    micros: text('micros', { mode: 'json' }).$type<MicroVector>().notNull().default({}),
    // named portions, e.g. { name: "1 cup", grams: 226 }
    portions: text('portions', { mode: 'json' })
      .$type<Array<{ name: string; grams: number }>>()
      .notNull()
      .default([]),
    // staff-verified equivalents do not exist here yet; user foods stay false
    verified: integer('verified', { mode: 'boolean' }).notNull().default(false),
    // extra searchable terms: brand, barcode, category, alternate names
    searchText: text('search_text').notNull().default(''),
    isFavorite: integer('is_favorite', { mode: 'boolean' }).notNull().default(false),
    useCount: integer('use_count').notNull().default(0),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // cache-on-selection is idempotent: re-selecting the same API food hits
    // this index instead of re-fetching. SQLite treats NULL sourceRefs as
    // distinct, so multiple user foods are fine.
    uniqueIndex('foods_source_ref_unique').on(t.source, t.sourceRef),
    index('foods_barcode_idx').on(t.barcode),
  ],
);

export const diaryEntries = sqliteTable(
  'diary_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    // user-local calendar date, "YYYY-MM-DD"
    date: text('date').notNull(),
    // 'breakfast' | 'lunch' | 'dinner' | 'snack'
    mealType: text('meal_type').notNull(),
    // null for quick entries
    foodId: integer('food_id').references(() => foods.id),
    // 'grams' | 'portion' | 'quick'
    quantityKind: text('quantity_kind').notNull(),
    grams: real('grams'),
    // the portion name actually used, e.g. "1 cup"
    portionName: text('portion_name'),
    // name + per-100g values + micros captured at log time — later food-DB
    // edits never rewrite history (snapshot rule, spec §5)
    snapshot: text('snapshot', { mode: 'json' }).$type<EntrySnapshot>().notNull(),
    // computed & stored at log time from the snapshot
    kcal: real('kcal').notNull(),
    proteinG: real('protein_g').notNull().default(0),
    carbsG: real('carbs_g').notNull().default(0),
    fatG: real('fat_g').notNull().default(0),
    fiberG: real('fiber_g').notNull().default(0),
    sugarG: real('sugar_g').notNull().default(0),
    sodiumMg: real('sodium_mg').notNull().default(0),
    // 'web' | 'mcp' — the MCP logging tools arrive in P2
    source: text('source').notNull().default('web'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index('diary_entries_date_idx').on(t.date)],
);

export const weightEntries = sqliteTable(
  'weight_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    date: text('date').notNull(),
    // storage is always kg; lb is a display unit only (FR-4)
    kg: real('kg').notNull(),
    notes: text('notes'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // one weigh-in per day — re-weighing updates the day's row
    uniqueIndex('weight_entries_profile_date_unique').on(t.profileId, t.date),
  ],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  // JSON value; typed accessors validate per key
  value: text('value', { mode: 'json' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

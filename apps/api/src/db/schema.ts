// Domain tables per the master spec §5 — P3 adds the workout half (plans,
// logs, the exercise library). Drizzle conventions mirror mealforge's
// schema.ts: auto-increment integer ids, timestamp_ms columns, JSON-mode
// text, partial/unique indexes.
//
// The FTS5 search indexes (food_fts, food_fts_trigram) live as raw SQL in
// migration 0002 alongside this drizzle-managed schema — drizzle does not
// manage virtual tables (spec §4).

import type {
  FastProtocol,
  FoodSource,
  LoggedExercise,
  MacroTargets,
  PerDayTargets,
  WorkoutPlanWeek,
} from '@healthforge/shared/schemas';
import type { CarbohydrateBasis, MicroVector, Per100gValues } from '@healthforge/shared/utils';
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/** Snapshot captured at log time (spec §5 snapshot rule). */
export interface EntrySnapshot {
  name: string;
  brand: string | null;
  provenance: 'lab' | 'label' | 'user' | 'recipe';
  nutrientCount: number;
  /** per-100g values the entry was computed from; null for quick entries */
  per100g: Per100gValues | null;
  micros: MicroVector;
  carbohydrateBasis?: CarbohydrateBasis | undefined;
  /** Optional for snapshots saved before the entry label. Kept when copied. */
  foodSource?: { provider: FoodSource; reference: string | null };
  /** The citation the food carried when logged; absent on older snapshots. */
  sourceUrl?: string | null;
  capturedAt?: string;
  /** Reported amounts for quick entries. Old quick snapshots lacked presence information. */
  quickNutrition?: {
    proteinG?: number | undefined;
    carbsG?: number | undefined;
    fatG?: number | undefined;
    fiberG?: number | undefined;
    sodiumMg?: number | undefined;
    sugarAlcoholG?: number | undefined;
  };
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
    // the vendor nutrition page a custom food was cited from (0011 migration);
    // NULL for every row that was not created with a citation
    sourceUrl: text('source_url'),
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
    // Lightfare sync (contract v1 rev 2, migration 0009): the phone's opaque
    // per-entry ref — max 64 chars — and the phone-clock time of its last change,
    // epoch ms. A row this server logs carries `hf:<id>:<created_at>` from the
    // insert (db/refs.ts) so the phone can key it; `client_updated_at` stays NULL
    // until the phone edits it.
    clientRef: text('client_ref'),
    clientUpdatedAt: integer('client_updated_at'),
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
  (t) => [
    index('diary_entries_date_idx').on(t.date),
    // one row per client ref per profile — the device push's retry-safety is
    // enforced here, not by a read-then-write check (contract v1). Partial so
    // the NULL refs of rows logged by this server never collide.
    uniqueIndex('diary_entries_client_ref_unique')
      .on(t.profileId, t.clientRef)
      .where(sql`${t.clientRef} IS NOT NULL`),
  ],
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
    // Lightfare sync: the phone-clock time of the pushed weigh-in (epoch ms);
    // NULL for a weigh-in logged here. Read only by the device surface's
    // `stale` rule — no existing procedure selects it.
    clientUpdatedAt: integer('client_updated_at'),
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

// FR-8 nutrition plan lifecycle: Coach pushes a weekly plan; exactly one is
// active (partial unique index, mealforge's meal_plans pattern); history is
// preserved with a per-day planned-vs-actual adherence overlay.
export const nutritionPlans = sqliteTable(
  'nutrition_plans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    // null = unnamed; the UI shows "Plan {id}"
    name: text('name'),
    // 'active' | 'completed'
    status: text('status').notNull().default('active'),
    // user-local date key the targets start applying from
    weekStart: text('week_start').notNull(),
    // JSON: { kcal, proteinG, carbsG, fatG }
    targets: text('targets', { mode: 'json' }).$type<MacroTargets>().notNull(),
    // JSON: date → partial targets inside the plan week
    perDay: text('per_day', { mode: 'json' }).$type<PerDayTargets>().notNull().default({}),
    proteinFloorG: real('protein_floor_g'),
    // signed goal rate the engine suggests around (kg/week)
    rateGoalKgPerWeek: real('rate_goal_kg_per_week'),
    // plain-language reasoning, stored verbatim (FR-8)
    rationale: text('rationale').notNull(),
    // 'coach' (MCP) | 'manual' (web/tRPC) | 'auto' (future engine mode)
    pushedBy: text('pushed_by').notNull().default('coach'),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    // why it stopped being active: 'rollover' | 'push' | 'manual' | 'mcp'.
    // Every write that sets status = 'completed' records its own reason, so a
    // diary that falls back to settings goals can always say what happened.
    // NULL on rows archived before the trail existed (0019) — never guessed.
    completedReason: text('completed_reason'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // the household tracks against exactly one active plan at a time —
    // pushNutritionPlan archives the prior active row in the same tx
    uniqueIndex('nutrition_plans_one_active').on(t.status).where(sql`${t.status} = 'active'`),
  ],
);

// Time-off windows (spec §7 guardrails): excluded from the engine's averages
// and flagged in the weekly summary instead of dragging the estimate.
export const timeOffWindows = sqliteTable('time_off_windows', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  profileId: integer('profile_id').notNull().default(1),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  label: text('label').notNull(),
  notes: text('notes'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

// FR-10 workout plan lifecycle: Coach pushes a structured block — weeks →
// sessions → exercises with set specs — and exactly one plan is active
// (partial unique index, the mealforge pattern the nutrition plans use). The
// weeks JSON anchors on startDate; sessions position by dayOffset 0–6.
export const workoutPlans = sqliteTable(
  'workout_plans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    // null = unnamed; the UI shows "Block {id}"
    name: text('name'),
    // 'active' | 'completed'
    status: text('status').notNull().default('active'),
    // user-local date the plan's week 1 begins — the week-grid anchor
    startDate: text('start_date').notNull(),
    // JSON: weeks → sessions → exercises (spec §5 "Coach's structure, verbatim")
    weeks: text('weeks', { mode: 'json' }).$type<WorkoutPlanWeek[]>().notNull(),
    // plain-language reasoning, stored verbatim (FR-10)
    rationale: text('rationale').notNull(),
    // 'coach' (MCP) | 'manual' (web/tRPC)
    pushedBy: text('pushed_by').notNull().default('coach'),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // one active block at a time — pushWorkoutPlan archives the prior active
    // row in the same transaction (nutrition_plans' pattern)
    uniqueIndex('workout_plans_one_active').on(t.status).where(sql`${t.status} = 'active'`),
  ],
);

// The exercise library (spec §2.7: our own table, seeded with a starter set —
// no community wiki). Stats resolve muscle groups by id, then name.
export const exercises = sqliteTable(
  'exercises',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    name: text('name').notNull(),
    // JSON string array of fine muscle tags, e.g. ["chest","triceps","front-delts"]
    muscleGroups: text('muscle_groups', { mode: 'json' }).$type<string[]>().notNull().default([]),
    // the card's per-movement band setup — 'singled' | 'doubled' | null.
    // Authority copied verbatim; never derived from a teaching rule.
    setup: text('setup'),
    // JSON number[] parallel to muscleGroups; NULL = every tag counts 1.0.
    // The migration writes 1/3 for a legacy collapsed `shoulders` tag.
    muscleGroupShares: text('muscle_group_shares', { mode: 'json' }).$type<number[]>(),
    // JSON string array, e.g. ["barbell"]
    equipment: text('equipment', { mode: 'json' }).$type<string[]>().notNull().default([]),
    // the authored how-to (migration 0015): our own words, written as a
    // markdown ordered list of steps, and 2–4 short cues. NULL until the
    // guide seed fills the row — the detail read reports the gap instead of
    // inventing text.
    instructionsMd: text('instructions_md'),
    cuesMd: text('cues_md'),
    // the vendor's demonstration clip and where it came from
    demoUrl: text('demo_url'),
    demoSource: text('demo_source'),
    // 'linked' = the URL only; 'local' = the owner's media pack holds it
    demoMedia: text('demo_media'),
    // provenance of the movement row itself
    source: text('source'),
    sourceUrl: text('source_url'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex('exercises_profile_name_unique').on(t.profileId, t.name)],
);

// Actuals (spec §5): one row per logged session. Rows against a planned
// session carry the (planId, weekIndex, sessionIndex) identity and are
// upserted — re-logging replaces, never duplicates.
export const workoutLogs = sqliteTable(
  'workout_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    // user-local calendar date the session happened, "YYYY-MM-DD"
    date: text('date').notNull(),
    // the planned session this log fulfils (all three, or all null)
    planId: integer('plan_id').references(() => workoutPlans.id),
    weekIndex: integer('week_index'),
    sessionIndex: integer('session_index'),
    sessionTitle: text('session_title').notNull(),
    // JSON: actual sets {reps, kg, rpe} per exercise (spec §5)
    exercises: text('exercises', { mode: 'json' }).$type<LoggedExercise[]>().notNull(),
    durationMin: real('duration_min'),
    notes: text('notes'),
    // the archived Health Connect session this log matched (0013), else NULL
    healthSessionId: integer('health_session_id'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index('workout_logs_date_idx').on(t.date),
    // the guided log's retry-safety: re-logging a planned session replaces
    uniqueIndex('workout_logs_plan_session_unique').on(t.planId, t.weekIndex, t.sessionIndex),
    // the archive lookup: which log (if any) a session was matched to
    index('workout_logs_health_session_idx').on(t.healthSessionId),
  ],
);

// ---- the normalized workout session tree (migration 0017) ----
//
// docs/plans/workouts-rebuild.md §8. The old path stored a whole session as one
// JSON column, so a half-finished session had nowhere to live and re-logging
// replaced the row. These four tables replace that: a session that can be open,
// an exercise slot, the set row the owner touches, and the band stack that is
// the load.
//
// `workout_logs` is NOT replaced — it stays the untouched archive of what was
// logged before this schema existed, and `legacy_log_id` links a migrated
// session back to its row so the mapping is auditable both ways. Migration
// `0017_workout_sessions.sql` creates these tables; the additive backfill lives
// in `./migrate-workout-logs.ts`.

/**
 * One session. `ref` is a client-minted uuid and the resume key: opening the
 * same ref twice upserts, so a reload or a retry never creates a second
 * session. `status` walks active → paused → active → complete | abandoned, and
 * `version` is the compare-and-set token those transitions carry.
 */
export const workoutSessions = sqliteTable(
  'workout_sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    /** client-minted uuid v4; 'legacy:<id>' for a row migrated from workout_logs */
    ref: text('ref').notNull(),
    /** user-local calendar date key, "YYYY-MM-DD" */
    date: text('date').notNull(),
    /** the planned session this fulfils (all three, or all null) */
    planId: integer('plan_id').references(() => workoutPlans.id),
    weekIndex: integer('week_index'),
    sessionIndex: integer('session_index'),
    /** 'Upper A' | 'One set' — the title the session was opened with */
    title: text('title').notNull(),
    /** 'active' | 'paused' | 'complete' | 'abandoned' */
    status: text('status').notNull().default('active'),
    /** CAS token for the status transitions; a stale write gets a 409 */
    version: integer('version').notNull().default(0),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    endedAt: integer('ended_at', { mode: 'timestamp_ms' }),
    durationMin: real('duration_min'),
    /** the felt half of the effort calibration, 0–10; measured stays separate */
    feltRpe: real('felt_rpe'),
    notes: text('notes'),
    /** the archived Health Connect session this matched (0013), if any */
    healthSessionId: integer('health_session_id'),
    /** the workout_logs row this session was migrated from (§8.5) */
    legacyLogId: integer('legacy_log_id'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // the resume key: reopening by ref can never create a second session
    uniqueIndex('workout_sessions_ref').on(t.ref),
    // one live session per planned slot; abandoning frees it
    uniqueIndex('workout_sessions_slot')
      .on(t.planId, t.weekIndex, t.sessionIndex)
      .where(sql`${t.planId} IS NOT NULL AND ${t.status} <> 'abandoned'`),
    // one measured recording, one session (0019): the link's home is this column,
    // so two sessions can never claim the same Health Connect recording. NULL —
    // "no measured session" — is most rows, and the partial index skips it.
    uniqueIndex('workout_sessions_health_session_unique')
      .on(t.healthSessionId)
      .where(sql`${t.healthSessionId} IS NOT NULL`),
    // every read that resolves a link joins the archive to the tree through this
    index('workout_sessions_legacy_log_idx')
      .on(t.legacyLogId)
      .where(sql`${t.legacyLogId} IS NOT NULL`),
  ],
);

/**
 * The exercise slot inside a session. `name` is denormalised on purpose: the
 * log must survive a library edit, so renaming an `exercises` row never rewrites
 * history. `exerciseId` is the link when one existed, and NULL when the owner
 * typed a movement the library did not hold.
 */
export const workoutSessionExercises = sqliteTable(
  'workout_session_exercises',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: integer('session_id')
      .notNull()
      .references(() => workoutSessions.id, { onDelete: 'cascade' }),
    /** 0-based slot, stable for the session's lifetime */
    position: integer('position').notNull(),
    exerciseId: integer('exercise_id').references(() => exercises.id),
    /** the movement's name as logged — never re-read from the library */
    name: text('name').notNull(),
    targetSets: integer('target_sets'),
    /** the prescription's reps expression, kept verbatim ('8' | '8–12') */
    targetReps: text('target_reps'),
    targetLoad: text('target_load'),
    targetRpe: real('target_rpe'),
    notes: text('notes'),
  },
  (t) => [uniqueIndex('workout_session_exercises_position_unique').on(t.sessionId, t.position)],
);

/**
 * The set — the row the owner touches. `(session_exercise_id, position)` is the
 * idempotency key for the write path: a retry is a no-op, an edit is an update,
 * and a logged set is corrected in place rather than deleted.
 *
 * A set is one kind of load: a positive `kg` OR a band stack, never both, and
 * a bodyweight set records `kg = 0` (zero is never presented as a measured
 * load). The force columns are a snapshot of the model at compute time —
 * `force_method` versions it — and `force_basis` says why a band set has no
 * number instead of leaving a silent null.
 *
 * The stack setup is entered ONCE for the whole set (0018, plan §13): "when I'm
 * stacking bars, I don't want to enter doubled, attachment, orientation, spacers
 * for each band." Attachments are the plural list in `workoutSetAttachments`,
 * not a column here. `setupVariance` is the one-way legacy flag: a set migrated
 * from a stack whose entries disagreed keeps `setupVariance = 1` and every
 * entry's setup verbatim in `legacyBandSetup`, because there is nowhere else for
 * a per-band disagreement to live now. Read the flag before recomputing a force
 * interval — a varianced set's per-band `doubled` is only in that JSON.
 */
export const workoutSets = sqliteTable(
  'workout_sets',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionExerciseId: integer('session_exercise_id')
      .notNull()
      .references(() => workoutSessionExercises.id, { onDelete: 'cascade' }),
    /** 0-based position; stable across retries */
    position: integer('position').notNull(),
    /** 'pending' | 'logged' | 'skipped' */
    state: text('state').notNull().default('pending'),
    /** actual reps; 0 is a legal recorded attempt, null means not recorded */
    reps: integer('reps'),
    /** the mass, kg everywhere (bodyweight = 0, never negative) */
    kg: real('kg'),
    /** reps in reserve, 0 = failure; independent of rpe */
    rir: real('rir'),
    rpe: real('rpe'),
    /** 1 = the whole stack is doubled (a copy count, never a second band row) */
    doubled: integer('doubled').notNull().default(0),
    /** 'longways' | 'shortways' | 'unknown' | 'not_applicable' — once per set */
    orientation: text('orientation'),
    /** spacer count 0–8, a count only — no geometry */
    spacers: integer('spacers'),
    /** the platform the stack is rigged on, when it is a catalog row */
    platformId: integer('platform_id').references(() => equipment.id),
    /** rope loops through the handle/bar, a count */
    ropeLoops: integer('rope_loops'),
    /** 1 = migrated from a disagreeing legacy stack; the truth is `legacyBandSetup` */
    setupVariance: integer('setup_variance').notNull().default(0),
    /** JSON: every stored band's (equipmentId, doubled, orientation, attachment, spacers) */
    legacyBandSetup: text('legacy_band_setup'),
    /** tempo phases — independently recorded, never inferred from rpe */
    cadenceDownS: real('cadence_down_s'),
    cadencePauseS: real('cadence_pause_s'),
    cadenceUpS: real('cadence_up_s'),
    /** the rep's sweep, mm — null when the basis is missing */
    romMm: real('rom_mm'),
    /** the model interval at the ROM ends, newtons (canonical units) */
    forceLoN: real('force_lo_n'),
    forceHiN: real('force_hi_n'),
    /** reps × ∫F dλ·L0, joules */
    workJ: real('work_j'),
    /** the elongation the interval was taken at */
    lambdaLo: real('lambda_lo'),
    lambdaHi: real('lambda_hi'),
    /** 'neo_hookean_v1' | null — a future measured curve gets its own tag */
    forceMethod: text('force_method'),
    /** 'complete' | 'rom_missing' | 'spec_missing' | 'model_missing' */
    forceBasis: text('force_basis'),
    computedAt: integer('computed_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex('workout_sets_position_unique').on(t.sessionExerciseId, t.position)],
);

/**
 * One band of a set's stack — identity and order only (0018, plan §13). The
 * setup lives once on the set, so there is nothing here but which band, in what
 * order, and (through the unique rule) how many copies. `equipment_id` is the
 * equipment row — the identity that is the truth, never the band's printed name.
 * Two of the same band is the set's `doubled = 1`, not a second row.
 */
export const workoutSetBands = sqliteTable(
  'workout_set_bands',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    setId: integer('set_id')
      .notNull()
      .references(() => workoutSets.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    equipmentId: integer('equipment_id')
      .notNull()
      .references(() => equipment.id),
  },
  (t) => [uniqueIndex('workout_set_bands_equipment_unique').on(t.setId, t.equipmentId)],
);

/**
 * What a set is attached to, as an ordered list (0018, plan §13): the owner can
 * have "a bar plus a door anchor, or a handle plus a door anchor". One row is the
 * common case and two must read as "bar + door anchor", so `position` is the
 * reading order. `attachment` is the closed vocabulary
 * `bar | handle | plate | foot | door_anchor | rope | other`; `label` carries the
 * owner's own words for `other`, so the vocabulary can grow without another
 * migration. `equipment_id` is optional and names the real catalog row when the
 * implement has one (a specific bar becomes distinguishable later without
 * changing shape again). Attachments add no force to the model — they change the
 * geometry, which is why the ROM basis is remembered per combination.
 */
export const workoutSetAttachments = sqliteTable(
  'workout_set_attachments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    setId: integer('set_id')
      .notNull()
      .references(() => workoutSets.id, { onDelete: 'cascade' }),
    /** 0-based reading order: 'bar' then 'door_anchor' renders "bar + door anchor" */
    position: integer('position').notNull(),
    /** 'bar' | 'handle' | 'plate' | 'foot' | 'door_anchor' | 'rope' | 'other' */
    attachment: text('attachment').notNull(),
    /** the catalog row, when the implement exists (K Bar, handles, plate) */
    equipmentId: integer('equipment_id').references(() => equipment.id),
    /** the owner's own words for 'other' */
    label: text('label'),
  },
  (t) => [uniqueIndex('workout_set_attachments_position_unique').on(t.setId, t.position)],
);

// Health Connect sessions archived by the phone (0013, plan §6C). A session
// from the device is raw measured data: missing values stay NULL rather than
// becoming 0, and `(source, start_at)` is the idempotency key. `strain` is
// device-reported (Whoop/Edge 0–21), copied verbatim and never normalized —
// the Edge export parser is deferred (plan §6C.4).
export const healthSessions = sqliteTable(
  'health_sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    source: text('source').notNull(),
    // session window, epoch milliseconds (UTC instants)
    startAt: integer('start_at', { mode: 'timestamp_ms' }).notNull(),
    endAt: integer('end_at', { mode: 'timestamp_ms' }).notNull(),
    avgHr: real('avg_hr'),
    maxHr: real('max_hr'),
    // the device's daily resting HR, as reported
    restingHr: real('resting_hr'),
    kcal: real('kcal'),
    strain: real('strain'),
    // JSON array of 5 minute counts (HR zones 1..5)
    zoneMinutes: text('zone_minutes', { mode: 'json' }).$type<number[] | null>(),
    hrSamplesRef: text('hr_samples_ref'),
    rawRef: text('raw_ref'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // replaying a batch refreshes one row instead of appending
    uniqueIndex('health_sessions_source_start_unique').on(t.source, t.startAt),
    index('health_sessions_start_at_idx').on(t.startAt),
  ],
);

// The if-then ritual (card t_9692af91, plan §4A): one row per training day —
// "if Tuesday after work → Push" — upserted by the coach and rendered verbatim
// by the Today surface. One row per (profile, day) means a re-set replaces the
// day instead of stacking a second intention on it.
export const ifThenPlans = sqliteTable(
  'if_then_plans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    /** ISO weekday index: 0 = Monday … 6 = Sunday */
    dayOfWeek: integer('day_of_week').notNull(),
    /** the situational trigger, in Coach's own words */
    cue: text('cue').notNull(),
    /** what happens when the cue fires — the session or the minimum */
    action: text('action').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex('if_then_plans_day_unique').on(t.profileId, t.dayOfWeek)],
);

// Coach's notes (card t_9692af91): append-only commentary attached to a
// session or a movement. No update or delete path exists — a note never
// rewrites a logged set, it only sits beside it.
export const coachNotes = sqliteTable(
  'coach_notes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    /** the session's calendar date (the daily log's own date key) */
    date: text('date').notNull(),
    /** the logged session the note is about, when there is one */
    workoutLogId: integer('workout_log_id').references(() => workoutLogs.id),
    sessionTitle: text('session_title'),
    /** the movement inside the session the note is about, when narrower */
    exerciseName: text('exercise_name'),
    note: text('note').notNull(),
    author: text('author').notNull().default('coach'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index('coach_notes_date_idx').on(t.date),
    index('coach_notes_log_idx').on(t.workoutLogId),
  ],
);

// FR-5 progress entries (spec §2.8/§5): a dated entry per day holding up to
// three pose-tagged photos (one per pose — a re-upload replaces the pose's
// row and its files) plus optional tape metrics via body_metrics, joined by
// date. Photos live on disk next to the SQLite file; these rows carry bare
// filenames only.
export const progressEntries = sqliteTable(
  'progress_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    // user-local calendar date, "YYYY-MM-DD" — one entry per day
    date: text('date').notNull(),
    notes: text('notes'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // a day is the record (MacroFactor's dated Body-Metrics entry)
    uniqueIndex('progress_entries_profile_date_unique').on(t.profileId, t.date),
  ],
);

export const progressPhotos = sqliteTable(
  'progress_photos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    entryId: integer('entry_id')
      .notNull()
      .references(() => progressEntries.id, { onDelete: 'cascade' }),
    // 'front' | 'side' | 'back'
    pose: text('pose').notNull(),
    // bare filename inside the photos dir (UUID-named; original names never stored)
    path: text('path').notNull(),
    thumbPath: text('thumb_path').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // up to one photo per pose per entry — re-upload replaces in place
    uniqueIndex('progress_photos_entry_pose_unique').on(t.entryId, t.pose),
  ],
);

// Tape/% metrics (spec §5: date, metric, value — "joined with photos" by
// date, not by entry id, so they survive an entry's photos being deleted).
export const bodyMetrics = sqliteTable(
  'body_metrics',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    date: text('date').notNull(),
    // catalog key (shared BODY_METRICS): waist, hip, chest, arm, thigh, calf,
    // neck, bodyFatPct — display units live with the catalog, not here
    metric: text('metric').notNull(),
    // cm or %, always positive
    value: real('value').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // one reading per metric per date — a repeat replaces (retry-safe)
    uniqueIndex('body_metrics_profile_date_metric_unique').on(t.profileId, t.date, t.metric),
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

// ---- P18 band equipment: user-authored rows, no bundled catalog ----
//
// A band carries its force spec (minForceN..maxForceN over
// restLengthMm..maxElongationMm) flattened into columns for future picker
// sorting; every other kind leaves them NULL. Values are estimates the
// owner copies off the band's printed labeling or measures.
export const equipment = sqliteTable(
  'equipment',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').default(1).notNull(),
    label: text('label').notNull(),
    kind: text('kind').default('band').notNull(),
    minForceN: real('min_force_n'),
    maxForceN: real('max_force_n'),
    restLengthMm: real('rest_length_mm'),
    maxElongationMm: real('max_elongation_mm'),
    // Published dimensions, inches — bands only; the three plates publish none.
    lengthIn: real('length_in'),
    widthIn: real('width_in'),
    thicknessIn: real('thickness_in'),
    // The published SINGLED lbf rating — a label value, not a curve point.
    ratedLbfMin: real('rated_lbf_min'),
    ratedLbfMax: real('rated_lbf_max'),
    // Platforms: published working load and the manufacturer's routing/handling.
    workingLoadLbf: real('working_load_lbf'),
    routing: text('routing'),
    handling: text('handling'),
    // Seeded-row notes: latex layers, the published rating the model is
    // calibrated to, the 3× stretch ceiling — one line the equipment card shows.
    notes: text('notes'),
    // ---- band force model v2 (migration 0016) ----
    // F(λ) = C·(λ − 1/λ²), C calibrated so F(λ_hi) = ratedLbfMax. C is derived,
    // never measured; a future measured curve replaces forceModel wholesale.
    stiffnessLbf: real('stiffness_lbf'),
    // The extension ratio the rated max applies at — the manual's 3.0 ceiling.
    lambdaHi: real('lambda_hi'),
    // The bottom-of-range ratio: F(lambdaLo) is the model's prediction of the
    // published rated minimum.
    lambdaLo: real('lambda_lo'),
    // How lambdaLo was arrived at: 'ratio_half_force' (solved from the 2:1
    // rating — no manuals publish rig geometry) or 'rig_geometry' (measured).
    lambdaLoBasis: text('lambda_lo_basis'),
    // The method tag: 'neo_hookean_v1' today.
    forceModel: text('force_model'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index('equipment_profile_kind_idx').on(t.profileId, t.kind)],
);

// ---- the mealforge bridge (FR-11, spec §5/§8) ----
//
// mealforge stays the recipe base, unchanged; `recipes` is HealthForge's
// read-only mirror of one chef recipe plus the mapping state. Nutrition does
// NOT live here — a completed mapping upserts a `foods` row (source
// 'recipe', sourceRef 'mealforge:<id>', provenance 'recipe') and this table
// links to it via foodId.

export const recipes = sqliteTable(
  'recipes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    // the mealforge recipe id — the bridge's stable join key (Coach quotes
    // this id in chat; re-imports upsert on it)
    mealforgeRecipeId: integer('mealforge_recipe_id').notNull(),
    title: text('title').notNull(),
    servings: integer('servings').notNull(),
    // the owner's one-time finished-pot weigh-in — his measurement, not
    // Chef's data, so re-syncs preserve it (spec §8.3)
    cookedWeightGrams: real('cooked_weight_grams'),
    // 'needs-mapping' | 'mapped' — mapped only when every line carries a
    // food + grams; recomputed on every save and re-sync
    matchState: text('match_state').notNull().default('needs-mapping'),
    syncedAt: integer('synced_at', { mode: 'timestamp_ms' }).notNull(),
    // the computed recipe-provenance food (set by the first completed
    // mapping; re-maps upsert the same foods row)
    foodId: integer('food_id').references(() => foods.id),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // one mirror per mealforge recipe per profile — import is retry-safe and
    // re-import re-syncs in place
    uniqueIndex('recipes_profile_mealforge_unique').on(t.profileId, t.mealforgeRecipeId),
  ],
);

// One row per mealforge ingredient line — the owner's manual mapping (spec
// §5 `recipe_ingredient_map`). ingredientText is the rendered line mealforge
// serves ("1.5 lb ground beef") and doubles as the re-sync reconciliation
// key: unchanged text keeps its mapping, changed text re-maps (spec §8.5).
export const recipeIngredientMap = sqliteTable(
  'recipe_ingredient_map',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    recipeId: integer('recipe_id')
      .notNull()
      .references(() => recipes.id, { onDelete: 'cascade' }),
    ingredientText: text('ingredient_text').notNull(),
    // mealforge's quantity + unit verbatim ("1.5", "lb") — the mapping
    // screen's grams parser consumes these; null quantity = "to taste"
    quantity: real('quantity'),
    unit: text('unit'),
    sortOrder: integer('sort_order').notNull().default(0),
    // the owner's mapping — both null until he saves one
    foodId: integer('food_id').references(() => foods.id),
    grams: real('grams'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index('recipe_ingredient_map_recipe_idx').on(t.recipeId)],
);

// ---- the P6 small trackers (FR-6/FR-7, spec §5/§2.9) ----
//
// Deliberately tiny: fasting is a log with a live timer (null end = running,
// enforced one-open by a partial unique index — the plans' pattern), water
// is a pure append log (daily total derived, never stored as truth). No
// streaks, no badges, no zone screens.

export const fasts = sqliteTable(
  'fasts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    // timestamp_ms — the live timer is now − startedAt
    startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
    // null = the fast is running (spec §5: "Null end = running timer")
    endedAt: integer('ended_at', { mode: 'timestamp_ms' }),
    // a preset key or 'custom' — informational label only, nothing enforces
    // the duration (FAST_PROTOCOLS in shared/schemas/trackers.ts)
    protocol: text('protocol').$type<FastProtocol>().notNull().default('custom'),
    notes: text('notes'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // one running fast at a time — startFast's idempotency is backed by the
    // DB, not just the service (the mealforge one-active pattern)
    uniqueIndex('fasts_one_open').on(t.profileId).where(sql`${t.endedAt} IS NULL`),
    index('fasts_profile_started_idx').on(t.profileId, t.startedAt),
  ],
);

export const waterEntries = sqliteTable(
  'water_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id').notNull().default(1),
    // user-local calendar date, "YYYY-MM-DD" — the day the glass counts on
    date: text('date').notNull(),
    ml: real('ml').notNull(),
    // Lightfare sync: the phone-clock time of the pushed day total (epoch ms);
    // NULL for glasses logged here. Read only by the device surface's `stale`
    // rule — no existing procedure selects it.
    clientUpdatedAt: integer('client_updated_at'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index('water_entries_date_idx').on(t.date)],
);

// Lightfare sync (contract v1 rev 2, migration 0009): deleted diary refs.
// `device.days` reports these so a phone stops showing a row the server no
// longer holds — including a row deleted on the web or by MCP. `deletedAt` is
// the phone-clock time of the delete (or this server's clock, for a delete it
// made itself) and orders an older upsert away from resurrecting the row;
// `date` is the day the row was on, NULL when this server never held the ref.
export const deviceDeletedRefs = sqliteTable(
  'device_deleted_refs',
  {
    profileId: integer('profile_id').notNull().default(1),
    clientRef: text('client_ref').notNull(),
    date: text('date'),
    deletedAt: integer('deleted_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.clientRef] })],
);

// Local engagement instrumentation (migration 0014): one row per observed
// client event. `at` is the client's own epoch-ms clock (a plain integer, not
// a server timestamp — it is the event's time, not its arrival), and the
// unique key makes a replayed POST idempotent. `device` is a short label;
// nothing here identifies a person.
export const engagementEvents = sqliteTable(
  'engagement_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    device: text('device').notNull(),
    at: integer('at').notNull(),
    // SessionEventKind (shared/schemas/engagement.ts)
    kind: text('kind').notNull(),
    // SessionDoor, only on a door_chosen event
    door: text('door'),
    // NULL when the surface could not read a clock — never 0 as a stand-in
    secondsToFirstSet: integer('seconds_to_first_set'),
    setsPlanned: integer('sets_planned'),
    setsCompleted: integer('sets_completed'),
    variantSuggested: integer('variant_suggested', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('engagement_events_device_at_kind').on(t.device, t.at, t.kind),
    index('engagement_events_at').on(t.at),
  ],
);

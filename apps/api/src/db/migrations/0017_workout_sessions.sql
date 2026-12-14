-- The normalized workout session tree (docs/plans/workouts-rebuild.md §8.2):
-- session → exercise slot → set → band stack. A session is the unit that can
-- be OPEN, so a half-finished session has somewhere to live and an address to
-- resume from; the set is the row the owner touches and the bands are the load.
--
-- Additive, and `workout_logs` is never mentioned in this file — not an ALTER,
-- not an UPDATE, not a rename. The five legacy logs stay exactly as written and
-- `apps/api/src/db/migrate-workout-logs.ts` copies them into these tables
-- (`legacy_log_id` links both ways). Rolling the rebuild back means deleting
-- the rows in these four tables and nothing else.
--
-- Position in the migration chain: the band-force migration (0016) landed
-- first, so this one can store the resolved interval (force_lo_n/force_hi_n/
-- work_j) beside the elongation it was taken at, with `force_method` naming the
-- model. The plan called this file 0016; 0016 was taken at dispatch, so it is
-- 0017 (the plan's own rule: "number = next free at dispatch").
--
-- A note on `force_basis`: every band set says WHY it has no estimate
-- ('rom_missing' | 'spec_missing' | 'model_missing') or that it has one
-- ('complete'). Null force is never silent, and never zero.
--
-- No `PRAGMA user_version`: that marker belongs to the device-sync backfill
-- generation (0010, then 0014), and nothing here changes what the phone syncs
-- (0013 and 0015 precedent).
CREATE TABLE `workout_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`ref` text NOT NULL,
	`date` text NOT NULL,
	`plan_id` integer,
	`week_index` integer,
	`session_index` integer,
	`title` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`started_at` integer,
	`ended_at` integer,
	`duration_min` real,
	`felt_rpe` real,
	`notes` text,
	`health_session_id` integer,
	`legacy_log_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `workout_plans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- The resume key: the client mints `ref` when the session opens, so reopening
-- the same address can never create a second session.
CREATE UNIQUE INDEX `workout_sessions_ref` ON `workout_sessions` (`ref`);--> statement-breakpoint
-- One live session per planned slot. `abandoned` is excluded, so discarding a
-- session frees its slot for a fresh attempt; a refused status write can never
-- leave two rows holding the same slot.
CREATE UNIQUE INDEX `workout_sessions_slot` ON `workout_sessions` (`plan_id`,`week_index`,`session_index`) WHERE `plan_id` IS NOT NULL AND `status` <> 'abandoned';--> statement-breakpoint
CREATE TABLE `workout_session_exercises` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` integer NOT NULL,
	`position` integer NOT NULL,
	`exercise_id` integer,
	`name` text NOT NULL,
	`target_sets` integer,
	`target_reps` text,
	`target_load` text,
	`target_rpe` real,
	`notes` text,
	FOREIGN KEY (`session_id`) REFERENCES `workout_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`exercise_id`) REFERENCES `exercises`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workout_session_exercises_position_unique` ON `workout_session_exercises` (`session_id`,`position`);--> statement-breakpoint
CREATE TABLE `workout_sets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_exercise_id` integer NOT NULL,
	`position` integer NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`reps` integer,
	`kg` real,
	`rir` real,
	`rpe` real,
	`cadence_down_s` real,
	`cadence_pause_s` real,
	`cadence_up_s` real,
	`rom_mm` real,
	`force_lo_n` real,
	`force_hi_n` real,
	`work_j` real,
	`lambda_lo` real,
	`lambda_hi` real,
	`force_method` text,
	`force_basis` text,
	`computed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`session_exercise_id`) REFERENCES `workout_session_exercises`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- A retry of the same set write is a no-op and an edit is an update: the
-- position is the idempotency key, and it is stable (a logged set is corrected
-- in place, never deleted and re-added).
CREATE UNIQUE INDEX `workout_sets_position_unique` ON `workout_sets` (`session_exercise_id`,`position`);--> statement-breakpoint
CREATE TABLE `workout_set_bands` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`set_id` integer NOT NULL,
	`position` integer NOT NULL,
	`equipment_id` integer NOT NULL,
	`doubled` integer DEFAULT 0 NOT NULL,
	`orientation` text,
	`attachment` text,
	`spacers` integer,
	FOREIGN KEY (`set_id`) REFERENCES `workout_sets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`equipment_id`) REFERENCES `equipment`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Two of the same band is `doubled = 1`, not a second row: the stack is a set
-- of distinct bands with a copy count, which is also how the force model adds
-- them up.
CREATE UNIQUE INDEX `workout_set_bands_equipment_unique` ON `workout_set_bands` (`set_id`,`equipment_id`);

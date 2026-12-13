-- Coach's MCP surface (card t_9692af91): the exercise guide columns, the
-- if-then plan and the coach's append-only note. Columns and tables only —
-- no authored prose in SQL: the 51 movement guides land at boot from
-- apps/api/src/db/seeds/exercise-guides.ts so the text lives in one
-- reviewable TS file instead of escaped statements.
--
-- Hand-written SQL (see 0012): `drizzle-kit generate` cannot be used here,
-- the snapshot chain stops at 0005 and regenerating recreates tables.
-- No `PRAGMA user_version`: that marker belongs to the 0010 backfill
-- generation, not a schema counter (0012 set 12; this migration adds no
-- generation).
ALTER TABLE `exercises` ADD COLUMN `instructions_md` TEXT;--> statement-breakpoint
ALTER TABLE `exercises` ADD COLUMN `cues_md` TEXT;--> statement-breakpoint
ALTER TABLE `exercises` ADD COLUMN `demo_url` TEXT;--> statement-breakpoint
ALTER TABLE `exercises` ADD COLUMN `demo_source` TEXT;--> statement-breakpoint
ALTER TABLE `exercises` ADD COLUMN `demo_media` TEXT;--> statement-breakpoint
ALTER TABLE `exercises` ADD COLUMN `source` TEXT;--> statement-breakpoint
ALTER TABLE `exercises` ADD COLUMN `source_url` TEXT;--> statement-breakpoint
CREATE TABLE `if_then_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`day_of_week` integer NOT NULL,
	`cue` text NOT NULL,
	`action` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `if_then_plans_day_range` CHECK (`day_of_week` >= 0 AND `day_of_week` <= 6)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `if_then_plans_day_unique` ON `if_then_plans` (`profile_id`,`day_of_week`);--> statement-breakpoint
CREATE TABLE `coach_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`date` text NOT NULL,
	`workout_log_id` integer,
	`session_title` text,
	`exercise_name` text,
	`note` text NOT NULL,
	`author` text DEFAULT 'coach' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workout_log_id`) REFERENCES `workout_logs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `coach_notes_date_idx` ON `coach_notes` (`date`);--> statement-breakpoint
CREATE INDEX `coach_notes_log_idx` ON `coach_notes` (`workout_log_id`);

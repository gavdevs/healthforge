-- P18 band equipment: user-authored equipment rows. Bands carry the force
-- spec (minForceN..maxForceN over restLengthMm..maxElongationMm); other
-- kinds leave it NULL. Single-user like every table (profile_id default 1).
-- Set-level band stacks live inside workout_logs.exercises JSON — no SQL
-- change there; pre-P18 logs parse as equipment-less sets.
CREATE TABLE `equipment` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`label` text NOT NULL,
	`kind` text DEFAULT 'band' NOT NULL,
	`min_force_n` real,
	`max_force_n` real,
	`rest_length_mm` real,
	`max_elongation_mm` real,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `equipment_profile_kind_idx` ON `equipment` (`profile_id`,`kind`);--> statement-breakpoint
PRAGMA user_version = 8;

CREATE TABLE `exercises` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`name` text NOT NULL,
	`muscle_groups` text DEFAULT '[]' NOT NULL,
	`equipment` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `exercises_profile_name_unique` ON `exercises` (`profile_id`,`name`);--> statement-breakpoint
CREATE TABLE `workout_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`date` text NOT NULL,
	`plan_id` integer,
	`week_index` integer,
	`session_index` integer,
	`session_title` text NOT NULL,
	`exercises` text NOT NULL,
	`duration_min` real,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `workout_plans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `workout_logs_date_idx` ON `workout_logs` (`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `workout_logs_plan_session_unique` ON `workout_logs` (`plan_id`,`week_index`,`session_index`);--> statement-breakpoint
CREATE TABLE `workout_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`name` text,
	`status` text DEFAULT 'active' NOT NULL,
	`start_date` text NOT NULL,
	`weeks` text NOT NULL,
	`rationale` text NOT NULL,
	`pushed_by` text DEFAULT 'coach' NOT NULL,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workout_plans_one_active` ON `workout_plans` (`status`) WHERE "workout_plans"."status" = 'active';
--> statement-breakpoint
-- The starter exercise library (spec §2.7: our own table, seeded small — no
-- community wiki). Canonical muscle groups: chest, back, shoulders, quads,
-- hamstrings, glutes, biceps, triceps, core.
INSERT INTO `exercises` (`profile_id`, `name`, `muscle_groups`, `equipment`, `created_at`, `updated_at`) VALUES
	(1, 'Barbell Bench Press', '["chest","triceps","shoulders"]', '["barbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Barbell Back Squat', '["quads","glutes","core"]', '["barbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Conventional Deadlift', '["back","hamstrings","glutes"]', '["barbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Overhead Press', '["shoulders","triceps"]', '["barbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Barbell Row', '["back","biceps"]', '["barbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Romanian Deadlift', '["hamstrings","glutes","back"]', '["barbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Pull-Up', '["back","biceps"]', '["bodyweight"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Dumbbell Bench Press', '["chest","triceps"]', '["dumbbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Lat Pulldown', '["back","biceps"]', '["cable"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Leg Press', '["quads","glutes"]', '["machine"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Dumbbell Lateral Raise', '["shoulders"]', '["dumbbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Barbell Curl', '["biceps"]', '["barbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Hip Thrust', '["glutes","hamstrings"]', '["barbell"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Plank', '["core"]', '["bodyweight"]', unixepoch() * 1000, unixepoch() * 1000);
--> statement-breakpoint
PRAGMA user_version = 4;
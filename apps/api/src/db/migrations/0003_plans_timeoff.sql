CREATE TABLE `nutrition_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`name` text,
	`status` text DEFAULT 'active' NOT NULL,
	`week_start` text NOT NULL,
	`targets` text NOT NULL,
	`per_day` text DEFAULT '{}' NOT NULL,
	`protein_floor_g` real,
	`rate_goal_kg_per_week` real,
	`rationale` text NOT NULL,
	`pushed_by` text DEFAULT 'coach' NOT NULL,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `nutrition_plans_one_active` ON `nutrition_plans` (`status`) WHERE "nutrition_plans"."status" = 'active';--> statement-breakpoint
CREATE TABLE `time_off_windows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`label` text NOT NULL,
	`notes` text,
	`created_at` integer NOT NULL
);

--> statement-breakpoint
PRAGMA user_version = 3;

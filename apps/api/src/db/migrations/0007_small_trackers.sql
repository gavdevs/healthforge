CREATE TABLE `fasts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`protocol` text DEFAULT 'custom' NOT NULL,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fasts_one_open` ON `fasts` (`profile_id`) WHERE "fasts"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX `fasts_profile_started_idx` ON `fasts` (`profile_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `water_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`date` text NOT NULL,
	`ml` real NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `water_entries_date_idx` ON `water_entries` (`date`);--> statement-breakpoint
PRAGMA user_version = 7;
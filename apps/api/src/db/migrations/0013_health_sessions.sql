-- Health Connect session archive (plan §6C.1). The phone uploads sessions it
-- read from Health Connect; `(source, start_at)` is the idempotency key, so a
-- replayed batch refreshes the measured columns of one row. `strain` is
-- device-reported (Whoop/Edge 0–21) and never rescaled by this server; it stays
-- NULL until a real export lands (plan §6C.4). Additive and nullable: no
-- `PRAGMA user_version` here (0011 precedent), so the generation marker stays 10.
CREATE TABLE `health_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` integer DEFAULT 1 NOT NULL,
	`source` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`avg_hr` real,
	`max_hr` real,
	`resting_hr` real,
	`kcal` real,
	-- device-reported, its own 0–21 scale — copied verbatim, never rescaled
	`strain` real,
	`zone_minutes` text,
	`hr_samples_ref` text,
	`raw_ref` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `health_sessions_source_start_unique` ON `health_sessions` (`source`,`start_at`);--> statement-breakpoint
CREATE INDEX `health_sessions_start_at_idx` ON `health_sessions` (`start_at`);--> statement-breakpoint
ALTER TABLE `workout_logs` ADD COLUMN `health_session_id` integer;--> statement-breakpoint
CREATE INDEX `workout_logs_health_session_idx` ON `workout_logs` (`health_session_id`);

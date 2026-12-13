-- Local engagement instrumentation (engagement delta): what one client surface
-- observed, never who. `device` is a label (`web`, `lp3`), `at` is the client's
-- own epoch-ms clock, and there is no name, IP, free text or fingerprint here.
-- The unique key makes a replayed POST idempotent instead of double-counting;
-- `door` is present only for a door_chosen event, and the CHECK constraints
-- refuse an unknown kind or door rather than storing a value no rollup reads.
CREATE TABLE `engagement_events` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `device` text NOT NULL,
  `at` integer NOT NULL,
  `kind` text NOT NULL,
  `door` text,
  `seconds_to_first_set` integer,
  `sets_planned` integer,
  `sets_completed` integer,
  `variant_suggested` integer NOT NULL DEFAULT 0,
  `created_at` integer NOT NULL DEFAULT (unixepoch() * 1000),
  CONSTRAINT `engagement_events_kind_check` CHECK (`kind` IN ('app_open','restart_screen_shown',
    'door_chosen','set_logged','session_abandoned','session_finished')),
  CONSTRAINT `engagement_events_door_check` CHECK (`door` IS NULL OR `door` IN
    ('one_set','planned','plan_plus_finisher'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `engagement_events_device_at_kind` ON `engagement_events` (`device`,`at`,`kind`);
--> statement-breakpoint
CREATE INDEX `engagement_events_at` ON `engagement_events` (`at`);
--> statement-breakpoint
PRAGMA user_version = 14;

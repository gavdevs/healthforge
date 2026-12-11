-- Lightfare device sync (contract v1 rev 2, docs/sync-protocol.md @ e249012):
-- every row a phone writes carries the ref that identifies it and the phone's
-- change time. The partial unique index — not a read-then-write check — is what
-- makes a retried push land once. Rows created before this change keep NULLs;
-- SQLite treats NULLs as distinct, so the index never collides with history.
--
-- `client_updated_at` is epoch milliseconds from the phone's clock (contract
-- §Data shapes) and is the only ordering the server uses: it refuses an older
-- write, it never corrects a skewed clock. It lives on the three tables a push
-- writes so the `stale` rule can be answered for water and weight too.
--
-- `device_deleted_refs` is the tombstone table `device.days` reads: a delete
-- removes the diary row, so without a tombstone the phone could never be told
-- that a ref it still holds is gone (contract §device.days, reconcile rule 4).
-- A ref carries at most one tombstone; `date` is the day the row was on, and is
-- NULL when this server never held the ref (nothing to reconcile).
ALTER TABLE `diary_entries` ADD COLUMN `client_ref` TEXT;--> statement-breakpoint
ALTER TABLE `diary_entries` ADD COLUMN `client_updated_at` INTEGER;--> statement-breakpoint
ALTER TABLE `water_entries` ADD COLUMN `client_updated_at` INTEGER;--> statement-breakpoint
ALTER TABLE `weight_entries` ADD COLUMN `client_updated_at` INTEGER;--> statement-breakpoint
CREATE UNIQUE INDEX `diary_entries_client_ref_unique` ON `diary_entries` (`profile_id`,`client_ref`) WHERE `client_ref` IS NOT NULL;--> statement-breakpoint
CREATE TABLE `device_deleted_refs` (
	`profile_id` integer DEFAULT 1 NOT NULL,
	`client_ref` text NOT NULL,
	`date` text,
	`deleted_at` integer NOT NULL,
	CONSTRAINT `device_deleted_refs_profile_id_client_ref_pk` PRIMARY KEY(`profile_id`, `client_ref`)
);--> statement-breakpoint
PRAGMA user_version = 9;

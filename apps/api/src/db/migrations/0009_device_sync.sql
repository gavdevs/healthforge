-- Lightfare device sync (contract v1, docs/sync-protocol.md): every diary row
-- a phone pushes carries the ref that identifies it, and this unique index —
-- not a read-then-write check — is what makes a retried push land once.
-- Rows created before this change keep client_ref NULL; SQLite treats NULLs as
-- distinct, so the index never collides with existing history.
ALTER TABLE `diary_entries` ADD COLUMN `client_ref` TEXT;--> statement-breakpoint
CREATE UNIQUE INDEX `diary_entries_client_ref_unique` ON `diary_entries` (`profile_id`,`client_ref`) WHERE `client_ref` IS NOT NULL;--> statement-breakpoint
PRAGMA user_version = 9;

-- Setup is stack-level and attachments are plural (docs/plans/workouts-rebuild.md §13, owner
-- iteration 2026-12-14 (b)) — it supersedes §8.2's per-band setup columns.
--
-- The owner, using the logger: "when I'm stacking bars, I don't want to enter doubled, attachment,
-- orientation, spacers for each band. That goes for the whole thing." So the setup moves up one
-- level: the SET carries `doubled`, `orientation`, `spacers`, `platform_id` and `rope_loops` once,
-- and `workout_set_bands` shrinks to identity — which band, in what order, how many copies.
--
-- Attachments become a list, not a column: "I can have multiple attachments … a bar plus a door
-- anchor, or a handle plus a door anchor." `workout_set_attachments` is ordered, one row per
-- attachment, `attachment` from the closed vocabulary `bar | handle | plate | foot | door_anchor |
-- rope | other`, `label` carrying the owner's own words for `other` so the vocabulary can grow
-- without another migration, and `equipment_id` naming the real catalog row when the implement has
-- one (a specific bar becomes distinguishable later without changing shape again).
--
-- Legacy fidelity is the hard part. Every set migrated by 0017 came from a stack whose entries each
-- carried their own setup, so this file hoists BEFORE it drops: for each set, a field is copied up
-- when every stored band agrees on it (a null is a value — one band recording `longways` and another
-- recording nothing is a disagreement, not an inference); when any field disagrees the set is marked
-- `setup_variance = 1` and `legacy_band_setup` keeps every stored band's setup verbatim, in position
-- order, as JSON. Nothing is rounded away: the fields that did agree are still hoisted, the ones that
-- did not are named by the flag and readable in the JSON, and the stored force interval is untouched.
--
-- Read that flag before recomputing a force interval: a varianced set's per-band `doubled` lives only
-- in `legacy_band_setup`, so the set-level bit is not enough to reproduce the interval the row
-- already stores. `apps/api/src/db/migrate-workout-logs.ts` writes the same decision from the legacy
-- JSON for sets it migrates after this file has run, and its `hoistSetup()` is the shared rule.
--
-- Additive in the sense that matters: `workout_logs` is not mentioned here (no ALTER, no UPDATE, no
-- rename), no set, band or force value is rewritten, and rolling back is deleting the new rows.
-- No `PRAGMA user_version`: 0014 is the latest generation marker and nothing here changes what the
-- phone syncs (0013, 0015 and 0017 precedent).
ALTER TABLE `workout_sets` ADD COLUMN `doubled` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workout_sets` ADD COLUMN `orientation` text;--> statement-breakpoint
ALTER TABLE `workout_sets` ADD COLUMN `spacers` integer;--> statement-breakpoint
ALTER TABLE `workout_sets` ADD COLUMN `platform_id` integer REFERENCES `equipment`(`id`);--> statement-breakpoint
ALTER TABLE `workout_sets` ADD COLUMN `rope_loops` integer;--> statement-breakpoint
-- 1 = the legacy stack's entries did not agree, so the per-band truth is only in legacy_band_setup.
-- A set written by the new model can never set this: the model has no place for a disagreement.
ALTER TABLE `workout_sets` ADD COLUMN `setup_variance` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `workout_sets` ADD COLUMN `legacy_band_setup` text;--> statement-breakpoint
CREATE TABLE `workout_set_attachments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`set_id` integer NOT NULL,
	`position` integer NOT NULL,
	`attachment` text NOT NULL,
	`equipment_id` integer,
	`label` text,
	FOREIGN KEY (`set_id`) REFERENCES `workout_sets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`equipment_id`) REFERENCES `equipment`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Ordered list: position is the reading order ("bar + door anchor"), and a retry of the same
-- attachment write is an update, never a second row.
CREATE UNIQUE INDEX `workout_set_attachments_position_unique` ON `workout_set_attachments` (`set_id`,`position`);--> statement-breakpoint
-- Hoist, step 1: the fields that agree move up to the set. `doubled` has a NOT NULL default, so a
-- disagreement leaves it at 0 (the flag and the JSON carry the real values) rather than picking one
-- band's bit and calling it the stack's.
UPDATE `workout_sets` AS ws
   SET `doubled` = agg.doubled,
       `orientation` = agg.orientation,
       `spacers` = agg.spacers
  FROM (
        SELECT b.set_id AS set_id,
               CASE WHEN COUNT(DISTINCT b.doubled) = 1 THEN MIN(b.doubled) ELSE 0 END AS doubled,
               CASE WHEN COUNT(DISTINCT b.orientation) = 1 AND COUNT(b.orientation) = COUNT(*)
                    THEN MIN(b.orientation) END AS orientation,
               CASE WHEN COUNT(DISTINCT b.spacers) = 1 AND COUNT(b.spacers) = COUNT(*)
                    THEN MIN(b.spacers) END AS spacers
          FROM `workout_set_bands` b
         GROUP BY b.set_id
       ) AS agg
 WHERE agg.set_id = ws.id;--> statement-breakpoint
-- Hoist, step 2: a set whose bands disagreed keeps every entry's setup, verbatim and in order, and
-- says so. `doubled` is written as the stored 0/1 integer, so the JSON is the same bytes whichever
-- path wrote it (`hoistSetup()` in migrate-workout-logs.ts).
UPDATE `workout_sets` AS ws
   SET `setup_variance` = 1,
       `legacy_band_setup` = (
         SELECT json_group_array(
                  json_object('equipmentId', b.equipment_id,
                              'doubled', b.doubled,
                              'orientation', b.orientation,
                              'attachment', b.attachment,
                              'spacers', b.spacers)
                  ORDER BY b.position)
           FROM `workout_set_bands` b
          WHERE b.set_id = ws.id)
 WHERE EXISTS (
         SELECT 1
           FROM `workout_set_bands` b
          WHERE b.set_id = ws.id
          GROUP BY b.set_id
         HAVING COUNT(DISTINCT b.doubled) > 1
             OR COUNT(DISTINCT b.orientation) > 1
             OR (COUNT(DISTINCT b.orientation) = 1 AND COUNT(b.orientation) <> COUNT(*))
             OR COUNT(DISTINCT b.attachment) > 1
             OR (COUNT(DISTINCT b.attachment) = 1 AND COUNT(b.attachment) <> COUNT(*))
             OR COUNT(DISTINCT b.spacers) > 1
             OR (COUNT(DISTINCT b.spacers) = 1 AND COUNT(b.spacers) <> COUNT(*))
       );--> statement-breakpoint
-- Hoist, step 3: a set whose bands all named the same attachment gains that one row. A disagreement
-- writes no attachment rows at all — the set-level list would have to invent an order or a choice,
-- and the per-band answer is already in `legacy_band_setup` where `setup_variance = 1` says to look.
INSERT INTO `workout_set_attachments` (`set_id`, `position`, `attachment`, `equipment_id`, `label`)
SELECT b.set_id, 0, MIN(b.attachment), NULL, NULL
  FROM `workout_set_bands` b
 GROUP BY b.set_id
HAVING MIN(b.attachment) IS NOT NULL
   AND COUNT(DISTINCT b.attachment) = 1
   AND COUNT(b.attachment) = COUNT(*);--> statement-breakpoint
-- The rows keep their identity, their order and their doubling-by-uniqueness rule
-- (`UNIQUE(set_id, equipment_id)` is untouched); only the setup columns go.
ALTER TABLE `workout_set_bands` DROP COLUMN `spacers`;--> statement-breakpoint
ALTER TABLE `workout_set_bands` DROP COLUMN `attachment`;--> statement-breakpoint
ALTER TABLE `workout_set_bands` DROP COLUMN `orientation`;--> statement-breakpoint
ALTER TABLE `workout_set_bands` DROP COLUMN `doubled`;

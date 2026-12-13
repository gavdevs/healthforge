-- Fine muscle taxonomy + the owner's Harambe library and equipment inventory
-- (card t_a90b41c1). Three additive columns and one one-time data migration:
--
--   1. exercises gains `setup` (per-movement authority, nullable) and
--      `muscle_group_shares` (JSON number[] parallel to muscle_groups, NULL =
--      every tag counts 1.0 — every new row). equipment gains the published
--      dimensions, the singled lbf rating, the plate working load/routing/
--      handling and free notes; the force-spec columns stay NULL on every
--      seeded band (a rating is not a force curve).
--   2. The legacy coarse `shoulders` tag is rewritten exactly once on the
--      three shipped rows that carried it. Each delt head records the weight
--      1/3, so the family total is the pre-migration coarse total; every
--      other row keeps NULL shares.
--   3. 51 movement rows from docs/research/harambe-catalogue/exercises.json
--      (58 cards collapse onto base_movement; setup verbatim, fine tags, the
--      sorted union of equipment tokens). scripts/import-harambe-exercises.ts
--      emits this same INSERT and a drift test pins it.
--   4. Eight equipment rows: the owner's five 38 in bands and three platforms.
--
-- Hand-written SQL: `drizzle-kit generate` cannot be used here (the snapshot
-- chain stops at 0005 and regenerating recreates tables).
ALTER TABLE `exercises` ADD COLUMN `setup` TEXT;--> statement-breakpoint
ALTER TABLE `exercises` ADD COLUMN `muscle_group_shares` TEXT;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `length_in` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `width_in` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `thickness_in` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `rated_lbf_min` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `rated_lbf_max` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `working_load_lbf` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `routing` TEXT;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `handling` TEXT;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `notes` TEXT;--> statement-breakpoint

-- The one-time legacy collapse. Only these three rows ever carried the coarse
-- `shoulders` tag; each delt head gets 1/3 so family-level history is exactly
-- unchanged (a bench set keeps shoulders = 2400 kg as 800 + 800 + 800).
UPDATE `exercises` SET
	`muscle_groups` = '["chest","triceps","front-delts","side-delts","rear-delts"]',
	`muscle_group_shares` = '[1,1,0.3333333333333333,0.3333333333333333,0.3333333333333333]'
WHERE `name` = 'Barbell Bench Press' AND `profile_id` = 1;--> statement-breakpoint
UPDATE `exercises` SET
	`muscle_groups` = '["front-delts","side-delts","rear-delts","triceps"]',
	`muscle_group_shares` = '[0.3333333333333333,0.3333333333333333,0.3333333333333333,1]'
WHERE `name` = 'Overhead Press' AND `profile_id` = 1;--> statement-breakpoint
UPDATE `exercises` SET
	`muscle_groups` = '["front-delts","side-delts","rear-delts"]',
	`muscle_group_shares` = '[0.3333333333333333,0.3333333333333333,0.3333333333333333]'
WHERE `name` = 'Dumbbell Lateral Raise' AND `profile_id` = 1;--> statement-breakpoint

-- 51 movement rows: name = base_movement, setup verbatim (NULL where the card
-- publishes none), fine tags from the card, sorted union of equipment tokens.
INSERT INTO `exercises` (`profile_id`, `name`, `setup`, `muscle_groups`, `muscle_group_shares`, `equipment`, `created_at`, `updated_at`) VALUES
	(1, 'Back Squat', 'doubled', '["back","glutes","quads","hamstrings"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Band Pull-Aparts', 'singled', '["rear-delts","back"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Banded Kneeling Crunches', 'doubled', '["core"]', NULL, '["door-anchor"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Behind-the-Back Curls', 'doubled', '["biceps","forearms"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Bench Press', 'doubled', '["chest","front-delts","triceps"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Bent Over Row', 'doubled', '["rear-delts","biceps","back"]', NULL, '["arm-bar","bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Bicep (Ferro) Curls', 'singled', '["front-delts","biceps","forearms"]', NULL, '["arm-bar","bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Calf Raises', 'doubled', '["calves"]', NULL, '["bar","handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Chest Flies', 'doubled', '["chest","front-delts"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Close Grip Bench Press', 'doubled', '["chest","front-delts","triceps"]', NULL, '["arm-bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Copenhagen Adductor', NULL, '["core"]', NULL, '["bodyweight"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Curtsey Lunge', 'singled', '["glutes","quads","hamstrings"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Deadlift', 'doubled', '["back","glutes","hamstrings"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Drag Curl', 'singled', '["biceps","forearms"]', NULL, '["arm-bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Face Pulls', 'singled', '["rear-delts","back"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Front Raises', 'singled', '["front-delts","side-delts"]', NULL, '["arm-bar","bar","handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Front Squat', 'singled', '["core","quads"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Good Morning', 'singled', '["back","glutes","hamstrings"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Landmine Rows', 'doubled', '["rear-delts","biceps","back"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Lateral Raises', 'singled', '["side-delts","back"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Lunges', 'singled', '["core","glutes","quads"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Lying Overhead Tricep Extension', 'doubled', '["front-delts","triceps"]', NULL, '["arm-bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Narrow Angled Front Squat', 'singled', '["core","glutes","quads"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'One-Arm (Arnold) Curls', 'doubled', '["biceps","forearms"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'One-Arm Face Pulls', 'singled', '["rear-delts","biceps","back"]', NULL, '["door-anchor","handles"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'One-Arm Overhead Tricep Extension', 'singled', '["front-delts","triceps"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'One-Arm Pulldowns', 'doubled', '["biceps","back"]', NULL, '["door-anchor","handles"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'One-Leg Calf Raises', 'doubled', '["calves"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'One-Leg Romanian Deadlifts', 'doubled', '["glutes","hamstrings"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Overhead Seated Tricep Extensions', 'singled', '["front-delts","triceps"]', NULL, '["arm-bar","bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Pendlay Row', 'doubled', '["rear-delts","biceps","back"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Pistol Squats', 'singled', '["core","glutes","quads","hamstrings"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Push-ups', NULL, '["chest","front-delts","triceps"]', NULL, '["bodyweight"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Rear Delt Flies', 'singled', '["rear-delts","back"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Reverse Curls', 'singled', '["biceps","forearms"]', NULL, '["arm-bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Romanian Deadlift (RDL)', 'doubled', '["back","glutes","hamstrings"]', NULL, '["bar","handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Seated Shoulder Press', 'singled', '["front-delts","triceps"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Shrugs', 'doubled', '["side-delts","back"]', NULL, '["bar","handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Somersault Squats', 'singled', '["quads"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Split Squats', 'singled', '["core","glutes","quads"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Standing Band Adduction', 'singled', '["adductors"]', NULL, '["door-anchor"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Standing Shoulder Press', 'singled', '["front-delts","triceps","core"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Suitcase Shrugs', 'doubled', '["forearms","back","core"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Trap Deadlifts', 'doubled', '["back","glutes","quads","hamstrings"]', NULL, '["handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Tricep Extensions', 'doubled', '["front-delts","triceps"]', NULL, '["arm-bar","bar","handles","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Tricep Pushdowns', 'doubled', '["triceps"]', NULL, '["door-anchor","handles"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Upright Row', 'singled', '["front-delts","back"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Wide Grip Curls', 'singled', '["biceps","forearms"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Yates Row', 'doubled', '["rear-delts","biceps","back"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Z Press', 'singled', '["front-delts","side-delts","triceps","core"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Zercher Squat', 'singled', '["core","glutes","quads"]', NULL, '["bar","platform"]', unixepoch() * 1000, unixepoch() * 1000);

--> statement-breakpoint
-- The owner's inventory. Bands: published 38 in dimensions and the published
-- SINGLED rating (a label value, not a curve point); force spec left NULL so
-- band volume stays honestly unavailable until the owner enters a measurement.
INSERT INTO `equipment` (`profile_id`, `label`, `kind`, `min_force_n`, `max_force_n`, `rest_length_mm`, `max_elongation_mm`, `length_in`, `width_in`, `thickness_in`, `rated_lbf_min`, `rated_lbf_max`, `working_load_lbf`, `routing`, `handling`, `notes`, `created_at`, `updated_at`) VALUES
	(1, 'Orange 38 in band', 'band', NULL, NULL, NULL, NULL, 38, 0.25, 0.125, 5, 10, NULL, NULL, NULL, '12 latex layers; doubled rating 10–20 lbf; 3× rest = 114 in stretch ceiling; no measured force curve — band volume stays unavailable until the spec is entered', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Yellow 38 in band', 'band', NULL, NULL, NULL, NULL, 38, 0.25, 0.25, 10, 20, NULL, NULL, NULL, '25 latex layers; doubled rating 20–40 lbf; 3× rest = 114 in stretch ceiling; no measured force curve — band volume stays unavailable until the spec is entered', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'White 38 in band', 'band', NULL, NULL, NULL, NULL, 38, 0.5, 0.25, 20, 40, NULL, NULL, NULL, '25 latex layers; doubled rating 40–80 lbf; 3× rest = 114 in stretch ceiling; no measured force curve — band volume stays unavailable until the spec is entered', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Light Green 38 in band', 'band', NULL, NULL, NULL, NULL, 38, 1, 0.25, 40, 80, NULL, NULL, NULL, '25 latex layers; doubled rating 80–160 lbf; 3× rest = 114 in stretch ceiling; no measured force curve — band volume stays unavailable until the spec is entered', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Heavy Green 38 in band', 'band', NULL, NULL, NULL, NULL, 38, 2, 0.25, 80, 160, NULL, NULL, NULL, '25 latex layers; doubled rating 160–320 lbf; 3× rest = 114 in stretch ceiling; no measured force curve — band volume stays unavailable until the spec is entered', unixepoch() * 1000, unixepoch() * 1000),
	(1, 'CyberPlate', 'platform', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1000, '12 rollers (4 main, 8 side); the band contacts only spinning rollers', 'UHMWPE bearing surfaces; 8 screw locations', NULL, unixepoch() * 1000, unixepoch() * 1000),
	(1, 'Plate (original, pre-CyberPlate)', 'platform', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1000, 'curved notches at both short ends; no rollers', 'never step off the footplate under tension; inspect before use and stop if you feel flexing; a cork/foam block keeps the bar off the feet', NULL, unixepoch() * 1000, unixepoch() * 1000),
	(1, 'T Plate', 'platform', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1000, 'single band channel passing underneath the platform, on small feet', 'always lift with two feet on the platform when the band runs through the main channel; minor deformation over time is expected', NULL, unixepoch() * 1000, unixepoch() * 1000);--> statement-breakpoint
PRAGMA user_version = 12;

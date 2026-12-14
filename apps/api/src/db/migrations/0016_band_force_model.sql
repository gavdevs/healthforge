-- Band force model v2 (docs/research/band-force-model.md): model-derived lbf
-- from the published Harambe ladder.
--
--   1. `equipment` gains the per-band model fields: `stiffness_lbf` (C),
--      `lambda_hi` (the extension ratio the rated max applies at — the band
--      manual's 3× ceiling), `lambda_lo` (the bottom-of-range ratio),
--      `lambda_lo_basis` (how that λ_lo was arrived at) and `force_model`
--      (the method tag; a measured curve would replace it).
--   2. The five published band rows are backfilled from their singled rating:
--      C = rated_lbf_max / f(3.0) with f(λ) = λ − 1/λ², so the model's curve
--      passes exactly through the published top of the range.
--   3. Their `notes` line is rewritten: the old one said band volume stays
--      unavailable, which is no longer true.
--
-- Additive and idempotent-by-shape: no row is deleted, no logged set is
-- touched (band volume snapshots live inside workout_logs.exercises and are
-- never recomputed), and rows without a published rating — a band the owner
-- typed in by hand — keep NULL model fields, which every read reports as
-- "no force model" rather than guessing a C.
--
-- The λ_lo question, stated honestly: the model says the bottom of a 2:1
-- rating sits where f(λ) = f(3)/2, i.e. λ ≈ 1.765. Deriving that λ from rig
-- geometry needs the platform's attachment height, the bar height at the
-- bottom of a rep and the sling/hook offset — and the bar, plate, T-plate and
-- CyberPlate manuals publish none of them (the band manual publishes the 3×
-- limit and nothing else). So the stored value is the ratio-derived root,
-- labelled 'ratio_half_force' in `lambda_lo_basis`. When a rig is measured,
-- that column is what changes, and `lambda_lo_basis` becomes 'rig_geometry'.
--
-- No `PRAGMA user_version`: that marker belongs to the device-sync backfill
-- (0010, then 0014), and nothing here changes what the phone syncs (0013 and
-- 0015 precedent). This migration only adds columns and calibrates band rows.
ALTER TABLE `equipment` ADD COLUMN `stiffness_lbf` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `lambda_hi` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `lambda_lo` REAL;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `lambda_lo_basis` TEXT;--> statement-breakpoint
ALTER TABLE `equipment` ADD COLUMN `force_model` TEXT;--> statement-breakpoint

-- Calibrate every published band. 3.0 − 1.0/9.0 is f(3.0) = 8/3; the λ_lo
-- literal is the root of λ − 1/λ² = 4/3 (the card's 1.766 at three decimals,
-- 1.7653289317515 exactly).
UPDATE `equipment` SET
	`stiffness_lbf` = `rated_lbf_max` / (3.0 - 1.0 / 9.0),
	`lambda_hi` = 3.0,
	`lambda_lo` = 1.7653289317514997,
	`lambda_lo_basis` = 'ratio_half_force',
	`force_model` = 'neo_hookean_v1'
WHERE `kind` = 'band' AND `rated_lbf_max` IS NOT NULL;--> statement-breakpoint

-- One line per band for the equipment card. The model sentence replaces the
-- stale "band volume stays unavailable" clause; the layer count, the published
-- rating it is calibrated to, and the 3× = 114 in ceiling all stay.
UPDATE `equipment` SET `notes` = CASE `label`
	WHEN 'Orange 38 in band' THEN '12 latex layers; model estimate from the published 5–10 lbf rating (no manufacturer force curve exists); stretch caps at 3× = 114 in'
	WHEN 'Yellow 38 in band' THEN '25 latex layers; model estimate from the published 10–20 lbf rating (no manufacturer force curve exists); stretch caps at 3× = 114 in'
	WHEN 'White 38 in band' THEN '25 latex layers; model estimate from the published 20–40 lbf rating (no manufacturer force curve exists); stretch caps at 3× = 114 in'
	WHEN 'Light Green 38 in band' THEN '25 latex layers; model estimate from the published 40–80 lbf rating (no manufacturer force curve exists); stretch caps at 3× = 114 in'
	WHEN 'Heavy Green 38 in band' THEN '25 latex layers; model estimate from the published 80–160 lbf rating (no manufacturer force curve exists); stretch caps at 3× = 114 in'
END
WHERE `kind` = 'band' AND `label` IN (
	'Orange 38 in band',
	'Yellow 38 in band',
	'White 38 in band',
	'Light Green 38 in band',
	'Heavy Green 38 in band'
);

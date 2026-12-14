# Tasks: add-band-force-model

Fixture and property driven; CI makes no live calls. Domain and data only — the surfaces are a
separate card.

## 1. Migration + schema

- [x] Migration `0016_band_force_model.sql`: `equipment` gains `stiffness_lbf`, `lambda_hi`,
      `lambda_lo`, `lambda_lo_basis`, `force_model`; the five published bands are backfilled with
      `C = rated_lbf_max / (3 − 1/9)`, `λ_hi = 3.0`, the ratio-derived `λ_lo = 1.7653`, and their
      `notes` line rewritten off the stale "volume stays unavailable" claim. No `user_version`
      bump (0013/0015 precedent: that marker belongs to the device-sync backfill).
- [x] Drizzle `equipment` table gains the five columns; `EQUIPMENT_INVENTORY` computes the same
      values in TypeScript so the drift test pins SQL against code.
- [x] `EquipmentSchema` gains the model fields (nullable: an uncalibrated band reports null);
      `LambdaLoBasisSchema` names the two bases.

## 2. Domain

- [x] `packages/shared/src/utils/bandForce.ts`: `neoHookeanShape`, `stiffnessForRatedMax`,
      `lambdaAtHalfForce`, `lambdaForPath`, `bandForceAt`, `stackForceAt`, `strokeLambdas`,
      `setWork`, `meanForceLbf`, `stackRatedRangeLbf` — pure, imperial (lbf, in, in·lbf).
- [x] `BandStretchLimitError` for λ > `lambdaHi`, quoting the band manual verbatim; slack
      (λ ≤ 1) reads zero rather than a negative force.
- [x] `setWork` integrates `L0 · ∫F(λ)dλ` by composite Simpson 1/3, doubled bands ×2, × reps.

## 3. Reads

- [x] `equipment.list` carries the model fields; `equipment.forceList` adds each band's modelled
      range; `equipment.bandForce` returns per-band and stack force at both ends of the stroke,
      the mean and the work, rounded to 2 dp with an `estimated: true` + `note` honesty line.
- [x] MCP `list_equipment` and `band_force` (read-only, label-or-id resolution, refusals by
      name), contract rows and `docs/mcp-write-contract.md` updated; instructions block kept
      under its 2,000-char budget.

## 4. Tests

- [x] All 127 published ladder rows reproduce within 1%, singled and doubled, from
      `band-ladder.json` + `bands_38in.json` (the chart is a check, never an input).
- [x] Stack additivity, doubling = 2×, per-band monotonicity (fast-check properties), λ = 1 → 0,
      λ > 3 refused with the manual's sentence, and `F(λ_lo)` within 15% of the published minimum
      with the basis named — including a case that proves the 15% guard bites when a rig-derived
      λ_lo misses.
- [x] `setWork` against the closed form `C·L0·[λ²/2 + 1/λ]`, linear in reps, ×2 doubled, zero for
      no reps or no travel, and the whole usable range when the rep outruns the band.
- [x] API tier: migration backfill values, null model on a hand-typed band, forceList ranges,
      the hand-checked doubled-White read, stack additivity, the 3.4 refusal through tRPC, the
      named gaps, P18 volume left untouched, and no kg/mm/joule anywhere in the read.

## 5. Docs

- [x] `docs/mcp-write-contract.md` gains the two tool rows and a section on quoting a band number.
- [x] `docs/band-equipment.md` points at the v2 model instead of promising volume never arrives.

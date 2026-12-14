# Tasks: add-band-force-model

Fixture and property driven; CI makes no live calls. Sections 1–5 are the domain and data tier
(commit `2a7cae6`, merged to main); section 6 is the UI half, which landed separately so neither
could hold the other up.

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

## 6. Surfaces (the UI half)

The equipment surface moved to its own route while this half was in flight
(`/workouts/equipment`, `apps/web/src/components/workouts/EquipmentPanel.tsx`), so the card work is
there and the logger work stays in `apps/web/src/routes/workouts.tsx`.

- [x] Equipment card: each band row keeps the printed rating and adds
      `est. 20–40 lbf · C 13.85 lbf · λ 1.765–3.0 · λ_lo ratio-derived, not rig-measured` from
      `equipment.forceList`, with the panel's one-line honesty note (a model calibrated to the
      rating, not a measured curve). A band with `forceRangeLbf: null` reads "no published rating
      — no force model". P18's own fence is kept in shorter words ("no measured spec yet — logged
      band volume (J) stays unavailable").
- [x] Used-by column: counts logged set entries carrying the row, once per set, over every log —
      `equipment.usage` walks `workout_logs` on the server, so the number is neither the active
      plan's prescription nor a page of history. Pinned by two logs → 2, and by a hand-written row
      whose stack repeats one band (still 1).
- [x] Logger: a band set row with a stack and a ROM shows `est. mean <n> lbf · <n> in·lbf this set
      — v2 derived curve, not the P18 spec`, computed with the same shared module the server's
      `equipment.bandForce` read runs; the P18 joule estimate stays beside it, unreconciled, and
      the row's `title` spells out that the two numbers come from different models.
- [x] Band picker: a seeded band with only the derived model is selectable (it was hidden behind
      `bandSpec != null` before, which made the whole seeded inventory unusable); its picker line
      reads `est. <min>–<max> lbf`.
- [x] Comparability unchanged and pinned: identity + stack + doubled + ROM, never a derived lbf.
- [x] Web vitest gate unblocked: `apps/web/src/test-setup.ts` restores a working `localStorage`
      when Node 26's own global shadows jsdom's (the 11 failures in
      `-workouts.{sparse,per-set,engagement}.test.tsx` were that, not app code).

## 7. Gates

- [x] `pnpm exec vitest run` (repo root)
- [x] `pnpm biome check .` — no errors (warnings pre-existing)
- [x] `pnpm exec tsc -p apps/api --noEmit` and `-p apps/web --noEmit` — clean
- [x] `pnpm exec openspec validate --all --strict`

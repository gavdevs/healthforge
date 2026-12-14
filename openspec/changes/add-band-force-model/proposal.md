# Proposal: add-band-force-model

**Status: owner-approved 2026-12-13** — _"we need to update HealthForge itself to understand the
force coming from those bands... base things off the website data."_ Spec:
`docs/research/band-force-model.md`. Data: `docs/research/harambe-catalogue/band-ladder.json`
(127 published combos) and the manufacturer captures under the factory scratch `harambe/raw/`.

## Why

P18 was honest and useless: a published lbf range is a _rating_, not a curve point, so every
seeded band carried `min_force_n`/`max_force_n` NULL and every band set stored `volumeJ: null`.
Coach could say "White + Yellow, 20 reps" and nothing about what that pulled. The owner's own
question — what force is coming off those bands — had no answer in the app.

The manufacturer publishes exactly two quantitative things: a 127-row stacking chart (each band's
range, singled and doubled, composed by addition and doubling) and, in the band manual, a stretch
limit: _"Never stretch a band more than 3x its original length."_ Two facts are enough for a
one-parameter physical model, and the model then predicts everything the chart does not.

## What Changes

- **Per-band model fields** (migration 0016): `stiffness_lbf` (C), `lambda_hi` (3.0 — the manual's
  ceiling), `lambda_lo` (the bottom-of-range ratio), `lambda_lo_basis` (how that λ_lo was arrived
  at) and `force_model` (`neo_hookean_v1`). The five published bands are backfilled from their
  singled rating, and their `notes` line drops the stale "volume stays unavailable" clause.
- **`F(λ) = C·(λ − 1/λ²)`** — the neo-Hookean nominal-stress shape for an incompressible elastomer
  in uniaxial extension, with C calibrated so `F(3.0)` equals the published rating maximum. No
  measured curve exists; the shape is textbook and the calibration is disclosed everywhere.
- **Pure domain module** (`packages/shared/src/utils/bandForce.ts`): `bandForceAt(band, λ)`,
  `stackForceAt(stack, λ)`, `setWork(stack, romIn, reps)`, plus the calibration helpers. Imperial
  throughout — lbf, in, in·lbf. A stretch past 3× rest throws, quoting the manual, rather than
  extrapolating.
- **A rep is a length, not a ratio**: the stroke's top is the band's calibrated ceiling and its
  bottom sits `romIn / restLengthIn` of λ earlier, so a 20 in rep on a 38 in band reads a higher
  bottom force than the chart's full-range minimum. `setWork` integrates the stroke by composite
  Simpson 1/3 (the workout domain's existing method) in in·lbf.
- **Reads**: `equipment.list` gains the model fields, `equipment.forceList` adds each band's
  modelled range, `equipment.bandForce` returns force and work at a range of motion; MCP gains
  `list_equipment` and `band_force` so Coach can quote a number.
- **The ladder is the test, not the input**: all 127 published rows must reproduce within 1%,
  singled and doubled, from the model alone.

**Honest scope.** λ_lo is the _ratio-derived_ root (1.765 ≈ the card's 1.766): the bar, plate,
T-plate and CyberPlate manuals publish no platform height, hook offset or mounting height, so a
rig-geometry derivation has nothing to stand on. The row records that basis in `lambda_lo_basis`
and the read says it in words, rather than passing a ratio off as a measurement.

**Out of scope.** No UI redesign (a separate card rebuilds the surfaces); no change to how a
logged set stores its P18 snapshot (`volumeJ` stays null where the basis is missing — the v2 read
is a separate surface and never rewrites history); no measured force curve, no per-exercise rig
geometry, no kg or mm anywhere.

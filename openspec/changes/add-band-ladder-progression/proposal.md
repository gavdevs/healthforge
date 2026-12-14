# Proposal — the band ladder as a progression primitive

Status: draft — implementation card `t_eb7ef610`, worktree `wt/t_eb7ef610`.

## Why

`loadScheme` is free text, so nothing in the app can compute the next step or say
which rung the owner is on. The vendor publishes the missing progression table:
a 127-row stacking chart of its seven 38 in bands, captured read-only at
[`docs/research/harambe-catalogue/band_ladder.json`](../../../docs/research/harambe-catalogue/band_ladder.json)
(commit `d04a4e5`, described in
[`docs/research/harambe-catalogue.md`](../../../docs/research/harambe-catalogue.md)).
The ranges are additive on every row and doubled is exactly twice singled — those
two identities were checked against all 127 rows, so the chart and P18's own
`stackForceCurve` algebra agree.

The owner owns five of the seven colours (Orange → Heavy Green). Those 31
combinations are his usable ladder; the Black and Blue Kong rungs exist in the
dataset and must never be offered. Between two rungs sit the setup sub-steps the
vendor also publishes: a spacer shortens one loop by 1/2 in (four per set), and
the ropes are 5, 6, 12 1/2 and 29 in knot-to-tail.

## What Changes

- **Ladder as data.** A typed 127-rung module in `packages/shared` carrying the
  member bands and the published singled/doubled lbf ranges, tied to the capture
  by a parity test, with the owner's subset derived from his equipment rows.
- **Deterministic stepping.** Owner ladder ordered by singled minimum (strictly
  increasing, so the order is unambiguous), `nextStep`/`previousStep` walk it,
  and a computed stack or a mean force resolves to a rung.
- **Plan linkage.** A planned exercise may name a rung (`ladderStepId`) instead
  of prose. Existing free-text `loadScheme` values keep working untouched.
- **Spacer and rope as sub-steps.** Modelled as setup inputs on a rung — a 1/2 in
  loop shortening per spacer, four rope lengths — never as extra band rows.
- **Surfaces.** `equipment.ladder` for the Workouts page and `get_band_ladder`
  over MCP, both over one service function.

Out of scope: seeding `minForceN`/`maxForceN` from the published ratings (see
[`docs/band-equipment.md`](../../../docs/band-equipment.md) — the curve stays
owner-measured), any force delta for spacers or ropes (the vendor publishes
direction only), auto-progression that rewrites a plan without the owner seeing
it, harness geometry, LP3, deployment.

## Impact

Shared data + utils (`packages/shared`), a read service in
`apps/api/src/features/equipment`, one optional field on `PlannedExerciseSchema`
(plans are JSON in a column, so no migration), the MCP contract table and its
pinned counts (36 → 37 base, 38 → 39 with the Mealforge bridge), `scripts/verify-mcp.sh`,
the Workouts route, and the route test's tRPC mock.

## Acceptance

- The Workouts page lists the owner's 31 rungs, marks the one his latest band set
  sits on, and shows the next step; MCP `get_band_ladder` returns the same list
  and the same next step.
- A test ties every owner rung to a computed stack: with owner equipment whose
  measured curve sits inside each band's published range, the summed stack force
  falls inside that rung's published range, and a doubled stack is exactly twice
  the singled one at every elongation.
- A plan using free-text `loadScheme` produces a byte-identical view before and
  after this change.

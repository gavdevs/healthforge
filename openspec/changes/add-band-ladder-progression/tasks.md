# Tasks — band ladder as a progression primitive

Implementation card `t_eb7ef610`. Synthetic fixtures only: no write to the owner's live server, no
deployment, no merging. Node 22: `PATH="/usr/sbin:/usr/bin:$PATH"`. Source data:
`docs/research/harambe-catalogue/band_ladder.json` and the `mechanics` block of
`catalogue.json` (commit `d04a4e5`); read `docs/research/harambe-catalogue.md` first.

## 1. Shared data and pure math

- [x] 1.1 `packages/shared/src/data/bandLadder.ts`: `LADDER_RUNGS` — 127 typed rows in published
      order (`id` = 1-based position, `label` verbatim, `bands` heaviest→lightest, `lbfSingled`,
      `lbfDoubled`), `LADDER_BANDS` (the seven colours with published ranges and which are the
      owner's kit), and `NEWTONS_PER_LBF = 4.4482216152605` in `utils/bands.ts`.
- [x] 1.2 `packages/shared/src/data/bandLadder.test.ts`: parity against the on-disk capture (every
      row and field), singled range = sum of member published ranges, doubled = 2 × singled, 127
      unique member sets. This test is the drift guard — it must read the JSON, not a copy.
- [x] 1.3 `packages/shared/src/utils/bandLadder.ts`: `bandIdForLabel`, `ownerLadder(ownedBandIds)`
      (ordered by singled min, ties by id), `nextLadderStep` / `previousLadderStep` (null at the
      ends), `stepForStack` (member-set equality; mixed doubling → null), `rungForForceN` (force →
      `{ step, position }`), `LADDER_SETUP` (1/2 in spacer, 4 per set, ropes 5 / 6 / 12 1/2 / 29 in,
      direction-of-effect strings) and a `ladderSetupLabel(setup)` that states the loop shortening
      and rope direction and never a force number. Export from `utils/index.ts`.
- [x] 1.4 `packages/shared/src/utils/bandLadder.test.ts`: owner ladder is 31 rungs, strictly
      increasing minima, Black/Blue Kong excluded; stepping walks up to the top and returns null;
      down likewise; mixed stack → null; label matching (`Orange`, `orange band`, `Light Green`,
      `heavygreen`, `Blue Kong`, `Kong`), an unrecognised label → null; setup never adds rungs and
      its label carries no number that is not a length.
- [x] 1.5 Extend `PlannedExerciseSchema` with optional `ladderStepId` (int 1..127) and
      `LadderSetupSchema` (`spacers` 0..4, `ropeIn` one of 5 / 6 / 12.5 / 29) in
      `packages/shared/src/schemas/workouts.ts`; add the ladder view types
      (`LadderStepView`, `BandLadderView`) beside `ActiveWorkoutView`.

## 2. API service and tRPC

- [x] 2.1 `apps/api/src/features/equipment/ladder.ts`: `bandLadder(db, fromStepId?)` → steps (owner
      ladder), `current` (from the newest logged band set, else null), `next`/`previous`, `subSteps`,
      `excludedRungs`, `unmatchedBands`. Resolve stacks through the existing
      `resolveStack`/`listEquipment`; never invent a rung for an unknown or spec-less band.
- [x] 2.2 `equipment.ladder` tRPC query (input `{ fromStepId? }`) in
      `apps/api/src/features/equipment/router.ts`.
- [x] 2.3 Plan-push validation in `apps/api/src/features/workouts/service.ts`: a `ladderStepId` must
      be a rung of the owner ladder — otherwise `BAD_REQUEST` naming the missing bands. A plan
      without `ladderStepId` must take the existing code path unchanged.
- [x] 2.4 `apps/api/src/band-ladder.test.ts`: the owner fixtures (five bands, measured specs inside
      their published ranges) tie out every one of the 31 rungs — `stackForceCurve` at a fixed
      elongation inside the published singled range, doubled exactly 2× and inside the doubled
      range; `bandLadder` marks the current rung from a logged band set and names the next step;
      `equipment.ladder` returns the same payload over tRPC; a push naming a Blue Kong rung is
      refused; a free-text plan's view is byte-identical to the pre-change shape.

## 3. MCP surface

- [x] 3.1 Register `get_band_ladder` in `apps/api/src/mcp/server.ts` (read, no confirmation) over
      `bandLadder`; add its row to `TOOL_CONTRACTS` in
      `packages/shared/src/schemas/mcp-contract.ts` and to `docs/mcp-write-contract.md` with the
      same five columns.
- [x] 3.2 Move the pinned counts together: `V1_TOOLS` in `apps/api/src/mcp/mcp.test.ts` (25 → 26),
      `docs/mcp-write-contract.md` intro line, and `scripts/verify-mcp.sh` (25/27 → 26/28, header
      comment and the Python fence).
- [x] 3.3 MCP tests in `apps/api/src/mcp/mcp.test.ts`: the tool lists a seeded owner ladder, reports
      the current rung and the next step, is repeat-safe (two identical calls, nothing written).

## 4. Web

- [x] 4.1 `apps/web/src/routes/workouts.tsx`: a "Band ladder" section — the owner's rungs as rows
      (label, singled range, doubled range, lbf labelled as the published rating), the current rung
      marked, the next step called out, one line for spacers and ropes, an honest empty state when
      no band rows are recognised. Plan rows whose exercise names a rung show that rung's label.
- [x] 4.2 Update the route test's tRPC mock (`apps/web/src/routes/-workouts.sparse.test.tsx`) with
      `equipment.ladder`, and add a render test: 31 rungs listed, the current rung and next step
      shown for a seeded payload — and no rung for a band the owner does not own.

## 5. Verification

- [x] 5.1 Gates on the host, Node 22, from the worktree root:
      `pnpm nx run-many --target=test --all --skip-nx-cache`,
      `pnpm biome check .`,
      `pnpm exec tsc -p apps/api --noEmit`,
      `pnpm exec tsc -p apps/web --noEmit`,
      `node_modules/.bin/openspec validate add-band-ladder-progression --strict`.
      `light-phone:test` needs `ANDROID_HOME=/home/gav/android-sdk` and a gitignored
      `apps/light-phone/local.properties`.
- [x] 5.2 Live read on a scratch database: start the API on `:3000` with a scratch `DATABASE_URL`,
      seed five band rows plus one band set, run `vite --port 5173`, and read the rendered Workouts
      page for real (`document.body.innerText` after clicking the collapsible sections) — the 31
      rungs, the current rung, the next step. Then `scripts/verify-mcp.sh` against a scratch API on
      `:8091` to prove the 26/28 surface and the tool's payload.
      _(run by the card worker, not by the implementer: API :3000 + vite :5173 read over CDP —
      31 rungs, current White + Yellow, next White + Yellow + Orange, plan row
      "3 × 10-12 · 2 reps in reserve · White + Yellow"; `verify-mcp.sh` all checks passed at 26
      tools; `get_band_ladder` called live twice with identical payloads and equipment rows
      unchanged; a Black anchor refused as an `isError`.)_
- [x] 5.3 Report in the verdict: files changed, commands run with their real output, the rung/force
      table for the 31 owner rungs, anything left out (LP3, spacer/rope force deltas, auto
      progression), and any pre-existing gate failure that is not this change's.

Gates: `openspec validate add-band-ladder-progression --strict` must pass, and the free-text plan
path must be shown unchanged. Tick only your own boxes in this file — `proposal.md`, `design.md` and
the spec deltas are frozen for this card; report anything that needs them changed in the verdict
instead.

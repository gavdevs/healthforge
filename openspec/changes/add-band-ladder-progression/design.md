# Design — band ladder as a progression primitive

## Context

P18 shipped band equipment (owner-typed force specs) and the estimate math:
`bandForceCurveAt` / `stackForceCurve` / `bandMeanForce` in
`packages/shared/src/utils/bands.ts`, with a doubled band contributing exactly
twice. What is missing is a _progression_ table: `loadScheme` is prose, so the
app cannot say "you are on White + Yellow, next is White + Yellow + Orange".

The vendor's stacking chart is that table. It is captured, not licensed data:
`docs/research/harambe-catalogue/band_ladder.json` (127 rows, commit `d04a4e5`)
holds `combo`, `lbf_singled`, `lbf_doubled` per row, and the mechanics block in
`catalogue.json` holds the spacer (1/2 in per loop, four per set) and rope
(5, 6, 12 1/2, 29 in knot-to-tail) facts. Verified on all 127 rows: the singled
range is the sum of the member bands' published ranges, and the doubled range is
exactly twice the singled one.

## Decisions

### 1. The ladder is a typed data module, parity-tested against the capture

`packages/shared/src/data/bandLadder.ts` exports `LADDER_RUNGS: readonly LadderRung[]`
— 127 rows in published order, `id` = 1-based position in that order:

```ts
export type LadderBandId =
  | 'orange'
  | 'yellow'
  | 'white'
  | 'light-green'
  | 'heavy-green' // the owner's kit
  | 'black' // dataset only — never offered
  | 'blue-kong'; // dataset only — never offered

export interface LadderRung {
  /** published row position, 1..127 */
  id: number;
  /** the vendor's combo label, verbatim */
  label: string;
  /** member band ids, heaviest → lightest, as published */
  bands: readonly LadderBandId[];
  /** published resistance range, lbf */
  lbfSingled: readonly [number, number];
  /** exactly 2 × singled */
  lbfDoubled: readonly [number, number];
}
```

A parity test reads `docs/research/harambe-catalogue/band_ladder.json` from disk
and asserts every row matches, plus the two identities. That keeps the dataset
and the module from drifting without a codegen step, and no build artefact is
checked in twice by hand.

Published ratings are **not** forced into N and never become band specs: P18's
rule is that the force curve stays owner-measured
(`docs/band-equipment.md`). lbf stays lbf and is labelled as the manufacturer's
rating; the new constant `NEWTONS_PER_LBF = 4.4482216152605` exists only so a
computed force can be compared with a published range, in tests and in the rung
lookup.

### 2. The owner's ladder is derived from his equipment rows

`equipment` rows carry no catalog id, so the band is recognised from its label
(`bandIdForLabel`: lowercased, non-letters stripped, `heavygreen` /
`lightgreen` / `bluekong|kong` aliases). The usable ladder is every rung whose
members are all owned band ids, ordered by `lbfSingled[0]` ascending, ties broken
by published `id`. Rungs needing an unowned band are counted in `excludedRungs`
and never appear in a step list.

Consequence, stated plainly: on the owner's five colours the ladder is 31 rungs
with strictly increasing minima (5, 10, … 155 lbf), so "the next step" is a
well-defined successor. In the full 127-row chart the minima repeat (Black and
Heavy Green + White are both 100–200 lbf), which is one more reason the unowned
rows are not offered: their order inside a tie is the vendor's, not a rule.

An equipment band whose label matches no ladder colour is reported in
`unmatchedBands` rather than silently dropped — the UI says to rename it.

### 3. Stepping is pure and total

In `packages/shared/src/utils/bandLadder.ts`:

- `ownerLadder(ownedBandIds)` → ordered `LadderStep[]`.
- `nextLadderStep(steps, id)` / `previousLadderStep(steps, id)` → the neighbour,
  `null` at either end. No wrapping: the top rung has no next step.
- `stepForStack(stack)` → the rung whose member **set** matches the stack
  (`doubled` scales the range, it does not change the rung); a mixed stack
  (some bands doubled, some not) has no rung → `null`, never a guess.
- `rungForForceN(steps, forceN, doubled)` → `{ step, position: 'inside' | 'below' | 'above' }`,
  comparing the force converted to lbf against the rung's published range; when
  outside every rung it returns the nearest end rung with the honest position.

"Where the owner is" is data, not a heuristic: the rung of the newest logged band
set. No band logs → `current: null` and the UI shows the ladder without a marker.

### 4. Spacer and rope are setup inputs on a rung, never rows

`LADDER_SETUP` in the same module:

```ts
{ spacerShortensLoopIn: 0.5, spacersPerSet: 4,
  ropeLengthsIn: [5, 6, 12.5, 29] as const,
  ropeEffect: 'longer rope = less force', spacerEffect: 'a spacer = more force' }
```

`LadderSetupSchema` = `{ spacers: 0..4, ropeIn: 5 | 6 | 12.5 | 29 }`, both
optional. They are recorded and labelled ("2 spacers = loop 1 in shorter ·
5 in rope"), and they produce **no** force number — the vendor publishes only the
direction of the effect. They add no rungs: a test pins 127 and 31 regardless of
setup, which is the whole point of sub-steps below a band change.

### 5. A planned exercise may name a rung

`PlannedExerciseSchema` gains optional `ladderStepId: number` (1..127). Nothing
else changes: `loadScheme` stays free text and a plan without `ladderStepId` is
stored and rendered exactly as today. At push time the service resolves the id
against the **owner** ladder and refuses (`BAD_REQUEST`) a rung that does not
exist or needs an unowned band — that is the "must not be offered" fence
enforced on the write path, not only in the picker.

Both `ladderStepId` and `loadScheme` may be present; the step is the structured
fact, the prose stays Coach's own words.

### 6. One service, two surfaces, no new write tools

`apps/api/src/features/equipment/ladder.ts` builds the payload:
`{ steps, current, next, previous, subSteps, excludedRungs, unmatchedBands }`.
`equipment.ladder` (tRPC, input `{ fromStepId? }`) and `get_band_ladder` (MCP,
same input) both call it. `get_band_ladder` is a read tool: safe to repeat, no
confirmation, and it never writes progression into a plan.

Pinned MCP counts move 36 → 37 base and 38 → 39 with the bridge;
`scripts/verify-mcp.sh`, `docs/mcp-write-contract.md`, `TOOL_CONTRACTS` and
`V1_TOOLS` all carry that number and are updated together.

### 7. The Workouts page shows the ladder as a strip, not a chart

A "Band ladder" section on `/workouts`: the owner's rungs as rows
(`label · 5–10 lbf single · 10–20 doubled`), the current rung marked, the next
step called out above it, and the sub-step facts as one line of text. Plan rows
whose exercise names a rung show the rung label beside the prescription. Units
follow the existing display setting (the ladder's lbf is the published rating and
is shown as such; no kg conversion is invented for it).

## Risks

- **Label matching is a heuristic.** Wrong or fancy band labels degrade to
  `unmatchedBands`; the ladder then offers fewer rungs instead of wrong ones.
  Recorded as a fence, not hidden.
- **Two branches touch band setup.** `factory/per-set-capture` (unmerged) adds
  per-band `spacers` on a logged set. This change adds spacer _facts and
  sub-step labels_ only, and does not touch `LoggedSetSchema` — when that branch
  lands, the logged spacer count and `LADDER_SETUP.spacersPerSet` must agree
  (0–4 in this change vs 0–8 there; merge note, owner's call).

# Proposal: add-p18-band-equipment

**Status: owner-approved 2026-12-02 — D-v2-2** (`docs/v2-decisions-2026-12-02.md`
in the wave worktree): resistance-band modelling is the one genuinely
unclaimed feature found in the app-landscape research
(`docs/research/healthforge-app-research-2026-12-02.md` §5 Q4) — no OSS
workout tracker models bands; the only real implementation (Harambe, closed)
computes force from band specs, records doubled bands, and integrates the
force curve for volume. This change ports those concepts with our own
constants, disclosed as estimates.

Built in its own worktree (`healthforge-worktrees/v2-band-equipment`,
branched from main `29dfffe`) so it lands independently of the v2 wave
(P14–P17). Numbering note: **P18 is reserved for this change** to avoid
`add-pN` collisions with the wave worktree.

## Why

Today a band set must be faked as a weight — the community's honest hack is
averaging a band's min/max resistance and staying "consistent". A band set
has a _load curve_ (force rises with elongation), which is why a band set and
a barbell set with the same "weight" number are incomparable, and why volume
must be an integral over the rep's range, not weight × reps. Modelling the
stack (which bands, doubled or not, over what range of motion) turns band
progression from noise into data — and it costs one table, one pure math
module, and one logging surface.

## What Changes

- **Equipment is data.** An `equipment` table, single-user like everything:
  `label`, `kind` (`band` | `free_weight` | `machine` | `bodyweight`), and
  for bands a force spec `minForceN`, `maxForceN` at `restLengthMm` /
  `maxElongationMm` — numbers the owner copies off the band's printed
  labeling (or measures with a luggage scale), marked as the estimate basis
  they are. Bands sort by minimum force, then label, in every picker.
- **Sets carry an equipment section.** A logged set MAY carry an
  `equipment { romMm, stack[] {equipmentId, doubled} }` section (a doubled
  band pulls as two) — `romMm` is the elongation range swept by the rep
  (anchor-to-endpoint; a body-height-derived default the owner can correct
  once per exercise). Weight-based sets are unchanged; a set is one or the
  other.
- **Band volume is an integral, clearly labeled.** Per set, compute the
  stack's composite force curve (each band linear between its spec points,
  doubled bands ×2), then volume = ∫F dx over `romMm` by composite Simpson
  1/3, mean force included, stored in joules (N·m) at log time — a snapshot,
  protected from later equipment edits like every diary value. Display says
  **"estimate — from band specs"** wherever band volume or force appears.
- **The honest fences.** Band sets never enter weight-PR, projected-1RM or
  best-set math (comparability is the point — keep them separate); the
  per-exercise volume chart gains a band-volume series of its own. Progress
  on bands = band identity + ROM + reps, exactly as the research framed it;
  no automatic progression rules are added.
- **Coach's plans stay prose-compatible.** `push_workout_plan` exercises may
  name equipment in their notes; nothing in the plan schema changes this
  round. The web session logger grows the band stack picker; MCP logging of
  workouts (if later added) will follow the P15 contract.

## Out of scope

Automatic band progression rules; camera-based ROM capture; per-band brand
catalogs or any bundled band database (the table is user-authored);
estimate_warning on band forces (no better-derived number exists to warn
against); changing weight-set logging one bit.

## Impact

- **Specs:** `workout-tracking` gains the three requirements below.
- **Code:** drizzle migration (`equipment` table + set-shape extension in
  `workout_logs.exercises` JSON), `packages/shared/src/utils/bands.ts`
  (pure math: `stackForceCurve`, `bandSetVolume`, `bandMeanForce` — property
  tests: monotonicity in elongation, doubling doubles force, volume scales
  with reps, non-decreasing in ROM, zero-ROM → zero volume), `features/workouts/{service,router}.ts`,
  web session logger + exercise detail charts, settings-free owner UI for
  the equipment list.
- **Data:** additive; existing logs parse as equipment-less sets.

## Acceptance

Worked example (fixture tests): a 15–35 kg band, doubled, over 300 mm ROM →
mean force and volume hand-checked against the linear model and Simpson's
rule; the same exercise's band sets appear in the band series and never in
the PR math; editing a band's spec later leaves logged volume snapshots
untouched; the picker lists "light band (2.5 kg)" before "heavy band (15 kg)".

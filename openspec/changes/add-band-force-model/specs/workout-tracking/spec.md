# workout-tracking — band force model v2 delta

## ADDED Requirements

### Requirement: Bands carry a derived force model, not a measured curve

Every band with a published rating SHALL carry a force model — `stiffness_lbf` (C), `lambda_hi`,
`lambda_lo`, `lambda_lo_basis`, `force_model` — whose curve is the neo-Hookean nominal-stress
shape `F(λ) = C·(λ − 1/λ²)`, with C calibrated so `F(λ_hi)` equals the published rating maximum
and `λ_hi` = 3.0 from the manual's stretch limit. A band with no published rating SHALL keep NULL
model fields, and every force the model reports SHALL be labelled an estimate.

#### Scenario: the published ladder falls out of the model

- **WHEN** the model is calibrated from each band's published rating and evaluated at its
  `lambda_lo` and `lambda_hi`
- **THEN** all 127 published stacking-chart rows reproduce within 1%, singled and doubled, with
  force adding across a stack and doubling exactly 2×

#### Scenario: the λ_lo basis travels with the number

- **WHEN** a band's `lambda_lo` is solved from the published 2:1 rating rather than measured off a
  rig
- **THEN** the row records `ratio_half_force` as its basis, and the read says in words that λ_lo
  is a ratio and not a rig measurement

#### Scenario: the model refuses to extrapolate

- **WHEN** a force is requested at an extension ratio above 3.0
- **THEN** the read fails with an error quoting the manual's 3× stretch limit, not a rescaled or
  clamped number

#### Scenario: a hand-typed band has no number to quote

- **WHEN** a band carries no published rating, or the row is not a band at all
- **THEN** the force read names that gap (no rating to calibrate from; not a band) and reports no
  force, and the equipment read reports null model fields

### Requirement: Force and work are read over a rep's range of motion, in imperial units

A force read SHALL take a stack (each band with its doubling state) and the rep's travel in
inches, and return each band's curve values, the stack's force at both ends of the stroke, the
stroke mean, and the set's work in in·lbf by composite Simpson 1/3 (doubled bands ×2, times reps).
A rep is a length: the stroke's top is the band's ceiling and its bottom `romIn / restLengthIn` of
λ earlier. No kg, mm or joules.

#### Scenario: a doubled White band over a 20 in rep

- **WHEN** the read is asked for a doubled White band (published 20–40 lbf, 38 in long) over a
  20 in rep for 10 reps
- **THEN** the stack reads 80 lbf at the top of the stroke and 63.98 lbf at the bottom (λ 3.0 →
  2.4737), a mean of 72.06 lbf, and 14,411.58 in·lbf for the set

#### Scenario: a shorter rep starts higher on the curve

- **WHEN** the same stack's rep is shortened from 20 in to 10 in
- **THEN** the top force is unchanged and the bottom force rises, because the stroke sweeps a
  narrower λ window

### Requirement: The equipment card reports each band's modelled range beside its printed rating

A band row on the equipment surface SHALL keep the printed rating visible and add the model's range
as `est. <min>–<max> lbf` with its C, its λ window and the λ_lo basis in words. A band with no
published rating SHALL report that gap instead of a range, and the surface SHALL say once that the
`est.` number is a model calibrated to the rating, not a measured curve. Every band-force number
SHALL be imperial only.

#### Scenario: the seeded White band

- **WHEN** the equipment surface renders the seeded White 38 in band (published 20–40 lbf)
- **THEN** the row reads `20–40 lbf` for the rating and
  `est. 20–40 lbf · C 13.85 lbf · λ 1.765–3.0 · λ_lo ratio-derived, not rig-measured` underneath it

#### Scenario: a band with no published rating

- **WHEN** a hand-typed band carries no rated range, so no C can be calibrated
- **THEN** the row says "no published rating — no force model" and shows no lbf figure, while P18's
  "no measured spec" fence still states that logged band volume stays unavailable

#### Scenario: imperial on every display mode

- **WHEN** the owner's units display is metric
- **THEN** the band-force line still reads lbf and inches, with no kg, mm or joule anywhere on it

### Requirement: The used-by column counts logged sets, once per set, across every log

The equipment surface's used-by count for a row SHALL be the number of **logged** set entries whose
stack carries that `equipmentId`, counted once per set (a stack naming the same row twice is still
one set) and over **every** workout log, not a page of them. It SHALL NOT be derived from an active
plan's prescription, and it SHALL NOT be limited by the history page's page size. A row that no log
has carried SHALL report zero.

#### Scenario: two logs reference the same band

- **WHEN** two workout logs each contain a set carrying the same band — one of them with the band
  doubled
- **THEN** the band's used-by count is 2: one per logged set, not 3 (doubling is not a second set)
  and not 0

#### Scenario: prescription is not usage

- **WHEN** a band appears only in the active plan's session prescription and no log has carried it
- **THEN** its used-by count is 0, and the count never changes when the plan is edited or completed

#### Scenario: history is longer than a page

- **WHEN** more logs exist than the history surface loads at once
- **THEN** the used-by count still counts every log, so a band used only in an older log does not
  read 0

### Requirement: The logger shows a set's model force and work beside P18's estimate

A band set row with a stack and a range of motion SHALL show the model's mean force in lbf and the
set's work in in·lbf, labelled `est.` and attributed to the v2 derived curve, and SHALL name P18's
joule estimate as a different model rather than merging the two figures. A band SHALL be pickable
when either force basis exists — the P18 measured spec or the derived model.

#### Scenario: a doubled White band over a 20 in rep

- **WHEN** a set carries a doubled White band, a 20 in range of motion and 10 reps
- **THEN** the row reads "est. mean 72.1 lbf · 14,412 in·lbf this set — v2 derived curve, not the
  P18 spec"

#### Scenario: no stroke length, no estimate

- **WHEN** a band set records a stack but no range of motion
- **THEN** the row shows no lbf or in·lbf estimate — the question is unanswerable, not zero

#### Scenario: a seeded band is selectable

- **WHEN** the owner opens a set's band picker
- **THEN** a seeded band with only the derived model is offered (its picker line reads
  `est. <min>–<max> lbf`), where P18 alone offered nothing without a measured spec

### Requirement: Band comparability stays setup-based, never force-based

Two band sets SHALL be comparable only by exercise identity, literal set index and the full setup
(band identity, stack, doubled, orientation, attachment, spacers and ROM). A modelled mean force or
work figure SHALL never be an input to comparability.

#### Scenario: equal estimates, different setups

- **WHEN** two band sets would read a similar modelled mean force but differ in band identity,
  doubling or ROM
- **THEN** they are not comparable, and the difference names the field that differs

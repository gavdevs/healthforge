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

# workout-tracking — P18 delta

## ADDED Requirements

### Requirement: Bands are equipment with an honest, incomplete physics model

The app SHALL store user-authored equipment, where a band carries a force
spec — `minForceN` / `maxForceN` at `restLengthMm` / `maxElongationMm` —
entered from the band's printed labeling or measured, and presented as
estimates. Band pickers SHALL sort by minimum force, then label. Equipment
edits SHALL NOT rewrite logged history (values captured at log time are
snapshots).

#### Scenario: band pickers sort by the force that starts the rep

- **WHEN** the picker renders two bands, "heavy" (15–35 kg) and "light"
  (2.5–8 kg)
- **THEN** the light band lists first, each row showing its force range and
  label

#### Scenario: a spec edit leaves logged sets alone

- **WHEN** the owner corrects a band's `maxForceN` after sets were logged
- **THEN** previously logged volume and mean force values are unchanged
  (snapshot rule), and only future sets use the corrected spec

### Requirement: A band set logs a stack with a doubled flag and a range of motion

A logged set MAY carry an equipment section: `equipment { romMm, stack[] }`
with per-band `equipmentId` + `doubled` flag entries. A band set SHALL NOT
simultaneously carry weight values, and band sets SHALL NOT enter weight-PR,
projected-1RM, or best-set math; band volume SHALL render as its own series
in the exercise charts, labeled "estimate — from band specs".

#### Scenario: band sets stay out of the weight leaderboard

- **WHEN** an exercise has both barbell sets and band sets in its history
- **THEN** PR and projected-1RM consider only the barbell sets, and the
  volume chart carries a separate band series

#### Scenario: a set is one kind of load

- **WHEN** a log attempts to record both a barbell weight and a band stack
  on one set
- **THEN** validation refuses with an honest error rather than storing
  ambiguous data

### Requirement: Band volume is the integral of the stack's force curve over the range of motion

The app SHALL compute each band set's composite force curve — each band
linear between its spec points, doubled bands contributing twice — mean
force, and volume = ∫F dx over `romMm` by Simpson's 1/3, stored at log
time in joules. The math SHALL live in one pure module, property-tested:
force is non-decreasing in elongation per band; doubling doubles force at
every elongation; volume scales linearly with reps, non-decreasing in ROM
(quadratic for a rising curve); zero ROM yields zero volume.

#### Scenario: one doubled band over a known range

- **WHEN** a doubled 15–35 kg band is logged with `romMm` 300 and 10 reps
- **THEN** the stored mean force doubles the single-band curve at every
  point, and the stored volume matches the same integration on the
  reference fixture to within floating-point tolerance

#### Scenario: an underspecified stack refuses honestly

- **WHEN** a set references a band with no force spec, or `romMm` is absent
- **THEN** the set stores no volume (not zero) and the UI says the force
  basis is missing rather than padding it with a guess

# workout-tracking — per-set band capture delta

## ADDED Requirements

### Requirement: Each band in a set records its own setup

A logged set's equipment section SHALL carry an ordered `stack` whose entries
each record `equipmentId`, `doubled` (the single/doubled bit) and optional
per-band `orientation`, `attachment` and `spacers`. Each entry's configuration
SHALL apply to that band only; the app SHALL NOT copy one entry's orientation,
attachment or spacer count onto another band or onto another set.

#### Scenario: two bands with different modes on one set

- **WHEN** a set logs White as single and Yellow as doubled, both longways to a
  door anchor with no spacers
- **THEN** the stored set carries two entries, each with its own `doubled`,
  `orientation`, `attachment` and `spacers`, and neither inherits from the other

#### Scenario: editing one set leaves its neighbours alone

- **WHEN** the owner changes set 2's band stack after set 1 was saved
- **THEN** set 1's stored entries are byte-identical to what was saved

### Requirement: A stack lists each band once and leaves unrecorded fields blank

An equipment row SHALL appear at most once per stack — two of the same band are
recorded as `doubled: true`. Omitted or null per-band fields mean "not
recorded" and SHALL NOT be inferred from another band, another set or nominal
band ratings.

#### Scenario: a duplicated catalog row is refused

- **WHEN** a payload lists the same `equipmentId` twice in one stack
- **THEN** validation refuses with an instruction to use `doubled: true`

#### Scenario: unrecorded fields stay unrecorded

- **WHEN** a set is logged without `orientation`, `attachment` or `spacers`
- **THEN** those fields are stored null, never defaulted from another band or
  a previous set

### Requirement: Band setup is loggable without a force estimate

`romMm` SHALL be optional on a set's equipment section. A set with a stack and
no `romMm` SHALL be stored with its full setup and `meanForceN` and `volumeJ`
null. A logged set SHALL accept an optional `rir` (0–10) independently of
`rpe`. The app SHALL NOT produce a force, work or tension figure from nominal
band ratings, orientation or attachment, and SHALL NOT substitute a number when
the estimate basis is missing.

#### Scenario: a setup-only set round-trips

- **WHEN** a set is logged with two bands, no `romMm` and no RIR
- **THEN** reading the log returns both band entries unchanged with
  `meanForceN` and `volumeJ` null

#### Scenario: the estimate appears only when the basis is complete

- **WHEN** the same stack is logged with a `romMm` that all bands resolve
- **THEN** the existing P18 estimate is stored, labeled as an estimate from band
  specs, without changing any categorical field

#### Scenario: RIR without RPE

- **WHEN** a set is logged with `rir: 2` and no `rpe`
- **THEN** `rir` is stored as 2, `rpe` stays null, and neither is derived from
  the other

### Requirement: Comparable history requires exercise, set index and identical setup

A set SHALL be comparable to a past set only when exercise identity,
`setIndex`, and the full recorded setup match. Setup equality SHALL be the
multiset of `{equipmentId, doubled, orientation, attachment, spacers}` (band
order irrelevant), plus `romMm` with null matching only null. Null orientation
and attachment SHALL normalise to `unknown` for comparison only. Reps, RIR, RPE,
notes and date SHALL NOT affect comparability.

#### Scenario: the owner's two Floor Press sets are not comparable

- **WHEN** set 1 is White single and set 2 is White + Yellow both doubled on the
  same date
- **THEN** a lookup from set 2 returns no match against set 1, while a lookup
  for set 2 against an earlier White + Yellow doubled set 2 does match

#### Scenario: band order does not break comparability

- **WHEN** one date records White then Yellow and another records Yellow then
  White with identical modes and attachments
- **THEN** the two sets are comparable

### Requirement: A comparison read returns exact matches or an explicit none

A comparison read SHALL return only exact matches for the requested exercise
and set index, and SHALL state when no comparable set exists instead of falling
back to another setup, another set index, or exercise-wide history. A reported
mismatch SHALL name the differing field(s) of the most recent candidate with
the same exercise and set index.

#### Scenario: a different mode is not comparable

- **WHEN** this week's set 1 uses White doubled and last week's set 1 used
  White single
- **THEN** the lookup returns no match and names the differing mode

#### Scenario: weight history never stands in for a band set

- **WHEN** a band set is compared against a weight set of the same exercise and
  index
- **THEN** they are not comparable

### Requirement: A logged set may record its cadence

A logged set SHALL accept an optional `cadence` describing its repetition tempo as
`{ downS?, pauseS?, upS? }` — non-negative seconds, each independently optional. An absent
phase SHALL be stored null and SHALL NOT be inferred, defaulted to a plan's prescription, or
derived from the set's duration. Cadence SHALL NOT affect comparability, RIR, RPE or any force
estimate.

#### Scenario: tempo recorded without a prescription

- **WHEN** a set is logged with `cadence: { downS: 3, upS: 1 }`
- **THEN** the log returns 3 s and 1 s with `pauseS` null, and an identical set logged later is
  still comparable on exercise, index and setup alone

#### Scenario: cadence is never invented

- **WHEN** a set is logged with no cadence
- **THEN** every phase is null and no value is copied from another set, the plan, or the session's
  duration

### Requirement: The web logger chooses load kind and setup per set

The web Workouts logger SHALL record load kind (`weight` or `bands`) and the
full band setup per set row, SHALL allow copying a neighbouring set's setup as
an editable draft, and SHALL render each saved row from its own stored setup.
Reopening a session whose sets differ SHALL preserve every row's stored stack,
`romMm`, RIR and load kind. A band set SHALL NOT be silently rewritten as a
weight set (or the reverse) when another row's controls change.

#### Scenario: mixed sets reopen unchanged

- **WHEN** a session is saved with set 1 White single and set 2 White + Yellow
  doubled, then reopened
- **THEN** each row shows its own bands and modes, and saving again without
  edits produces the same payload

#### Scenario: copying is explicit and editable

- **WHEN** the owner copies set 1's setup into set 2 and changes Yellow to
  singled
- **THEN** only set 2's draft changes, and the copy is not applied to any other
  row or exercise

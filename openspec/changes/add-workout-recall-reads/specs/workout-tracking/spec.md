# Workout tracking delta

## ADDED Requirements

### Requirement: Last performance recall

The app SHALL answer the most recent performance of one movement — the recalled set's reps, its recorded
RIR/RPE, the band setup in words, and the mass only when that set was a free-weight one. A movement never
logged SHALL answer null; an unknown library id SHALL be refused.

#### Scenario: the newest performance wins

- **WHEN** one movement was logged three times, oldest to newest, with different sets
- **THEN** recall reports the newest log's date and that log's recalled set, not an older performance
- **AND** the recalled set is the highest-index set that happened, so a failed 0-rep top set is skipped
  in favour of the last set with reps on it

#### Scenario: a movement that was never logged

- **WHEN** recall is asked about a library exercise with no session log
- **THEN** the answer is null, with no fabricated reps, mass or volume
- **AND** asking about an unknown library id is an error naming the id, not a null answer

#### Scenario: a band performance is recalled as its setup

- **WHEN** the newest performance of a movement was logged with a band stack
- **THEN** recall reports the stack in words (band labels with singled/doubled) and a null mass
- **AND** a weight performance reports the mass and no setup summary

### Requirement: Exercise identity resolution

Exercise identity SHALL resolve by library id first, then by trimmed case-folded logged name, so a
legacy log written without library ids is still matched.

#### Scenario: a log written before library references

- **WHEN** the newest log of a movement carries a name but no exercise id
- **THEN** a read selected by the library id or by that name resolves to the same performance
- **AND** a row whose id names a different exercise is not matched on a shared name

### Requirement: Per-kind exercise history

The app SHALL return one exercise's trend points tagged with load kind and that kind's unit, split into
mass (kg) and band (J) series, so no consumer can plot one against the other. Mass SHALL be the day's
best Epley estimate over loaded free-weight sets; band SHALL be the day's stored band work. The read
SHALL NOT fabricate a value, and SHALL answer empty series when the movement was never logged.

#### Scenario: one movement logged with both kinds

- **WHEN** an exercise has free-weight sets on two dates and band sets on a third
- **THEN** the history carries two mass points in kg and one band point in J
- **AND** the mass series contains no band point and the band series contains no mass point

#### Scenario: honest gaps instead of invented numbers

- **WHEN** an exercise's only sets are bodyweight (zero added mass), or its band sets stored no volume
- **THEN** the history carries no mass point for those sets and no band point for the unbased band sets
- **AND** an exercise with no log at all returns empty series, not a null payload

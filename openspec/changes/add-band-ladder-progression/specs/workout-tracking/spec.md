## ADDED Requirements

### Requirement: The band ladder ships as typed data

The shared package SHALL carry the vendor's 127-row band stacking chart as typed data: per row the
member bands and the published singled and doubled resistance ranges in lbf, with the singled range
equal to the sum of the member bands' published ranges and the doubled range exactly twice the
singled one. A parity test SHALL tie every row to the captured dataset file.

#### Scenario: the module matches the capture row for row

- **WHEN** the parity test reads `docs/research/harambe-catalogue/band_ladder.json`
- **THEN** all 127 rows match the module's members, labels and both ranges, no member set repeats,
  and singled is the sum of the members while doubled is exactly twice singled

#### Scenario: the owner's five colours make a 31-rung ladder

- **WHEN** Orange, Yellow, White, Light Green and Heavy Green are owned
- **THEN** the ladder lists 31 rungs from Orange (5–10 lbf) to Heavy Green + Light Green + White +
  Yellow + Orange (155–310 lbf), strictly increasing by minimum

### Requirement: Only the owner's rungs are offered

The usable ladder SHALL be the rungs whose member bands the owner owns, ordered by singled minimum
with ties broken by published row position. Rungs needing an unowned band SHALL never be offered as
steps and SHALL be counted as excluded, and an equipment band whose label matches no published
colour SHALL be reported as unmatched rather than guessed at.

#### Scenario: Black and Blue Kong are never offered

- **WHEN** the owner's equipment holds no Black or Blue Kong band
- **THEN** no offered step names either colour and the payload counts the excluded rungs

#### Scenario: an unrecognised band label narrows the ladder honestly

- **WHEN** an equipment band's label matches no published colour
- **THEN** it is reported as unmatched and no rung depends on it

### Requirement: Ladder stepping is deterministic

Ladder stepping SHALL answer from data alone: the rung a stack sits on (member-set equality, so
doubling scales the range and never changes the rung), the rung the newest logged band set sits on,
and the next and previous rungs, null at either end instead of wrapping. A stack mixing doubled and
singled bands SHALL resolve to no rung rather than a guess.

#### Scenario: stepping up from a rung

- **WHEN** the current rung is White + Yellow and the next step is requested
- **THEN** the answer is White + Yellow + Orange (35–70 lbf singled), and the next step from the top
  rung is null

#### Scenario: a mixed stack has no rung

- **WHEN** a stack holds White doubled and Yellow singled
- **THEN** the ladder reports no matching rung and does not pick the nearer candidate

### Requirement: Spacer and rope are sub-steps, not band rows

A rung SHALL carry optional setup inputs — 0–4 spacers (each shortens one loop by 1/2 in) and a rope
of 5, 6, 12 1/2 or 29 in knot-to-tail — labelled with the vendor's direction of effect only. Setup
inputs SHALL NOT create ladder rows and SHALL NOT produce a force number.

#### Scenario: setup shortens the loop without adding a rung

- **WHEN** a rung carries four spacers and the 5 in rope
- **THEN** the label states a 2 in shorter loop and the stronger-rope direction, the ladder still
  holds its 127 published rungs and the owner's 31, and no force estimate is added

### Requirement: A planned exercise may name a ladder rung

A planned exercise MAY carry an optional `ladderStepId` naming a rung instead of prose. A push SHALL
refuse a step id that does not exist or that needs a band the owner does not own. A plan carrying
free-text `loadScheme` and no `ladderStepId` SHALL be stored and rendered exactly as before this
change.

#### Scenario: naming a rung round-trips

- **WHEN** a plan exercise carries the step id for Heavy Green + White
- **THEN** the plan reads back with that step id and the rung label beside its prescription

#### Scenario: an unowned rung is refused at the write path

- **WHEN** a push names the rung for Blue Kong
- **THEN** the push fails with an explicit message about the bands the owner does not own

#### Scenario: free text keeps working

- **WHEN** a plan is pushed with `loadScheme: "2 reps in reserve"` and no step id
- **THEN** the stored plan view is identical to the same push before this change

### Requirement: A ladder rung agrees with the computed stack

For every rung in the owner's ladder, the computed force of that rung's stack SHALL fall inside the
rung's published range when the contributing bands' measured curves sit inside their own published
ranges, and a doubled stack SHALL equal exactly twice the singled stack at every elongation.

#### Scenario: every owner rung ties out

- **WHEN** the owner's five bands carry measured specs inside their published ranges and each of the
  31 rungs' stacks is evaluated at a fixed elongation
- **THEN** each stack's force converted to lbf lies inside that rung's published singled range, the
  same stack with every band doubled lies inside the doubled range, and it is 2× the singled force

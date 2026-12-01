# nutrition-plans — P16 delta

## ADDED Requirements

### Requirement: A plan may carry named meal slots with targets and items

A nutrition plan MAY carry `meals`: named slots with an optional target
(kcal and/or any macro), and optional `items` — cached foods or mapped recipes
with grams. Slot targets SHALL be hints: the day's plan targets remain the
source of truth, and each slot's target SHALL be validated to sum within the
plan's daily targets. A plan with no slots SHALL behave exactly as before
this change; existing plans read as slot-less.

#### Scenario: a plan with a protein-forward breakfast slot

- **WHEN** Coach pushes a plan whose breakfast slot carries 500 kcal / 40 P
  and items of eggs and mapped-recipe hash
- **THEN** the push stores the slot, and the day view shows the slot's
  planned target beside the day's totals

#### Scenario: slot targets do not double-count against the day

- **WHEN** a slot's target exceeds what the day's targets leave for the
  remaining slots
- **THEN** the push fails with the validation error naming the slot and the
  plan day, and no plan is written

### Requirement: A planned slot logs in one tap with snapshots as ever

Logging a planned slot SHALL write each staged item through the ordinary
diary path — grams as staged, nutrition captured at log time per the
snapshot rule — and SHALL mark the slot logged for that date. Items that are
mapped recipes log through the recipe path. A slot with no items logs
nothing and displays as planned-only.

#### Scenario: one tap logs the whole slot

- **WHEN** the owner taps "log breakfast" on a slot holding two cached foods
- **THEN** two diary entries are written with log-time snapshots, and the slot
  shows planned vs eaten for that date

#### Scenario: one-tap is honest about a recipe that needs mapping first

- **WHEN** a slot's recipe item is not yet mapped
- **THEN** the logging refuses with the recipe's needs-mapping state rather
  than logging an estimated entry

### Requirement: Plan targets record their provenance

A plan push MAY carry `targetProvenance` — `formula` (computed from intake
and weight trend), `measured`, or `user_asserted`. When present it SHALL be
stored with the plan and returned by the plan reads and the weekly summary,
so a number can say where it came from instead of implying authority
it lacks.

#### Scenario: an asserted target is labeled as such

- **WHEN** a plan is pushed with `targetProvenance: user_asserted` and read
  back through `get_active_nutrition_plan`
- **THEN** the response names the provenance, and the weekly summary's
  targets line does likewise

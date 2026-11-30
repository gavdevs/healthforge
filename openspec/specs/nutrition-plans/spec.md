# nutrition-plans Specification

## Purpose

The nutrition half of the coach loop: weekly kcal + macro targets with per-day overrides, pushed by Coach over MCP with the rationale stored verbatim. Exactly one plan is active at a time (partial unique index, mealforge pattern); history is preserved and browsable with a per-day planned-vs-actual adherence overlay.

## Requirements

### Requirement: One active nutrition plan

The app SHALL enforce exactly one active nutrition plan at a time via a partial unique index on
the active status (mealforge's lifecycle pattern), and a push SHALL archive the currently-active
plan and insert the new one in a single transaction — both moves land or neither does. Archived
plans SHALL be preserved in history, browsable with a per-day planned-vs-actual adherence overlay.

#### Scenario: second push archives the first

- **WHEN** a new plan is pushed while another is active
- **THEN** the prior plan's status becomes completed (with a completion timestamp), the new plan
  is active, and both appear in history with exactly one row active

#### Scenario: completing without a replacement

- **WHEN** the active plan is completed (by id or implicitly)
- **THEN** no plan is active, and completing an already-completed plan is an explicit error

### Requirement: Weekly targets with per-day overrides

A plan SHALL carry base daily targets (kcal, protein, carbs, fat), an optional signed rate goal
(kg/week), an optional protein floor, and optional per-day target overrides keyed by full date
within the plan week. The app SHALL refuse overrides keyed outside the plan week. A plan stays
authoritative from its week start onward until replaced or completed.

#### Scenario: override inside the week

- **WHEN** a plan defines a per-day override for a date within its week
- **THEN** that date's targets are the base overlaid with the override's provided fields, and
  other days use the base targets unchanged

#### Scenario: the diary measures against the plan

- **WHEN** an active plan covers the viewed date
- **THEN** the day view's goal bar uses the plan's resolved targets (with the plan's name
  visible), and before the plan's week start the settings-level goals return as the fallback

### Requirement: Rationale and provenance stored verbatim

Every plan SHALL store the pushing agent's plain-language rationale verbatim, who pushed it
(coach over MCP / manual from the web / the future auto mode), its week start, and creation and
completion timestamps.

#### Scenario: history answers "why did we run this week?"

- **WHEN** a plan row is read from history
- **THEN** its rationale, pusher, week start, and targets are exactly what was pushed

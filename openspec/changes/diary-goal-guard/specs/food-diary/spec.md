## ADDED Requirements

### Requirement: A missing goal is stated, never drawn as zero

When no source states a positive daily target, the diary SHALL say so in the page body — one row reading
"No active goals — set them" alongside the control that opens the goals editor — and SHALL NOT render a
track, bar, meal trace or percentage axis for that day. A partial goals object SHALL still render the
comparison, and any row without its own denominator SHALL report "No target" rather than a zero.

#### Scenario: no active plan and no settings goals

- **GIVEN** every nutrition plan row is completed and no settings goal is set
- **WHEN** a diary day is opened
- **THEN** the target line renders the single no-active-goals row and the goals button
- **AND** no `target-bar`, meal trace or percentage scale is drawn for that day

#### Scenario: an all-zero goals object

- **GIVEN** the day's goals are present but every value is zero
- **WHEN** the target line renders
- **THEN** it reports no active goals, because zero is not a denominator

#### Scenario: one real target among absent ones

- **GIVEN** the day states only a calorie goal
- **WHEN** the target line renders
- **THEN** the comparison renders with the calorie row's percentage and one bar
- **AND** the macro rows report "No target" instead of a percentage

### Requirement: The fallback names the last plan

When the day is not measuring against an active plan, the day view SHALL report the most recently
completed plan's name, week start, completion stamp and completion reason, and the diary SHALL display
that plan and its week beside the goal source.

#### Scenario: a diary day after the plan was completed

- **WHEN** a date is viewed after the last active plan was completed
- **THEN** the day view reports the completed plan's name and week start
- **AND** the diary shows "Last plan: … · week of …" next to the goal source, with the completion reason
  when one was recorded

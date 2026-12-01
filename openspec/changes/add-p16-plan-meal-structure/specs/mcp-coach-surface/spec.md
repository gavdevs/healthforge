# mcp-coach-surface — P16 delta

## ADDED Requirements

### Requirement: log_planned_meals logs a plan slot, retry-safe

`log_planned_meals` SHALL accept a user-local date and a slot name, log the
slot's staged items through the ordinary diary path, and be retry-safe: a
repeat for the same date+slot replaces that slot's planned entries rather
than duplicating them. It SHALL refuse with an honest error when the active
plan has no such slot for that date, and it SHALL join the P15 write contract
classified as a write with retry-safe semantics.

#### Scenario: coach logs dinner as planned, twice

- **WHEN** `log_planned_meals` is called twice for the same date and slot
  with identical items
- **THEN** the second call replaces the first set, leaving exactly one entry
  per item and no duplicates

#### Scenario: an absent slot is refused honestly

- **WHEN** the call names a slot the active plan does not carry
- **THEN** the call fails with the plan's actual slot names, and nothing is
  logged

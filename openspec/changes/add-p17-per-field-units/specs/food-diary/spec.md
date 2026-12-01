# food-diary — P17 delta

## ADDED Requirements

### Requirement: Energy and water display units are per-field preferences

The units preference SHALL offer two per-field overrides — energy
(`kcal` | `kj`, default `kcal`) and water (`ml` | `floz` | `cup`, default
deriving from the display preference) — honored by every energy and water
readout through the shared formatter module. Storage SHALL remain canonical
(kcal, ml) and no input SHALL be unit-converted by a preference; a bare
`kj` readout SHALL carry the exact kcal value secondary, per the P12
secondary-exact-value convention.

#### Scenario: water reads in cups while the goal stays ml

- **WHEN** the owner sets water to `cup` and the day history renders
- **THEN** water entries display as cups with the exact ml secondary
  ("3 cups (710 ml)"), and a quick-add still logs ml

#### Scenario: energy reads in kilojoules while the engine stays kcal

- **WHEN** the owner sets energy to `kj` and the day totals render
- **THEN** totals display in kJ with the exact kcal secondary, while plan
  pushes, the engine, and MCP payloads remain kcal

#### Scenario: mass is never per-field

- **WHEN** any per-field unit is changed
- **THEN** weight, tape, grams and cooked-weight readouts follow only the
  global display preference — no mass override exists

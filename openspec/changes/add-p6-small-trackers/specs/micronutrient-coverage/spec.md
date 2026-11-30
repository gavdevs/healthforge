# micronutrient-coverage — P6 delta

## ADDED Requirements

### Requirement: A shipped Daily Values reference table

`packages/shared` SHALL ship a small, hardcoded table of FDA Daily Values for adults (21 CFR
§101.9 — the reference the labels themselves use), distinguishing goal nutrients from limits
(sodium, saturated fat, cholesterol are ceilings, not targets). Every entry SHALL be keyed to the
canonical micro keys or the core protein/fiber/sodium columns with matching units, so the
coverage math never converts a unit. The table is reference data, not a medical claim.

#### Scenario: units line up by construction

- **WHEN** the coverage math reads a nutrient
- **THEN** the amount and its Daily Value share the table's unit (calcium in mg against 1,300 mg,
  selenium in µg against 85 µg, protein in g against 50 g)

### Requirement: Coverage is computed from log-time snapshots, honestly

The day's (or the 7-day average's) coverage SHALL be computed from diary entries' log-time
snapshots — label-tier foods contribute exactly the fields their label carried and nothing more.
A nutrient no contributing entry carried SHALL display "not tracked," never a fabricated 0%, and
the view SHALL report how many reference nutrients the logged foods actually carried. Week mode
reports an average day.

#### Scenario: a hand-checked day

- **WHEN** a seeded day logs 200 g of a lab food (calcium 130 mg, iron 1.8 mg, selenium 20 µg
  per 100 g; protein 20, fiber 3, sodium 100) and 100 g of a 4-field label food (calcium 50 mg)
- **THEN** protein reads 50 g = 100% DV, fiber 6 g = 21.43%, sodium 200 mg = 8.70% (a limit),
  calcium 310 mg = 23.85%, iron 3.6 mg = 20%, selenium 40 µg = 47.06% — each matching the
  reference table by hand arithmetic

#### Scenario: label-tier honesty on display

- **WHEN** a nutrient nothing carried is rendered
- **THEN** the row reads "not tracked" with no bar, and the panel's headline counts the carried
  nutrients (the seeded day: 6 of the reference nutrients carried)

### Requirement: Informational, never plan-driving

The coverage view SHALL be a web-only informational surface: no MCP tool exposes it, and the
engine's intake/weight math never reads it. Micronutrient gaps are information for the owner in
v1 (spec §2.6).

#### Scenario: the coach surface stays review-shaped

- **WHEN** the MCP tool list is read on either configuration
- **THEN** no coverage tool exists — the view lives on the diary page only

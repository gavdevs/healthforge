# weekly-engine Specification

## Purpose

The deterministic math that makes the app standalone-sellable: expenditure from the energy-balance identity, suggested targets with hold-protein, and Carbon-style guardrails (change cap, calorie floor, completeness gate, rate ceiling, time-off exclusion, adherence-neutrality) — all pure, property-tested functions in packages/shared, all constants tunable. The engine suggests; Coach decides.

## Requirements

### Requirement: Deterministic expenditure estimate

The engine SHALL estimate expenditure as pure functions in `packages/shared`, from
`meanDailyIntake − (ΔtrendWeight × tissueEnergyDensity) / coveredSpanDays`. Every constant
SHALL be a settings-level tunable shipped as a default, not a claim.

#### Scenario: what the mean covers

- **WHEN** the trailing window (default 14 days) is evaluated
- **THEN** the mean covers days logging at least the plausibility floor (default 500 kcal) over
  eligible (non-time-off) days, and the ΔtrendWeight spans the window's own day-transitions,
  anchored on the trend point before the window starts when weight data allows

#### Scenario: the tissue blend

- **WHEN** the observed or goal rate is converted to stored energy
- **THEN** the density blends fat (default 7,700 kcal/kg) and lean (default 1,000 kcal/kg)
  linearly by rate of change — slow loss is fattier — with the blend anchors tunable

#### Scenario: flat weight reads exactly

- **WHEN** the trend is flat over a fully logged window
- **THEN** the estimate equals the mean logged intake exactly

#### Scenario: monotone intake

- **WHEN** logged intake rises with the trend flat
- **THEN** the estimate rises strictly

### Requirement: Suggested targets with hold-protein

The engine SHALL suggest weekly targets as `expenditure + rateGoal × goalTissueEnergy / 7`
(signed kg/week; 0 = maintenance), with the pre-guardrail raw value exposed for transparency.

#### Scenario: hold-protein and the remaining split

- **WHEN** the gates pass and a suggestion is produced
- **THEN** protein holds the active plan's value by default (else the plan's floor, else a
  configurable g/kg default), and the remaining kcal splits across carbs and fat by the active
  plan's stated carb:fat energy ratio, else a configurable default fraction

### Requirement: Guardrails, all configurable

The engine SHALL apply and visibly flag: a per-week target change cap (default ±300 kcal/day)
against the previous plan's kcal; a hard calorie floor; a logging completeness gate (default
80% of eligible days); a rate ceiling (default 1.0% bodyweight/week); and adherence-neutrality by
construction — the math sees actual intake and actual weight only, never plan compliance.

#### Scenario: each clamp flags

- **WHEN** the raw suggestion exceeds the change cap, the floor, or the rate ceiling
- **THEN** the corresponding flag is present on the suggestion with the numbers that drove it

#### Scenario: under-logged week

- **WHEN** fewer than the gate fraction of eligible window days are logged
- **THEN** no suggested targets are produced, the explicit reason is "insufficient data", and
  the summary asks for logging rather than pushing a number

#### Scenario: over-eating is never punished

- **WHEN** two weeks hold identical weight but one logged substantially more intake
- **THEN** the higher-intake week's suggestion is strictly higher — no make-up penalty exists
  anywhere in the inputs

### Requirement: Time-off windows

The app SHALL accept time-off windows (start/end date + label), and the engine SHALL exclude
those days from means and completeness denominators and flag them in the summary.

#### Scenario: a vacation day of 9,000 kcal

- **WHEN** one window day is a flagged feast and the rest are ordinary
- **THEN** the mean intake is exactly the ordinary days' mean, the day counts in neither the
  denominator nor the completeness numerator, and the flag names the excluded day and label

### Requirement: Property-tested engine

The engine SHALL be property-tested (fast-check): monotonicity, each guardrail clamp, the
completeness gate, adherence-neutrality, and time-off exclusion — plus one fully hand-checked
worked example with the arithmetic written out in test comments (P1's pattern).

#### Scenario: the worked example

- **WHEN** the canonical synthetic inputs run through the engine
- **THEN** every output matches the hand-computed constants documented alongside the assertions

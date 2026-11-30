# weight-trend Specification

## Purpose

The canonical weight number: raw weigh-ins upserted per day, an interpolated EWMA trend line (half-life a tunable, default 7 days) computed in packages/shared, and a kg/week rate readout — the trend, not the scale, drives every downstream decision.

## Requirements

### Requirement: Daily weigh-in

The app SHALL accept one weigh-in per day (date + kg), upserting when re-weighed, and
SHALL keep raw entries unmodified — trend values are always computed, never stored as
truth.

#### Scenario: re-weigh same day

- **WHEN** a second weigh-in arrives for a date that already has one
- **THEN** the day's weigh-in is replaced (one entry per date) and history is unaffected

### Requirement: Interpolated EWMA trend weight

The trend computation SHALL fill missing weigh-in days by linear interpolation between
bracketing weigh-ins, then compute an exponentially-weighted moving average with a
configurable half-life (default 7 days). The implementation SHALL live in
`packages/shared` so the API, web, and tests use the identical math, and SHALL match a
hand-checked worked example on synthetic data (unit + property tests: gap interpolation
exactness, the half-life closed form, rate-of-change convergence and sign).

#### Scenario: gap interpolation

- **WHEN** weigh-ins exist on day 1 (80.0 kg) and day 3 (80.4 kg) with day 2 missing
- **THEN** the series fed to the EWMA carries 80.2 kg for day 2

#### Scenario: half-life behavior

- **WHEN** the raw series steps to a new value and holds for exactly one half-life
- **THEN** the trend has moved half of the initial gap toward the new value

### Requirement: Rate of change readout

The app SHALL report the trend's rate of change in kg/week over a trailing window
(default 14 days, full-span fallback when fewer days exist), displayed alongside raw vs
trend series on one chart.

#### Scenario: linear loss reads exactly

- **WHEN** the trend over the trailing window is linear
- **THEN** the readout equals that slope in kg/week and updates as new weigh-ins arrive

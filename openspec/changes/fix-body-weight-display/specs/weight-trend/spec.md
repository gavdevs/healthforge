## ADDED Requirements

### Requirement: Shared body-weight display and entry units

Light Phone Body and web Progress SHALL offer Imperial (lb) and Metric (kg) through the same server display setting. Body-weight history, trend, deltas and weekly goals SHALL use that setting. Weigh-in drafts SHALL keep their entry unit until submitted or discarded and be validated against the canonical 20–400 kg interval. The clients SHALL convert at entry and rendering boundaries only; food weights, stored weigh-ins, API and MCP units SHALL remain unchanged.

#### Scenario: Switch while editing

- **GIVEN** a draft entered in pounds
- **WHEN** the saved display setting changes to Metric
- **THEN** the readouts show kilograms, but the draft still identifies and submits its value as pounds converted to kilograms exactly once
- **AND** switching alone does not write or round an existing weigh-in

#### Scenario: Relaunch offline after a confirmed selection

- **GIVEN** the phone last confirmed Metric for this server
- **WHEN** a request to switch to Imperial fails and the phone relaunches offline
- **THEN** the phone does not claim Imperial was saved and still shows Metric with its cached weight data

#### Scenario: Weighed food in either mode

- **WHEN** a person uses a scale to enter a food weight
- **THEN** the client accepts and sends grams regardless of the body-weight setting

## MODIFIED Requirements

### Requirement: Rate of change readout

The app SHALL calculate the trend rate in canonical kg/week over a trailing window (default 14 days, full-span fallback when fewer days exist). Web Progress SHALL display raw and trend series on one chart and the rate in the selected body-weight units.

#### Scenario: linear loss reads exactly

- **WHEN** the trailing trend is linear
- **THEN** the canonical rate equals its slope in kg/week and the displayed rate converts that slope to the selected unit

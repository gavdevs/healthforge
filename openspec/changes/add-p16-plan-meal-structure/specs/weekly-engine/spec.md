# weekly-engine — P16 delta

## ADDED Requirements

### Requirement: Suggested targets are accepted or declined, and the answer is recorded

The weekly check-in view SHALL offer an explicit decision on the engine's
suggested targets: accept, decline, or decline with a plain-language reason.
The decision SHALL be recorded keyed by check-in week, latest-wins, and the
next weekly summary SHALL surface the most recent decision with its reason.
Accepting SHALL NOT itself write a plan — pushing remains Coach's explicit
act; the record is the shared answer to "we suggested X, the owner said Y".

#### Scenario: a decline carries a reason into next week's summary

- **WHEN** the owner declines a suggestion with reason "holding through the
  training camp deload" and the following check-in runs
- **THEN** the new summary shows last week's suggestion, the decline, and
  the reason beside the fresh suggestion

#### Scenario: an unreviewed suggestion stays a suggestion

- **WHEN** a check-in week closes with no recorded decision
- **THEN** nothing was applied by the app, and the summary reports the
  suggestion as unreviewed rather than silently treating silence as consent

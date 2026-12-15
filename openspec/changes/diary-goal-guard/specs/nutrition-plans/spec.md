## ADDED Requirements

### Requirement: Why a plan stopped being active

Every write that completes a nutrition plan SHALL record a completion reason beside the completion
stamp: `push` when the next week's push archived it, `manual` when the web closed it, `mcp` when Coach
closed it over MCP. `rollover` is accepted for a future time-based rollover. A row completed before this
trail existed SHALL report no reason rather than an invented one, and the plan reads SHALL carry the
reason alongside the status and stamp.

#### Scenario: a push archives the prior week

- **WHEN** a new plan is pushed while another is active
- **THEN** the archived row's status is completed and its reason is `push`

#### Scenario: the two close-out surfaces

- **WHEN** the web's complete action closes the active plan
- **THEN** the stored reason is `manual`
- **AND** the same close-out through Coach's MCP tool stores `mcp`

#### Scenario: a row from before the trail

- **GIVEN** a plan completed before the reason column existed
- **WHEN** it is read from history
- **THEN** its reason is absent, not guessed, and the history view says the reason was not recorded

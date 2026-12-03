# MCP Coach surface delta after P15

## MODIFIED Requirements

### Requirement: MCP tool surface v1

The MCP endpoint SHALL expose nutrition plan lifecycle, workout context, workout draft creation and reading, workout preview and confirmed completion, weekly review, nudges, weight and food logging, search, and app info. Tools SHALL share the application services, be pinned by surface tests, and return failures as `isError` text results. Coach SHALL NOT have a workout activation operation.

#### Scenario: the Sunday loop over MCP

- **WHEN** a client previews and pushes a nutrition plan twice on separate explicit confirmations, reads the summary, and completes with `confirm: true`
- **THEN** the second real push archives the first, the summary reflects the seeded data, and completing leaves no active nutrition plan; preview writes nothing and real push remains retry-unsafe

#### Scenario: the workout block rides the same rails

- **WHEN** Coach saves a workout draft and previews it against the active plan
- **THEN** the owner can open the exact revision's review; MCP preview writes nothing, a real `push_workout_plan` call fails without activation, and active reads still return dated session outcomes

#### Scenario: refusing an invented quantity

- **WHEN** `log_food` is called without a quantity, or with conflicting cached food ID, live source/reference or quick-entry inputs
- **THEN** it fails with an explicit instruction instead of logging a guess

#### Scenario: live food resolves through the cache

- **WHEN** `log_food` receives a live search result's source and source reference
- **THEN** the selected food is cached and the entry logs against the cached row

### Requirement: Initialize instructions block

The initialize response SHALL derive a plain text block under 2,000 characters from the write contract, pinned by tests. It SHALL distinguish workout draft/preview and owner activation from nutrition push confirmation, indicate safe and unsafe retries, and retain date conventions and refusal boundaries.

#### Scenario: the block teaches the conventions

- **WHEN** a client initializes
- **THEN** the block covers app-local dates, no unmentioned dates, no invented nutrients, no history edits without confirmation, no medical advice, no MCP photo access, safe same-day weight retry, unsafe food and real nutrition push retries, and workout owner review without Coach activation

### Requirement: One summary, two surfaces

The weekly summary SHALL give MCP and client surfaces the same adherence, trend and rate, expenditure confidence, suggested targets with flags, excluded time-off dates and due workout outcomes, with each displayed in the client's presentation units only at the rendering boundary.

#### Scenario: dashboard matches the tool

- **WHEN** an identical synthetic week is read through web, the LP3 summary and MCP
- **THEN** saved values and evidence counts agree after presentation conversion

#### Scenario: workout completion lands in the review

- **WHEN** a seeded workout week includes partial, skipped and completed sessions
- **THEN** each response distinguishes the outcomes and matches the plan-week denominator, and expenditure and nutrition suggestions match the no-workout fixture

### Requirement: Plan pushes preview without writing

`push_nutrition_plan` and `push_workout_plan` SHALL retain P15 `dry_run: true` validation without writes and report the potential archived plan and resolved dates/targets or sessions. Real nutrition pushes SHALL retain P15 behavior. Real workout pushes SHALL fail with the owner review path after cutover.

#### Scenario: a dry-run proposes, a push commits

- **WHEN** a client dry-runs a nutrition push against an active plan, then pushes the same payload on the owner's explicit confirmation with no intervening change
- **THEN** the dry run writes nothing and the real push archives the plan named by the preview

#### Scenario: an invalid payload fails identically in dry run and push

- **WHEN** the client omits a required target in either nutrition push mode
- **THEN** both fail with the same validation error and neither writes

#### Scenario: Preview does not authorize a later push

- **WHEN** Coach obtains a valid dry run, then calls `push_workout_plan` without `dry_run: true`
- **THEN** the preview reports the candidate and potential archival without a write; the real call returns `isError` with the owner review path and neither plan nor log history changes

### Requirement: Destructive completions enforce confirmation

`complete_nutrition_plan` and `complete_workout_plan` SHALL require `confirm: true` on the MCP surface, failing with an effect-specific `isError` without it. New workout callers SHALL send the named block ID. Future destructive tools SHALL require explicit confirmation.

#### Scenario: an unconfirmed completion is refused, not performed

- **WHEN** Coach calls completion without `confirm: true`
- **THEN** the tool explains the archival effect, leaves the active plan unchanged and writes nothing

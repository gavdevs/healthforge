# mcp-coach-surface Specification

## Purpose

The bot half of the product: a deliberately small, review-shaped MCP surface where every tool maps to a step in Coach's loop — intake logging, mid-week nudges, the Sunday summary, and the two-step plan push — with the initialize instructions block teaching the conventions, and the same service functions backing both the tools and the web's tRPC routes.

## Requirements

### Requirement: MCP tool surface v1

The MCP endpoint SHALL expose the v1 coach surface — nutrition plan lifecycle, workout plan
lifecycle, weekly review, nudges, weight and food logging, search, and app info (16 tools,
pinned by test). Every tool SHALL wrap the same service functions the tRPC routes call, and
failures SHALL return `isError` text results.

#### Scenario: the Sunday loop over MCP

- **WHEN** a client pushes a plan twice, reads the summary, and completes
- **THEN** the second push archives the first (history preserved, exactly one active), the
  summary reflects the seeded data, and completing leaves no active plan

#### Scenario: the workout block rides the same rails

- **WHEN** a client pushes a two-week workout plan, reads the active plan, and completes it
- **THEN** the push archives any prior active workout plan in the same transaction, the active
  read returns every session's computed date and done state, and completing leaves no active
  workout plan

#### Scenario: refusing an invented quantity

- **WHEN** `log_food` is called without a quantity, or with more than one of its three modes
  (cached foodId / live source+ref / quick kcal entry)
- **THEN** the call fails with an explicit instruction instead of logging a guess

#### Scenario: live food resolves through the cache

- **WHEN** `log_food` receives a live search result's source + sourceRef
- **THEN** the food is fetched and cached (cache-on-selection) and the entry logs against the
  cached row

### Requirement: Initialize instructions block

The `initialize` response SHALL carry a plain-text instructions block under 2,000 characters,
with a unit test owning the budget. The block SHALL state the date convention, the
idempotency/retry behavior of each write tool — including that both plan pushes (`nutrition`
and `workout`) archive the previous active plan, so a retry creates a row and the push happens
only on confirmation — and the refusal boundaries.

#### Scenario: the block teaches the conventions

- **WHEN** a client initializes
- **THEN** the block covers: dates are user-local `YYYY-MM-DD` and responses carry the server's
  `today`/`nowLocal` (never compute dates locally, never log an unmentioned date); `log_weight`
  retries are safe, both plan pushes create rows so confirm first, `log_food` is not
  retry-safe; never invent kcal or macros, never edit history without confirmation, the
  two-step plan push, no medical advice, progress photos unreachable by design

### Requirement: Mid-week nudge codes with severities

`get_day_status` SHALL return the day's totals against the plan's targets plus nudge codes with
severities — `low_intake_today`, `stale_weight_log`, and `no_active_plan` — each response
carrying the server-local `nowLocal` so the caller can weigh the codes against the time of day.

#### Scenario: a stale, under-logged day

- **WHEN** the day is 25% logged against the plan and the last weigh-in is 10 days old
- **THEN** `low_intake_today` reports below 70% of planned kcal at high severity (severity
  rising as the fraction falls) and `stale_weight_log` at medium (beyond 3 days, rising with
  staleness)

#### Scenario: fresh install

- **WHEN** no plan is active and nothing is logged
- **THEN** `no_active_plan` and `stale_weight_log` both speak, at low and high severity

### Requirement: Onboarding reports its next step

`get_next_best_action` SHALL report the next unmet setup step — baseline weight, first logged
meals, first pushed plan, then the weekly review — so the bot never infers onboarding state.

#### Scenario: fresh install

- **WHEN** nothing has been logged or pushed
- **THEN** the next action is logging a baseline weight and `ready` is false

### Requirement: One summary, two surfaces

The weekly summary assembly SHALL be exposed both as the MCP `get_weekly_summary` tool and over
tRPC for the dashboard, rendering the same numbers: adherence, weight trend + rate, expenditure
with confidence, suggested targets with flags, time-off exclusions, and workout completion
(sessions done vs planned in the plan week containing today).

#### Scenario: dashboard matches the tool

- **WHEN** a seeded synthetic week is read through both surfaces
- **THEN** the Check-in page's numbers match the `get_weekly_summary` payload against a
  hand-checked expectation

#### Scenario: workout completion lands in the review

- **WHEN** a seeded workout week reports its completion percentage
- **THEN** both surfaces report the same done/planned counts and percentage, and the
  expenditure/suggestion math is unchanged by the presence of workout data

# mcp-coach-surface — P6 delta

## MODIFIED Requirements

### Requirement: MCP tool surface v1

The MCP endpoint SHALL expose the v1 coach surface — nutrition plan lifecycle, workout plan
lifecycle, weekly review, nudges, weight and food logging, water and fasting logging, search,
and app info (18 tools, pinned by test). Every tool SHALL wrap the same service functions the
tRPC routes call, and failures SHALL return `isError` text results.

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

#### Scenario: the small trackers ride the base surface (P6)

- **WHEN** `log_water` and `log_fast` are called from chat
- **THEN** both wrap the same tracker services the dashboard calls: water appends honestly (a
  repeat adds another glass), a fast start is idempotent per open fast, and a fast end closes
  the open fast — erroring honestly when none is open

### Requirement: Initialize instructions block

The `initialize` response SHALL carry a plain-text instructions block under 2,000 characters,
with a unit test owning the budget on both variants (base and bridge-enabled). The block SHALL
state the date convention, each write tool's retry behavior — both plan pushes archive (confirm
first); `log_food` and `log_water` are NOT retry-safe; `log_fast` start is idempotent, its end
honest — and the refusal boundaries.

#### Scenario: the block teaches the conventions

- **WHEN** a client initializes
- **THEN** the block covers: dates are user-local `YYYY-MM-DD` and responses carry the server's
  `today`/`nowLocal` (never compute dates locally, never log an unmentioned date); `log_weight`
  retries are safe, both plan pushes create rows so confirm first, `log_food` and `log_water`
  are not retry-safe, `log_fast` start is idempotent and its end is honest; never invent kcal or
  macros, never edit history without confirmation, the two-step plan push, no medical advice,
  progress photos unreachable by design

### Requirement: Mid-week nudge codes with severities

`get_day_status` SHALL return the day's totals against the plan's targets plus nudge codes with
severities — `low_intake_today`, `stale_weight_log`, and `no_active_plan` — each response
carrying the server-local `nowLocal` so the caller can weigh the codes against the time of day.
Since P6 the same payload SHALL carry the day's water total against the goal and the open fast
with its elapsed minutes, so a mid-week check-in sees the small trackers without another call.

#### Scenario: a stale, under-logged day

- **WHEN** the day is 25% logged against the plan and the last weigh-in is 10 days old
- **THEN** `low_intake_today` reports below 70% of planned kcal at high severity (severity
  rising as the fraction falls) and `stale_weight_log` at medium (beyond 3 days, rising with
  staleness)

#### Scenario: fresh install

- **WHEN** no plan is active and nothing is logged
- **THEN** `no_active_plan` and `stale_weight_log` both speak, at low and high severity, and the
  tracker blocks report the honest zero state (0 ml against the goal, no open fast)

### Requirement: One summary, two surfaces

The weekly summary assembly SHALL be exposed both as the MCP `get_weekly_summary` tool and over
tRPC for the dashboard, rendering the same numbers: adherence, weight trend + rate, expenditure
with confidence, suggested targets with flags, time-off exclusions, workout completion, and —
since P6 — the water average vs goal and the week's fasting windows. The engine's intake/weight
math never sees the tracker roll-ups: assembly only.

#### Scenario: dashboard matches the tool

- **WHEN** a seeded synthetic week is read through both surfaces
- **THEN** the Check-in page's numbers match the `get_weekly_summary` payload against a
  hand-checked expectation

#### Scenario: workout completion lands in the review

- **WHEN** a seeded workout week reports its completion percentage
- **THEN** both surfaces report the same done/planned counts and percentage, and the
  expenditure/suggestion math is unchanged by the presence of workout data

#### Scenario: the tracker roll-ups land in the review (P6)

- **WHEN** a week with logged water and fasts is read through either surface
- **THEN** the water block averages per calendar day (unlogged days count as zero) against the
  goal, and the fasting block lists the windows overlapping the week with minutes clamped at
  the edges — while the expenditure estimate and suggested targets stay byte-identical to a
  tracker-less read

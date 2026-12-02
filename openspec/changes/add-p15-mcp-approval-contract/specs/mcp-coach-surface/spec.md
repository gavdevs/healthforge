# mcp-coach-surface — P15 delta

## MODIFIED Requirements

### Requirement: MCP tool surface v1

The MCP endpoint SHALL expose the v1 coach surface — nutrition plan
lifecycle, workout plan lifecycle, weekly review, nudges, weight and food
logging, search, and app info (19 base tools, +2 mealforge-bridge tools when
the bridge is configured, pinned by test). Every tool SHALL
wrap the same service functions the tRPC routes call, and failures SHALL
return `isError` text results.

#### Scenario: the Sunday loop over MCP

- **WHEN** a client pushes a plan twice, reads the summary, and completes
- **THEN** the second push archives the first (history preserved, exactly one active), the
  summary reflects the seeded data, and completing with `confirm: true` leaves no active plan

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

## ADDED Requirements

### Requirement: Destructive completions enforce confirmation

A destructive tool SHALL demand its confirmation in the tool schema, not in
prose: `complete_nutrition_plan` and `complete_workout_plan` SHALL require
`confirm: true`, and a call without it SHALL fail with `isError` naming the
effect the caller declined to confirm, writing nothing. Deletion-flavored
tools that arrive later on the surface SHALL start with the same parameter.

#### Scenario: an unconfirmed completion is refused, not performed

- **WHEN** `complete_nutrition_plan` or `complete_workout_plan` is called
  without `confirm: true`
- **THEN** the call fails with `isError` explaining that the active plan would
  be archived, and the active plan is unchanged

### Requirement: Plan pushes preview without writing

`push_nutrition_plan` and `push_workout_plan` SHALL accept an optional
`dry_run: true` that validates the payload against the same schema as a real
push and, without writing, returns the plan that would be archived (or "no
active plan") and the incoming row's computed week dates and per-day targets.
A real push's behavior SHALL be unchanged from pre-P15.

#### Scenario: a dry-run proposes, a push commits

- **WHEN** a client dry-runs a nutrition push against an active plan and then
  pushes the same payload on the owner's confirmation
- **THEN** the dry run writes no row and leaves both plan tables byte-identical,
  and the real push archives exactly the plan the dry run named

#### Scenario: an invalid payload fails identically in dry run and push

- **WHEN** a payload omits a required target the schema demands
- **THEN** both the `dry_run` call and the real push fail with the same
  `isError` and write nothing

### Requirement: The written write-contract is the spec of record for tool effects

The repo SHALL carry a write contract (`docs/mcp-write-contract.md`) naming,
for every MCP tool: its effect class (read / write / destructive), the
confirmation it demands, its idempotency/retry behavior, and its refusal
boundaries. The `initialize` instructions block SHALL be derived from that
same contract table, with a unit test asserting the block stays under 2,000
characters.

#### Scenario: the block and the contract cannot drift

- **WHEN** the contract table changes a tool's effect class or confirmation
- **THEN** the instructions block reflects it without any separate edit, and
  the budget test still passes

#### Scenario: every tool is classified

- **WHEN** a new tool is registered on the surface without a contract row
- **THEN** a unit test fails, forcing the contract to name its effect class,
  confirmation demand, and retry behavior

#### Scenario: the refusal boundaries survive the projection

- **WHEN** the block is rendered from the contract table
- **THEN** it still states: never invent kcal or macros; never log an
  unmentioned date; never edit history without confirmation; no medical
  advice; progress photos unreachable by design

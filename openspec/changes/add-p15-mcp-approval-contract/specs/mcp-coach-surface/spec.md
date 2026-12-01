# mcp-coach-surface — P15 delta

## MODIFIED Requirements

### Requirement: MCP tool surface v1

The MCP endpoint SHALL expose the v1 coach surface — nutrition plan lifecycle,
workout plan lifecycle, weekly review, nudges, weight and food logging,
search, and app info (20 tools, pinned by test). Every tool SHALL wrap the
same service functions the tRPC routes call, and failures SHALL return
`isError` text results. Destructive tools SHALL enforce their confirmation in
the tool schema, not in prose: a completion call without `confirm: true`
SHALL fail with `isError` naming the effect the caller declined to confirm,
and SHALL write nothing.

#### Scenario: the Sunday loop over MCP

- **WHEN** a client pushes a plan twice, reads the summary, and completes
- **THEN** the second push archives the first (history preserved, exactly one active), the
  summary reflects the seeded data, and completing with `confirm: true` leaves no active plan

#### Scenario: an unconfirmed completion is refused, not performed

- **WHEN** `complete_nutrition_plan` or `complete_workout_plan` is called
  without `confirm: true`
- **THEN** the call fails with `isError` explaining that the active plan would
  be archived, and the active plan is unchanged

#### Scenario: refusing an invented quantity

- **WHEN** `log_food` is called without a quantity, or with more than one of its three modes
  (cached foodId / live source+ref / quick kcal entry)
- **THEN** the call fails with an explicit instruction instead of logging a guess

#### Scenario: live food resolves through the cache

- **WHEN** `log_food` receives a live search result's source + sourceRef
- **THEN** the food is fetched and cached (cache-on-selection) and the entry logs against the
  cached row

### Requirement: Plan pushes preview without writing

`push_nutrition_plan` and `push_workout_plan` SHALL accept an optional
`dry_run: true` that validates the full payload against the same schema as a
real push and returns, without writing: the identity of the plan that would be
archived (or "no active plan"), the computed week dates and per-day targets of
the incoming row, and the archived-then-active sequence number the next real
push creates. A real push's behavior SHALL be unchanged from pre-P15.

#### Scenario: a dry-run proposes, a push commits

- **WHEN** a client dry-runs a nutrition push against an active plan and then
  pushes the same payload on the owner's confirmation
- **THEN** the dry run writes no row and leaves both plan tables byte-identical,
  and the real push archives exactly the plan the dry run named

#### Scenario: an invalid payload fails identically in dry run and push

- **WHEN** a payload omits a required target the schema demands
- **THEN** both the `dry_run` call and the real push fail with the same
  `isError` and write nothing

## ADDED Requirements

### Requirement: The written write-contract is the spec of record for tool effects

The repo SHALL carry `docs/mcp-write-contract.md` naming, for every MCP tool:
its effect class (read / write / destructive), the confirmation it demands
(none / `dry_run` available / `confirm: true` required), its idempotency and
retry behavior, and its refusal boundaries (never invent kcal or macros;
never log an unmentioned date; never edit history without confirmation;
progress photos unreachable by design). The `initialize` instructions block
SHALL be derived from this contract — same table, one projection — with an
unit test asserting the block stays under 2,000 characters and states
every destructive tool's confirmation and every write tool's retry behavior
faithfully.

#### Scenario: the block and the contract cannot drift

- **WHEN** the contract table changes a tool's effect class or confirmation
- **THEN** the instructions block reflects it without any separate edit, and
  the budget test still passes

#### Scenario: every tool is classified

- **WHEN** a new tool is registered on the surface without a contract row
- **THEN** a unit test fails, forcing the contract to name its effect class,
  confirmation demand, and retry behavior

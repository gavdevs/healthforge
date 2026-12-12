# mcp-coach-surface (delta, add-mcp-coverage-ledger)

## ADDED Requirements

### Requirement: Every app procedure is classified

The repo SHALL carry a coverage ledger naming every procedure on `appRouter` and classifying it as
wrapped by a named tool or deliberately unexposed with a reason. A test SHALL enumerate the router
and fail when a procedure is absent from the ledger, when a ledger row names a procedure that does
not exist, or when a row names a tool that is not registered.

#### Scenario: an unclassified route fails CI

- **WHEN** a procedure is added to `appRouter` and the ledger is not updated
- **THEN** the coverage test fails and names the procedure

#### Scenario: a stale row fails CI

- **WHEN** the ledger names a procedure that has been renamed
- **THEN** the coverage test fails and names the row

### Requirement: The remaining domains are reachable

The surface SHALL expose named tools covering trackers (water and fasting), settings (goals, units and
trend configuration), plan history, weekly time-off, recipes (list, get, map, cooked weight),
coverage reads, equipment (list, create, update, delete) and progress metrics and entries. Tools
covering several procedures SHALL select behaviour with an explicit `op` or `view` parameter rather
than duplicating near-identical tools.

#### Scenario: a settings change from chat

- **WHEN** Coach sets the weight unit to pounds over MCP
- **THEN** the web shows pounds after a reload and the same value comes back from the units read

#### Scenario: a fasting correction

- **WHEN** the owner corrects a fast's end time over MCP
- **THEN** the fast reads back with the corrected end and the day's fasting total reflects it

### Requirement: Deliberate exceptions are written down

The ledger SHALL record, for every unexposed procedure, the reason. Progress photo bytes,
`data.import`, the `device.*` sync procedures and the food-source diagnostics SHALL be unexposed or
confirm-gated, and the reason SHALL appear in `docs/mcp-write-contract.md`.

#### Scenario: photos remain out of reach

- **WHEN** a client enumerates the surface
- **THEN** no tool returns or accepts progress photo bytes, and the contract names that as a deliberate
  exception

### Requirement: One table supplies contract, guidance and test

The write contract, the `initialize` instructions block and the pinned surface test SHALL be derived
from or asserted against one table of tool rows, so adding a tool without a contract row fails CI.

#### Scenario: a new tool without a contract row

- **WHEN** a tool is registered and `docs/mcp-write-contract.md` has no row for it
- **THEN** the test fails, naming the missing row

#### Scenario: the instructions budget holds

- **WHEN** the instructions block is regenerated with the new write classes
- **THEN** it remains under 2,000 characters and the budget test passes

# MCP scheduled workouts delta

## ADDED Requirements

### Requirement: MCP exposes exact scheduled-instance reads and owner-directed commands

MCP SHALL expose active schedule and exact instance/history readback, read-only set comparison for a given slot and setup candidate, set saves with explicit partial or complete intent, skip, safe skip undo, and separate restart preview and confirmation. These SHALL use the same identity, revision, receipt, outcome and validation contracts as web and LP3. New writes SHALL record only explicitly owner-supplied facts and directions, not Coach-inferred actuals or autonomous progression.

#### Scenario: Explicit facts round-trip over MCP

- **WHEN** the owner directs a partial save with two indexed actuals, later explicitly skips a different instance and reads both by ID
- **THEN** MCP returns the exact saved inputs and states (including omitted slots, scheduled and actual dates, revision and next action), matching the application API
- **AND** existing plan push and completion tools keep their effects; restarting is not a push, plan completion or content change

#### Scenario: Readback distinguishes receipt from current state

- **WHEN** the client retries an operation after a lost response or confirms an out-of-date restart preview
- **THEN** an exact committed retry returns its original receipt, current read by ID returns the current state, and a stale uncommitted write produces an intelligible `isError` with no side effect
- **AND** skip, undo, late correction, edits of historical actuals and restart commit demand explicit owner direction and `confirm: true`; restart preview is read-only and does not authorize commit on its own

### Requirement: Coach instructions distinguish evidence from authorization

The MCP tool inventory, write contract and initialize instructions SHALL classify the new reads and writes, their required evidence, confirmation, effects, retries and refusals without lifting P15 limits. Only authorized weekly reads SHALL include optional workout check-in observations when that independent capability is enabled.

#### Scenario: Discovery describes recovery without granting authority

- **WHEN** a client initializes and lists tools
- **THEN** documented commands distinguish exact retry from resubmission with changed content, differentiate partial from complete evidence, forbid inferring actuals or rolling skips forward, and do not advertise Coach check-in writes
- **AND** the existing 2,000-character initialize budget and unrelated write/refusal contracts remain in force

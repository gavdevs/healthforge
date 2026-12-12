# mcp-coach-surface (delta, add-mcp-food-library-write)

## ADDED Requirements

### Requirement: The foods library is writable over MCP

The MCP surface SHALL expose `create_food`, `update_food`, `list_foods`, `set_food_favorite` and
`get_food_portions`. Each SHALL wrap the same service function its tRPC counterpart calls, and
failures SHALL return `isError` text results.

#### Scenario: create, then read back

- **WHEN** `create_food` is called with a name, a 4 oz portion, per-100g values, micros, provenance
  `label` and a source URL
- **THEN** `list_foods` with that name and `get_food` by the returned id both return the same values,
  and `get_food` returns the cooked-from citation and the named portion

#### Scenario: a retried create does not duplicate

- **WHEN** `create_food` is called twice with the same `clientRef`
- **THEN** the second call succeeds with the same `foodId` and one row exists

#### Scenario: a quick-entry-only meal becomes a linked food

- **WHEN** a food created over MCP is logged with `log_food` and a portion
- **THEN** the resulting entry carries that `foodId` and is not a quick add

### Requirement: Food writes obey the written contract

`create_food`, `update_food` and `set_food_favorite` SHALL be classified in
`docs/mcp-write-contract.md` with their effect class and retry behaviour; the `initialize`
instructions block SHALL keep its under-2,000-character budget while naming the new write class.

#### Scenario: the contract and the surface agree

- **WHEN** the MCP test enumerates registered tools against the contract table
- **THEN** every tool has a row, every row names a registered tool, and the instructions budget test
  passes

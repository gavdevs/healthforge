## ADDED Requirements

### Requirement: Band ladder read tool

The MCP surface SHALL expose `get_band_ladder` — a read tool, safe to repeat, no confirmation —
returning the owner's ladder, the rung the newest logged band set sits on, the next and previous
rungs (null at either end), the spacer and rope sub-step facts, and the count of rungs excluded for
unowned bands. It SHALL call the same service function as the web's `equipment.ladder` query.

#### Scenario: Coach reads the ladder and the next step

- **WHEN** `get_band_ladder` is called with no arguments while the latest band set is on White +
  Yellow
- **THEN** the payload lists the owner's rungs, marks White + Yellow as current, names White +
  Yellow + Orange as the next step, and reports the rungs needing Black or Blue Kong as excluded

#### Scenario: read-only by construction

- **WHEN** `get_band_ladder` is called twice
- **THEN** both calls return the same payload and no plan, log or equipment row is written

### Requirement: Pinned MCP surface counts

The pinned MCP surface counts SHALL be 26 base tools and 28 with the Mealforge bridge, asserted by
the contract table, the tool-list test and `scripts/verify-mcp.sh`.

#### Scenario: the count moves with the new tool

- **WHEN** a client lists tools with no Mealforge bridge configured
- **THEN** exactly 26 tools are registered, `get_band_ladder` among them, and the bridge-aware count
  is 28 with both bridge tools present

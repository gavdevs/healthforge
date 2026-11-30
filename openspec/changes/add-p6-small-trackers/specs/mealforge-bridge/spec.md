# mealforge-bridge — P6 delta

## MODIFIED Requirements

### Requirement: The bridge is config-gated end to end

The recipe bridge SHALL be enabled when `MEALFORGE_URL` is set, and hidden entirely when it is
unset: no bridge MCP tools in `tools/list`, no bridge surface in the web Recipes section, and no
bridge semantics in the coach instructions block. The base surface the bridge hides behind is
the 18-tool P6 base (the P6 trackers `log_water` and `log_fast` are always present, bridge or
not); configured, the surface is exactly 20 — never a partial bridge.

#### Scenario: unset hides the bridge entirely

- **WHEN** the server runs without `MEALFORGE_URL`
- **THEN** `tools/list` answers exactly the 18-tool base surface (including `log_water` and
  `log_fast`) with neither bridge tool present, and the web Recipes section reports the bridge as
  unconfigured

#### Scenario: set registers both tools

- **WHEN** the server runs with `MEALFORGE_URL` set to a reachable mealforge
- **THEN** `tools/list` answers exactly 20 tools including `import_mealforge_recipe` and
  `log_mealforge_recipe`, and the web Recipes section lists chef recipes for import

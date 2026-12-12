# mcp-coach-surface (delta, add-nutrient-presence)

## ADDED Requirements

### Requirement: Coach reads the same coverage the app shows

`get_diary_day` and `get_day_status` SHALL return per-nutrient coverage (`value`, `knownCount`,
`entryCount`) for the day and per meal, and SHALL NOT report a numeric zero for a nutrient no entry
reported.

#### Scenario: a day of vendor panels over MCP

- **WHEN** Coach reads a day whose entries publish only kcal and macros, then reads a second day
  where one entry published sodium
- **THEN** the first read shows sodium unknown with `knownCount: 0`, the second shows the published
  value with `knownCount: 1`, and neither invents a zero

#### Scenario: net carbs are answerable

- **WHEN** a day includes a xylitol-sweetened entry with a reported sugar-alcohol amount
- **THEN** `get_day_status` reports the polyol total and a net-carb figure that subtracts it, and
  flags any entry whose basis is unresolved

# mcp-coach-surface (delta, add-diary-entry-editing)

## ADDED Requirements

### Requirement: The diary is readable over MCP

The surface SHALL expose `get_diary_day` (a date's entries, per-meal and day totals, and the known
counts the honesty panel uses) and `get_diary_entry` (one entry's saved snapshot, provenance,
carbohydrate basis and scaled micros). Both SHALL read the same service functions as
`diary.getDay` / `diary.getEntry`.

#### Scenario: reading back what was logged

- **WHEN** `get_diary_day` is called for a date with three entries
- **THEN** every entry carries its id, meal, quantity kind, food id, snapshot provenance and reported
  totals, and the day totals match `diary.getDay` for the same date

### Requirement: The diary is editable over MCP under confirmation

`update_diary_entry`, `relink_entry` and `delete_diary_entry` SHALL require `confirm: true` and SHALL
fail with `isError` naming the effect when it is omitted. `copy_meal` and `copy_day` SHALL be
available without `confirm` and SHALL report how many entries they created.

#### Scenario: an unconfirmed correction writes nothing

- **WHEN** `update_diary_entry` is called without `confirm: true`
- **THEN** the call fails with `isError` explaining that a logged entry would be rewritten, and the
  entry is byte-identical

#### Scenario: a correction avoids the double-log window

- **WHEN** a quick entry's kcal is corrected with `confirm: true`
- **THEN** the day has the same number of entries as before and the corrected entry keeps its id

### Requirement: log_food carries the honest quick fields

`log_food`'s quick path SHALL accept `sugarAlcoholG`, `includesFiber`, `includesSugarAlcohols` and an
optional micro vector, and SHALL NOT substitute a zero for a field the caller omitted.

#### Scenario: a xylitol-sweetened dessert is logged honestly

- **WHEN** a quick entry is logged with `sugarAlcoholG: 12` and no `sodiumMg`
- **THEN** the entry reports 12 g of sugar alcohol, its sodium reads unknown rather than 0, and the
  name string carries no nutrient arithmetic

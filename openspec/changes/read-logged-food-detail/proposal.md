# Read logged food detail

## Why

The diary can trace a day's meals, but selecting a food opens an editor instead of telling you what that saved portion contributed.

## What Changes

- Open a read-only label in one activation of a logged-food row. Show the saved portion, nutrients, carbohydrate basis and provenance; editing is a separate action.
- Keep the diary date, meal, scroll and keyboard focus on return. Cover desktop and narrow web without changing native Light Phone UI.
- Keep day/meal aggregate and target redesign separate. Search, recents, staging and repeat changes have separate acceptance gates in the design.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `food-diary`: read a saved entry as a nutrition label.

## Impact

Additive diary query and snapshot metadata; no database migration, source lookup, MCP change or aggregate response change. Integrate alongside Target Line aggregation card `c_c43faff9fe`; it is not included or required to inspect an entry.

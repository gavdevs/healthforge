# add-diary-entry-editing

Status: draft — owner directive 2026-12-11. Verified on main (`a9acc94`): `updateEntry` refuses a
quick entry outright — *"quick entries carry totals directly — delete and re-add instead of editing a
quantity"* — and `UpdateEntrySchema` offers only `mealType` and `quantity`. Correcting a half cup of
spicy mayo to a quarter cup therefore costs a delete plus a log, with a double-log window in between.

## Why

A diary is a record of what was eaten, and the owner gets it slightly wrong before he gets it right.
Today the only correction path for a quick entry destroys and recreates it, and no MCP tool touches
the diary at all: the 21 live tools can *write* an entry (`log_food`) and cannot read, correct or
delete one. Coach is left judging its own work from the write response, which is not evidence of what
the day now contains.

The fix has two halves. In the app: an entry is patchable in place, whatever kind it is, and a quick
entry can be promoted to a food-backed entry without losing its place in the day. Over MCP: the diary
becomes readable and editable — the same service functions the web already uses.

## What Changes

- **`diary.updateEntry` edits any entry.** For a quick entry it accepts `name`, kcal, macros, fiber,
  sugar, sodium, sugar alcohol, the `includesFiber` / `includesSugarAlcohols` presence flags and a
  micro vector — not a quantity, because there is no food to scale against. For a food entry the
  existing quantity rules stand. `mealType` and `date` stay editable for both.
- **Promotion, not duplication.** `diary.relinkEntry` re-points a quick entry at a food id with an
  explicit quantity (`grams` or `portionName`), replacing its snapshot with the food's and recording
  the previous quick totals in `snapshot.promotedFrom`. The entry keeps its id, date and meal.
- **Edits are attributable and retry-safe.** A patch writes `snapshot.editedAt` and a monotonically
  increasing `snapshot.revision`; the same patch replayed against the same revision is a no-op that
  returns the current entry, so a lost response cannot double-apply.
- **MCP diary surface**: `get_diary_day`, `get_diary_entry`, `update_diary_entry`,
  `delete_diary_entry`, `copy_meal`, `copy_day`. `update_diary_entry` and `delete_diary_entry` demand
  `confirm: true` (P15's rule for history edits and deletions); the reads and copies do not.
- **`log_food` gains the fields the schema already has**: `sugarAlcoholG`, `includesFiber`,
  `includesSugarAlcohols`, and an optional micro vector on the quick path, so an honest Carbolite row
  can be written without inventing a name string.

## Out of scope

- Polyol columns on foods and unknown-vs-zero totals at day level (`add-nutrient-presence`).
- Undo/undo-stack, entry version history in the UI, or bulk day editing.
- Editing a copied entry's provenance retroactively; a copy keeps its snapshot verbatim.
- Progress photos and workout logs.

## Impact

- `packages/shared/src/schemas/diary.ts`: `UpdateEntrySchema` widened; new `RelinkEntrySchema`; quick
  micro vector.
- `apps/api/src/features/diary/service.ts`: `updateEntry` quick path, `relinkEntry`, revision guard;
  `router.ts` adds `relinkEntry`.
- `apps/api/src/mcp/server.ts`: six tools plus the `log_food` input additions;
  `docs/mcp-write-contract.md` rows.
- `apps/web`: the entry editor offers the same patch for a quick row and a "link to a food" action.
- No migration: everything lands in the existing `snapshot` JSON.

## Acceptance worked example

Coach logs dinner as quick entries. The owner says the spicy mayo was a quarter cup, not a half.
Coach calls `update_diary_entry` with `{id, kcal: 90, fatG: 10, confirm: true}` — one call, same entry
id, `revision` 2, no delete, nothing double-logged. The owner then says the mayo was actually the
brand in the fridge: Coach calls `relink_entry` with the cached `foodId` and `portionName: "1 tbsp"`;
the row keeps its place at dinner, becomes `quantityKind: "portion"`, and `snapshot.promotedFrom`
still holds the old numbers.

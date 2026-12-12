# food-diary specification (delta, add-diary-entry-editing)

## ADDED Requirements

### Requirement: Any diary entry is correctable in place

`diary.updateEntry` SHALL accept, for a quick entry, `name`, `date`, `mealType`, `kcal`, `proteinG`,
`carbsG`, `fatG`, `fiberG`, `sugarG`, `sodiumMg`, `sugarAlcoholG`, `includesFiber`,
`includesSugarAlcohols` and an optional micro vector. It SHALL NOT require a delete and re-add, and
SHALL NOT accept a `quantity` for a quick entry.

#### Scenario: a quick entry's totals are corrected

- **WHEN** a quick dinner entry is patched to `kcal: 90, fatG: 10`
- **THEN** the same entry id holds the new totals, its date and meal are unchanged, and no second
  entry exists

#### Scenario: a quick entry still refuses a quantity

- **WHEN** a quick entry is patched with `quantity`
- **THEN** the call fails with a message pointing at `diary.relinkEntry` and writes nothing

#### Scenario: a food entry keeps its existing rules

- **WHEN** a food-backed entry's quantity changes from `portion "1/2 cup"` to `grams: 60`
- **THEN** the entry recomputes from its log-time snapshot, exactly as before this change

### Requirement: A quick entry can be promoted to a food

`diary.relinkEntry` SHALL accept an entry id, a `foodId` and a quantity (`grams` or `portionName`),
re-point the entry at that food with a snapshot built from it, and record the replaced quick values
in `snapshot.promotedFrom`. The entry's id, date and meal SHALL be preserved.

#### Scenario: a quick row becomes a linked row

- **WHEN** a quick entry is relinked to a cached food with `portionName: "1 tbsp"`
- **THEN** the entry reports `quantityKind: "portion"`, carries the new `foodId`, keeps its date and
  meal, and `snapshot.promotedFrom` holds the previous quick totals

#### Scenario: relinking a food-backed entry is refused

- **WHEN** `relinkEntry` targets an entry that already has a food
- **THEN** the call fails and writes nothing

### Requirement: An entry edit is attributable and replay-safe

An edit SHALL write `snapshot.editedAt` (ISO timestamp) and increment `snapshot.revision` by one.
Replaying an identical patch against the revision it was built from SHALL return the current entry
without writing.

#### Scenario: a lost response does not double-apply

- **WHEN** the same patch is applied twice with the same expected revision
- **THEN** the second call returns the entry unchanged and `revision` is one higher than before the
  first call, not two

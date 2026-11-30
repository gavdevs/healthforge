# data-ownership — P6 delta

## ADDED Requirements

### Requirement: Full JSON export, metadata-only photos

The export SHALL serialize every table as raw rows in FK-safe order — column names and stored
values exactly as SQLite keeps them — with `format`, `version`, and an export timestamp.
Progress photos ship bare filenames only, re-validated against the stored-filename allowlist at
export time — never bytes — and the envelope carries the honesty note that photo files live in
the data dir.

#### Scenario: no bytes anywhere, verified by inspection

- **WHEN** the serialized export of a database holding a real ingested photo is inspected
- **THEN** the photo row carries filename-shaped strings only, and the envelope contains no data
  URLs, no base64 blobs, and no bytes-shaped keys

### Requirement: Import restores into a fresh database

The import SHALL validate the envelope (the literal format, the pinned version, and every known
table present — a partial export is refused), then replace-all inside one transaction: deletes in
reverse FK order, inserts in FK order preserving ids (so every cross-reference survives), a
foreign-key integrity check before commit, and rollback on any failure so the database keeps its
pre-import rows. It is the "new phone, old data" restore — the UI confirms before running.

#### Scenario: the round-trip is table-for-table

- **WHEN** an export from a seeded scratch database is imported into a fresh one
- **THEN** re-exporting the restored database matches the original table-for-table, and the day
  totals, weight trend, plan history, workout stats, recipe mappings, fasting, and water read
  identically through the same services the UI calls

#### Scenario: a failed import leaves nothing behind

- **WHEN** a hand-mangled envelope trips a foreign key mid-import
- **THEN** the transaction rolls back and the database keeps exactly its pre-import rows

#### Scenario: honest refusals

- **WHEN** a non-envelope or a missing-table file is imported
- **THEN** the call refuses with a clear message instead of dropping data silently

### Requirement: The owner's surface, not the coach's

Export/import SHALL be exposed over tRPC and the web's Data page only — deliberately no MCP
tools (the export is the owner's file, not a chat payload), keeping the coach surface
review-shaped.

#### Scenario: the coach never sees the lever

- **WHEN** the MCP tool list is read on either configuration
- **THEN** no export or import tool exists

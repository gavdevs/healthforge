# device-sync specification (delta, backfill-device-refs)

## ADDED Requirements

### Requirement: Every existing diary row is addressable by a reference

The backfill SHALL give every `diary_entries` row that has no `client_ref` a deterministic reference
of the form `hf:<id>:<created_at>`, computed from the row's own immutable identity, so repeated runs,
restarts and database copies all produce the same string.

#### Scenario: a row logged on the web before device sync existed

- **WHEN** the migration runs on a database holding web-logged entries
- **THEN** each such row carries a unique `client_ref` beginning `hf:`
- **AND** `device.days` covering that date returns the row with its meal, grams and totals

#### Scenario: running twice

- **WHEN** the migration is applied to a database that already holds a backfilled row
- **THEN** the row keeps the same reference
- **AND** no duplicate reference exists for the profile

### Requirement: A row written on the server is addressable as it is written

Every server-side diary write — `logFood`, `logQuickAdd`, the copy-meal and copy-day paths, and every
MCP tool that reaches them — SHALL assign the row its `hf:<id>:<created_at>` reference in the same
transaction as the insert, so a row logged on the web or by Coach is pullable on the phone's next sync
without waiting for a migration.

#### Scenario: logging on the web today

- **WHEN** a food is logged in the web UI and `device.days` is read for that date
- **THEN** the row is returned with an `hf:` reference
- **AND** the phone's ordinary seven-day pull reconciles it with no extra step

#### Scenario: Coach logs over MCP

- **WHEN** an MCP tool logs a food
- **THEN** the stored row carries a reference
- **AND** it is indistinguishable to `device.days` from a web-logged row

### Requirement: A backfilled row can be updated by the phone

A push whose `clientRef` matches a backfilled row SHALL update that row under the same ordering rule
as any other upsert, and SHALL NOT create a second row.

#### Scenario: editing an adopted row

- **WHEN** the phone pushes a backfilled ref with new grams and a newer `clientUpdatedAt`
- **THEN** the stored row carries the new grams
- **AND** the day still holds one row for that entry

### Requirement: The server advertises that its history is addressable

`device.handshake` SHALL list `"history"` in `capabilities` once the backfill migration has run, so a
client can distinguish a server whose past days are pullable from an older one.

#### Scenario: an older phone

- **WHEN** a client that ignores unknown capabilities calls `handshake`
- **THEN** the response is unchanged in shape
- **AND** nothing is refused

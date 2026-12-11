# device-sync specification (delta, add-device-sync)

## ADDED Requirements

### Requirement: A push is idempotent per client reference

The server SHALL accept, for each entry op in a push batch, a client-supplied `clientRef` and SHALL
store it on the diary row. A ref already stored for the profile SHALL be answered in `duplicates`
without writing a second row, and uniqueness SHALL be enforced by a database index rather than by a
read-then-write check.

#### Scenario: the same batch twice

- **WHEN** an identical batch is pushed a second time
- **THEN** every ref comes back in `duplicates`
- **AND** the diary row count is unchanged

#### Scenario: a concurrent retry

- **WHEN** two pushes carrying the same ref arrive at once
- **THEN** exactly one row exists
- **AND** the other request reports the ref under `duplicates` or is refused as a conflict

### Requirement: A push batch is atomic

The server SHALL apply a push batch in one transaction: entry logs, entry deletes, water totals and
weigh-ins commit together or not at all. A single invalid item SHALL be reported per ref in
`rejected` and SHALL NOT prevent the valid items in the same batch from committing.

#### Scenario: one bad entry among good ones

- **WHEN** a batch carries three valid entries and one with `grams: 0`
- **THEN** the three are written and reported in `accepted`
- **AND** the fourth is reported in `rejected` with a reason naming grams

#### Scenario: a transaction that cannot commit

- **WHEN** the batch fails to commit as a whole
- **THEN** no entry, water row or weigh-in from that batch is stored
- **AND** the response is an error, not a partial `accepted` list

### Requirement: Entries are stored as the snapshot the phone showed

The server SHALL store each pushed entry as a snapshot — name, grams, quantity kind and nutrient
values as sent — and SHALL NOT resolve it against its own `foods` catalogue. A later food-database
edit SHALL NOT change a pushed entry's values.

#### Scenario: a food the server also knows

- **WHEN** an entry arrives with a `sourceRef` the server's catalogue also holds
- **THEN** the row keeps the pushed name and values
- **AND** the diary reads identically before and after the catalogue is rebuilt

### Requirement: Day totals, not deltas

A pushed water value SHALL replace that day's water total, and a pushed weigh-in SHALL upsert the
day's single weight row, so replaying a push can never stack a second glass or a second weigh-in.

#### Scenario: water pushed twice with the same value

- **WHEN** the same water total for a date is pushed twice
- **THEN** the day reads that total once
- **AND** no additional `water_entries` row is created by the replay

### Requirement: The device surface advertises what it implements

`device.handshake` SHALL report `protocol: 1`, the server's kind and version, its capabilities, its
local `today` and timezone, with no input required and no database write.

#### Scenario: a phone from an older build

- **WHEN** a client that does not know a capability calls `handshake`
- **THEN** the response still carries `protocol` and `capabilities`
- **AND** no unknown procedure is called by the server in response

### Requirement: Auth is opt-in and confined to the device surface

When `LIGHTFARE_SYNC_TOKEN` is set, every `device.*` procedure SHALL require a matching bearer token
and answer `401` otherwise. When it is unset, the device surface SHALL accept unauthenticated calls
exactly as the rest of the server does. The token SHALL NOT change the behaviour of any other
procedure.

#### Scenario: token set, no header

- **WHEN** `push` is called without an `Authorization` header while a token is configured
- **THEN** the response is `401`
- **AND** nothing is written

#### Scenario: token unset

- **WHEN** `push` is called with no token configured on the server
- **THEN** the batch is applied as usual
- **AND** the web app's own procedures are unchanged

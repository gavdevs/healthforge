# light-phone-client — P10 delta

## ADDED Requirements

### Requirement: The phone is a client of the same server, never a second backend

The Light Phone app SHALL read and write HealthForge exclusively through the server's tRPC
procedures. It SHALL NOT hold its own diary, plan or food state, and it SHALL NOT require a
server change to log food, water, weight or a mapped recipe portion.

#### Scenario: logging from the phone is visible in the web UI

- **WHEN** a weighed food is logged from the phone
- **THEN** the server's diary day carries the entry with the nutrition snapshotted at log time, and
  the web UI renders the same totals with no further synchronisation step

#### Scenario: a mapped recipe logs as a weighed portion

- **WHEN** the owner logs `412 g` of a mapped chef recipe from the phone
- **THEN** an ordinary diary entry is written with `recipe` provenance and the per-100 g values the
  server computed from the mapping and the pot's cooked weight

### Requirement: Cache-first rendering with an honest offline line

The app SHALL render the last known payload from a bounded, server-scoped local cache before
consulting the network, and a failed fetch with a payload on screen SHALL be reported as a single
secondary line rather than an error surface. Nothing SHALL poll while the screen is not shown.

#### Scenario: the server is unreachable

- **WHEN** the phone cannot reach the configured server and a cached day exists
- **THEN** the day, plan, water, weight and workout block still render from cache and the only
  added line says the view is offline and when it was saved

#### Scenario: a configured server changes

- **WHEN** the owner points the app at a different server origin
- **THEN** no cached entry from the previous origin is ever rendered

### Requirement: The Light design language is enforced, not remembered

The app SHALL keep the LightOS design language: white and secondary grey on black, the 15 dp grid,
no fills or boxes around content, square corners, one top bar, no spinner, no scrollbar chrome and
no tab strip. A guard script SHALL fail the build inputs that would break it.

#### Scenario: a rounded corner or spinner is introduced

- **WHEN** the app's sources gain a rounded shape, a progress indicator, a scrollbar or a second top
  bar
- **THEN** `scripts/design-guard.sh` fails and names the offending construct

### Requirement: The wheel is the input model and is claimed

The app SHALL claim the LightOS wheel notch key codes in both the key-down and key-up paths while a
scrolled pane is live, so an unclaimed notch never becomes a brightness step and an unclaimed press
never becomes the torch. Where the running image does not deliver those codes, the claim SHALL be
covered by a unit test and reported as pending device verification instead of being claimed as
verified.

#### Scenario: a notch scrolls the list

- **WHEN** a wheel notch key event reaches a screen with a live scroll pane
- **THEN** the pane scrolls by one notch and the event is consumed

#### Scenario: a stock emulator cannot produce notches

- **WHEN** the verification image reports the wheel codes as `KEYCODE_UNKNOWN`
- **THEN** the evidence records that limitation, the mapping is unit-tested, and hardware
  verification remains an owner step

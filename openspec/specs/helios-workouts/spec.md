# helios-workouts Specification

## Purpose

The workouts surface on the Light Phone: four screens — Today, Session, Set, History — drawn on the
device's measured row grid rather than a web page squeezed into a phone. Rows sit on whole grid units
in three colours, one fact per row, and a row is tappable only when it carries a mark; the wheel is the
only input the SDK implements, so every action also has a touch path. The set screen carries the same
fields as the web one in phone order, and the phone never claims a save the server has not confirmed —
the word is `kept here` / `unsent` until it is. Exercise and Equipment are deliberately absent: those
are two-handed jobs that live on the web.

## Requirements

### Requirement: Rows sit on the device grid

Every workout screen on the phone SHALL use the measured frame — 1080 × 1240 px (411.4 × 472.4 dp at
420 dpi), one grid unit of 40 px (15.24 dp), 27 columns — with a three-unit top bar, a four-unit bottom
bar, a two-unit status line outside the scroll pane and a one-unit pane inset. Every vertical step
inside the pane SHALL be a whole unit, and each screen SHALL hold exactly one scrollable element.

#### Scenario: no clipped row

- **WHEN** any phone workout screen is rendered at 411.4 × 472.4 dp
- **THEN** the frame contains all drawing, no row is cut by the frame, the status line sits outside the
  scroll pane, and exactly one element scrolls

#### Scenario: heights are whole units

- **WHEN** the row heights on a screen are measured
- **THEN** each is a whole multiple of 40 px and the content height is a multiple of 40 px

### Requirement: Monochrome, rule and mark

A phone workout screen SHALL use exactly three colours (`#000` background, `#FFF` content, `#BBB`
secondary), one-device-pixel rules as the only separator, and selection expressed as a filled mark or a
white underline. It SHALL NOT use cards, boxes, shadows, gradients, radii, toasts, spinners or dialogs.
Numerals SHALL be tabular.

#### Scenario: selection without colour

- **WHEN** a band or an option is selected
- **THEN** the selection is readable as a mark or underline with no reliance on hue

#### Scenario: no toast on failure

- **WHEN** a write fails on the phone
- **THEN** the failure appears on the row or the single status line, not as a transient message

### Requirement: Every action has a touch path

Each action on a phone workout screen SHALL be reachable by touch on the row or bar button that
presents it. No action SHALL depend on a wheel press or a press-and-hold, because the SDK in use claims
only the two wheel notch codes and the camera key.

#### Scenario: wheel adds nothing exclusive

- **WHEN** the wheel's press code is withheld
- **THEN** every action — start a door, open the next set, save a set, go back — remains reachable by
  touching the same row or bar button

#### Scenario: the notch scrolls and nothing else

- **WHEN** the wheel turns one notch
- **THEN** the single pane scrolls by approximately one and a quarter rows and no state changes

### Requirement: The phone never claims a save it does not have

A set or session SHALL be marked saved only after the server confirms it. Before confirmation, and when
offline, the row SHALL read as kept on the device or unsent, the draft SHALL be persisted locally on
every set so it survives a restart, and the queue SHALL drain in order without duplicating a replayed
write.

#### Scenario: offline keeps the set

- **WHEN** a set is saved while the server is unreachable
- **THEN** the row reads as kept on the device, the status line says the set is unsent, and the set is
  still present after the app restarts

#### Scenario: a replayed write is not a second set

- **WHEN** a queued set write is retried after the server already stored it
- **THEN** the session still holds one set at that position

### Requirement: The set screen carries the same fields as the web, in phone order

The phone set screen SHALL record the same fields as the web set screen — load kind, the stack setup,
the stack's bands, attachments, range of motion in inches with the stored millimetres shown second,
repetitions, reserve in repetitions, and an optional tempo — ordered for one-handed use. It SHALL show
the modelled estimate with its basis, or state that no estimate exists, and SHALL NOT invent a force
figure when the basis is incomplete.

#### Scenario: field parity

- **WHEN** a set is recorded on the phone and read on the web
- **THEN** every field the phone captured is present with the same value, and units display imperial
  with canonical storage

#### Scenario: no estimate stated plainly

- **WHEN** the band spec is missing for a selected band
- **THEN** the estimate line says no estimate is available for that reason and the set still saves

### Requirement: The stack setup is entered once, so a second band adds no controls

The set screen SHALL record single/doubled, routing, spacers, platform and rope loops once for the whole
set, and SHALL show each band as identity and order only. Attachments SHALL be an ordered list, with one
attachment as the common case.

#### Scenario: stacking a second band

- **WHEN** a second band is added to a set's stack
- **THEN** the number of setup controls on the screen does not change, and each attachment is a row in
  the same list

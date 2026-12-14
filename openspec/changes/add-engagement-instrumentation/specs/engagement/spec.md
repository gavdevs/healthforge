# engagement — local instrumentation delta

## ADDED Requirements

### Requirement: A session event is recorded locally and once

The server SHALL accept a session event on `engagement.record` carrying `device`, `at` (epoch ms),
`kind`, and optional `door`, `secondsToFirstSet`, `setsPlanned`, `setsCompleted` and
`variantSuggested`, and SHALL store it in the local `engagement_events` table. The write SHALL be
idempotent on (`device`, `at`, `kind`): replaying an event SHALL NOT create a second row and SHALL
report it as a duplicate. No event SHALL be posted to any other endpoint.

#### Scenario: a replayed event is stored once

- **WHEN** the same `device`, `at` and `kind` are posted twice
- **THEN** `engagement_events` holds one row and the second call answers as a duplicate

#### Scenario: nothing leaves the machine

- **WHEN** an event is recorded
- **THEN** the only write is to the local SQLite file — no outbound HTTP request is made

### Requirement: An event records only what its surface observed

`secondsToFirstSet` SHALL be null when the surface cannot measure it and SHALL NOT be 0 as a
stand-in for unknown. `door` SHALL appear only on `door_chosen`. An omitted `setsPlanned` or
`setsCompleted` SHALL stay absent rather than be inferred from another day, device or plan.

#### Scenario: a surface without a clock reading posts null

- **WHEN** a client cannot read a monotonic clock it still posts the event, with
  `secondsToFirstSet` null
- **THEN** the stored row carries NULL and the rollup's median ignores that event

#### Scenario: an app open names no door

- **WHEN** an `app_open` event carries a `door`
- **THEN** validation refuses the payload instead of dropping the field

### Requirement: Events carry no personal data

The instrumentation SHALL NOT store a name, an IP address, free text, a location or a device
fingerprint. `device` SHALL be a client label of at most 16 characters (`web`, `lp3`), and the
schema SHALL refuse anything longer.

#### Scenario: a long device identifier is refused

- **WHEN** a client posts a `device` longer than 16 characters
- **THEN** validation refuses the payload

### Requirement: The rollup derives one row per local week

`engagement.rollup` SHALL return one row per local Monday-anchored week covering the requested
`weeks` (1–26, default 8): `appOpens`, `restartScreens`, `doorCounts` for the three doors,
`sessionStarts` (days with a logged set), the median `secondsToFirstSet` of numbered `set_logged`
events, `completionRatio` (completed over planned, per day's maximum), and
`abandonedAfterSetOne`. A derived number with no basis SHALL be null, never 0.

#### Scenario: the three-door week

- **WHEN** one week holds a one-set day (1/1 sets, first set at 41 s), an abandoned planned day
  (1/5 sets, first set at 95 s) and a full finisher day (6/6 sets, first set at 30 s)
- **THEN** the row reads 1 door each, 3 session starts, median 41 s, ratio 0.6667 and 1 abandonment

#### Scenario: a week with no numbered events

- **WHEN** every `set_logged` event in a week carries a null `secondsToFirstSet`
- **THEN** that week's median is null and its other counts are unaffected

### Requirement: Abandonment is counted from the day's sets, not a guess

A local day SHALL count as abandoned after set one when its highest `setsCompleted` is 1 and no
`session_finished` event was recorded that day. The server SHALL NOT infer abandonment from a
closed connection, a missing heartbeat or an absent client.

#### Scenario: one set, no finish

- **WHEN** a day's events stop after a single logged set with no `session_finished`
- **THEN** that day adds one to `abandonedAfterSetOne`

#### Scenario: one set, then finished

- **WHEN** a day logs one set and then a `session_finished` (a one-set door day)
- **THEN** the day counts as a one-set session and not as an abandonment

### Requirement: The rollup is readable without the browser

`GET /trpc/engagement.rollup` SHALL answer a bare `?weeks=` parameter as well as tRPC's encoded
`input`, returning the envelope the web client receives; a request with neither SHALL default to 8
weeks. The export SHALL read the same service the dashboard uses.

#### Scenario: a chat agent reads eight weeks

- **WHEN** `GET /trpc/engagement.rollup?weeks=8` is fetched with curl
- **THEN** the JSON body carries eight week rows under `result.data.weeks`

#### Scenario: the default applies

- **WHEN** the path is fetched with no parameters
- **THEN** the answer covers eight weeks

### Requirement: The web logger emits the events it can observe

The web `/workouts` logger SHALL emit `app_open` once per mount, `set_logged` for every saved set
(with `secondsToFirstSet` on the first set only and the day's planned/completed counts) and
`session_finished` once the day's planned sets are all logged. It SHALL NOT emit
`session_abandoned`. `/workouts` SHALL show a local debug panel with the current rollup and the
newest events; the doors are the only surface that records `door_chosen`.

#### Scenario: the last planned set finishes the session

- **WHEN** the final planned set of the day is saved
- **THEN** one `session_finished` event is recorded for that day, not one per set

#### Scenario: a door names itself

- **WHEN** the One set door is pressed
- **THEN** a `door_chosen` event with `door: one_set` is recorded and the rollup refetches

### Requirement: A door press records the door it offered

Pressing a door on `/workouts` SHALL emit exactly one `engagement.record` event with
`{ device: 'web', at: <epoch ms>, kind: 'door_chosen', door }`, where `door` is the option the
press offered: `one_set` for door 01, `planned` for door 02, `plan_plus_finisher` for door 03. The
press SHALL emit no other kind, and on success the rollup and recent reads SHALL be invalidated.

A door choice SHALL be recorded at most once per session, door and local day.

#### Scenario: one press, one event

- **WHEN** the Planned session door is pressed
- **THEN** exactly one `door_chosen` event with `door: planned` is recorded

#### Scenario: the readout refetches

- **WHEN** the door event is recorded successfully
- **THEN** `engagement.rollup` and `engagement.recent` are invalidated

### Requirement: A door choice is recorded once per session and day

A second press of the same door SHALL NOT emit a second `door_chosen` for that session on that local
day, and SHALL still open and prefill the guided log. A different door on the same session and day
SHALL record its own `door_chosen`: a change of scope is not a repeat.

#### Scenario: a second press records nothing

- **WHEN** the same door is pressed twice for the same session on the same local day — a double
  click, a re-press, or a press after reloading the page
- **THEN** one `door_chosen` is recorded, and the log still opens with the door's prefill

#### Scenario: a different door is its own choice

- **WHEN** door 01 is pressed and then door 02 for the same session that day
- **THEN** each door records one `door_chosen` of its own, because the scopes differ

### Requirement: Door 03 exists only when the plan carries a finisher

A planned exercise SHALL carry an optional `role` of `main` or `finisher`; absent means main.
`/workouts` SHALL offer door 03 (plan + finisher) only when the session has an exercise marked
`role: finisher`, or with no `role` and a name matching `/finisher/i`; an explicit `role: main` is
main work either way. Door 03's estimate SHALL include the finisher's own sets, and a session with
no finisher SHALL show only doors 01 and 02.

#### Scenario: a role ends the guesswork

- **WHEN** the plan marks one exercise `role: finisher`
- **THEN** door 03 is offered after doors 01 and 02, with door 01 the only primary

#### Scenario: no finisher, no door

- **WHEN** no planned exercise carries `role: finisher` or a matching name
- **THEN** only doors 01 and 02 are offered, and door 02's estimate covers every exercise

#### Scenario: a stated main outvotes a finisher name

- **WHEN** an exercise carries `role: main` and its name contains "finisher"
- **THEN** it counts as main work and is not offered as door 03's finisher

#### Scenario: the derivation is read-side only

- **WHEN** a plan is pushed without any `role` and read back through `workouts.active`
- **THEN** its exercises still carry no `role`, and the MCP `push_workout_plan` description names
  `role: finisher` so a plan can state one

### Requirement: Each door prefills the guided log for its own scope

Opening a session from door 01 SHALL prefill only the first planned exercise's first set row. Door
02 SHALL prefill every main exercise's rows and leave finisher rows blank; door 03 SHALL prefill
every row, the finisher's included. A saved row SHALL always show its stored actuals. Opening a
session card without a door SHALL prefill every row as before, and a blank row SHALL NOT be saved.

#### Scenario: one set, one prefill

- **WHEN** the One set door opens a session
- **THEN** only the first set row carries the target's reps and RPE

#### Scenario: a stored set is never rewritten

- **WHEN** a row already has stored actuals
- **THEN** the form shows those actuals instead of a target

### Requirement: The engagement debug panel is read-only

The `/workouts` debug panel SHALL show the weekly rollup and the newest events but SHALL NOT offer
a control that records `door_chosen`. It SHALL state that the doors above record the choice.

#### Scenario: no manual door control

- **WHEN** the debug panel is expanded
- **THEN** it lists the rollup and events and has no button that records a door

### Requirement: The phone posts the same events

The LP3 client SHALL post `app_open` and `set_logged` through the same `engagement.record` mutation,
measuring seconds-to-first-set from a monotonic clock. When no reading is available it SHALL send
null and never 0.

#### Scenario: the phone's first set carries the elapsed seconds

- **WHEN** the app opened 40 s before the first set was saved
- **THEN** that `set_logged` event carries `secondsToFirstSet` of about 40 and later sets carry none

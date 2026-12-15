# workout-surface Specification

## Purpose

The web information architecture for training, in the diary's own language rather than a second one.
Six addresses that each ask a single question — what am I starting, what is next, what load and how
many reps, what did I do, how do I do this, what do I own — inside the diary's full-width shell and a
closed token set, so width, type, spacing and row height are fixed values instead of per-page choices.
A row states a fact (icon, label, value) and not a sentence; a duration is measured or labelled
`est.`; felt effort and measured load stay separate columns with a calibration delta; and every screen
ships its empty, partial, offline and error state. Nothing here counts a streak, scores a session, or
shows a number without a basis.

## Requirements

### Requirement: The workout surfaces use the diary shell at full width

Every workout address (`/workouts`, `/workouts/session/$ref`, `/workouts/session/$ref/set/$position`,
`/workouts/history`, `/workouts/exercise/$exerciseId`, `/workouts/equipment`) SHALL render inside the
same shell as `/diary`: the same mast and navigation, `max-width: 1512px`, and a horizontal gutter of
`clamp(16px, 4vw, 64px)`. The workout surface SHALL NOT be constrained to the application's phone
column, and SHALL introduce no new top-level navigation entry.

#### Scenario: full width at a desktop viewport

- **WHEN** any workout address is opened at a 1440 px viewport
- **THEN** its content spans the diary's own content width (1 309.8 px between 57.6 px gutters) and the
  page has no horizontal overflow

#### Scenario: full width at a phone viewport

- **WHEN** the same address is opened at 390 px
- **THEN** the gutter is 16 px, the content is 358 px, and `scrollWidth === clientWidth`

### Requirement: One decision per screen, and at most three doors

Each workout screen SHALL present one decision. Today SHALL present at most three starting options,
always in the order one set, planned session, plan plus finisher, with the smallest action first. When a
session is active or paused, Today SHALL present the resume row as its only starting option and SHALL
NOT offer the doors until that session is completed or abandoned. No workout screen SHALL carry a
second decision's form inline.

#### Scenario: three doors, smallest first

- **WHEN** Today renders with an active plan and no open session
- **THEN** it shows exactly three starting rows in the fixed order, and only the first is a filled
  element

#### Scenario: an open session is the only decision

- **WHEN** a session is active or paused
- **THEN** Today shows one resume row carrying the elapsed minutes and set position, plus a discard
  action behind a confirmation, and no door rows

### Requirement: Rows carry an icon, a label and a value — not sentences

A row SHALL consist of an icon from the closed icon set, a label, an optional metadata line and a
right-aligned tabular value. Row copy SHALL be at most ten words; a page-level statement SHALL be at
most sixteen words and there SHALL be at most one per screen. A row SHALL navigate only when it carries
a chevron, and no control SHALL hide behind hover.

#### Scenario: the copy budget is enforced

- **WHEN** the workout copy module is tested
- **THEN** no row string exceeds ten words, no page statement exceeds sixteen, and the test fails on a
  new string that does

#### Scenario: no sentence rows

- **WHEN** any workout screen is rendered
- **THEN** every row contains an icon and a label, and no row renders prose as its content

### Requirement: Durations are honest and rest is visible

A printed duration SHALL be a median of at least three of the owner's own sessions of that kind, or a
value prefixed `est.` derived from the prescription, or an em dash where neither exists. A started
session SHALL show elapsed time and a rest block with the next set named and fifteen-second controls.
No surface SHALL print a count of missed days as a debt or a comparison against a plan schedule.

#### Scenario: an unmeasured duration is labelled

- **WHEN** a door's session type has fewer than three recorded sessions
- **THEN** its duration is prefixed `est.`, and with no prescription at all the row prints an em dash

#### Scenario: rest names the next set

- **WHEN** a set is saved and the rest period starts
- **THEN** a rest block shows the remaining time with the next set's number and target, offers ±15
  seconds, and disappears when the timer ends

### Requirement: Felt and measured are separate, and missing data is a dash

The effort surface SHALL present felt effort, modelled strength load, heart-rate load and any
device-reported strain as separate labelled columns with a signed calibration delta, and SHALL call the
block calibration rather than a score. Session felt effort SHALL be collected once at close and
skippable. Missing values SHALL render as an em dash, never zero, and no column SHALL be silently
rescaled onto another column's scale.

#### Scenario: three missing cases

- **WHEN** a session has no felt rating, no heart-rate data, or no device strain
- **THEN** the corresponding cell shows an em dash and the delta is null, and no zero is printed

#### Scenario: skipping the felt question

- **WHEN** the owner closes a session and skips the effort question
- **THEN** the session is complete and its felt effort is null rather than zero

### Requirement: Every workout screen states its empty, loading, offline and error condition

Every workout screen SHALL implement five states: loading as skeleton rows at the final row height (no
spinner), empty as one line plus the action that resolves it, partial as the saved rows with the
unfinished rows still visible, offline or stale as a single status line stating the state and the age of
the data with all rows still readable, and error as a row-level message naming a retry. A failed save
SHALL be shown on the row that failed, never as a transient notification that disappears.

#### Scenario: offline keeps the shape

- **WHEN** the server is unreachable
- **THEN** every row that was read stays on screen and the only change is one status line naming the
  state

#### Scenario: a failed save is on the row

- **WHEN** a set write fails
- **THEN** that set's row reads as not saved and offers a retry, and no other row is marked saved

### Requirement: Nothing on the workout surface counts a streak

No workout screen SHALL count consecutive days or sessions, award a badge, rank the owner against
anyone, or describe an unrecorded planned day as missed. An unrecorded day SHALL render as absent rather
than as a verdict.

#### Scenario: a gap is a gap

- **WHEN** a planned day has no recorded session
- **THEN** the week strip shows an absence mark and no text calls the day missed or the week behind

#### Scenario: no counters anywhere

- **WHEN** the workout surface is searched for streak, chain, badge or points semantics
- **THEN** no such element exists in any state, including the empty state

# workout-surface — the web workout surfaces, rebuilt

## ADDED Requirements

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

### Requirement: No starting door renders as a bare label

Today SHALL be progressively disclosed but never progressively withheld. No starting door SHALL render as
a bare label: each SHALL state the session's name, its exercise count and honest duration, and the
movement the session opens with — the setup that movement was last rigged in, and the last performance of
it (reps, the estimated mean force, and the stroke the estimate was taken at). A movement that was never
performed SHALL say so in words rather than showing a zero.

#### Scenario: a door states its movement and that movement's last set

- **WHEN** Today renders a planned door whose first movement has been logged before
- **THEN** the door shows that movement's name, its recorded setup (stack, orientation, attachments,
  spacers) and the last set's reps, estimated mean force and stroke, all without interaction

#### Scenario: a missing value is stated, never zeroed

- **WHEN** a movement has never been performed, or a band set has no stored interval
- **THEN** the line says so in words (`never logged — no last performance`, `no estimate — stroke not
  recorded`) and no zero stands in for the missing value

### Requirement: The week strip names the plan on each day it has one

The week strip SHALL name the plan's session on each day that has one, show a dash only where nothing is
planned, and mark today. It SHALL carry no verdict language: no text SHALL call a day missed or a week
behind.

#### Scenario: the strip is the plan, not a score

- **WHEN** a day of the strip has a planned session
- **THEN** the cell names that session, a day with nothing planned reads as a dash, and no text calls the
  day missed or the week behind

### Requirement: Band work and effort are visible rows, not hidden sections

The day's band work SHALL be a visible row stating the sets that used bands, the modelled work in
inch-pounds-force and the modelled mean force, with `est.` on every model output. Felt effort SHALL be a
visible row pairing the felt rating with the modelled load and the signed delta between them, labelled
calibration rather than a score.

#### Scenario: a total with no basis is stated

- **WHEN** no logged band set carries a stored interval
- **THEN** the band-work row and the force section say `no band sets` (or the reason the estimate is
  missing) and print no total

#### Scenario: felt and modelled stay separate columns

- **WHEN** a session has a felt rating and a band set with a stored interval
- **THEN** the row shows the felt number, the estimated mean force and their signed delta, and calls the
  delta calibration

### Requirement: Today's first paint shows at least eight values

With zero interaction, Today SHALL show at least eight numeric values, including at least one force or
load number and one last-performance number. The History and Equipment rows SHALL keep their counts and
add the most useful single fact each — the most recent session's day, and how many bands a logged set has
actually used.

#### Scenario: the first paint carries values

- **WHEN** Today renders with a plan and any recorded session at a 1440 px viewport, with no interaction
- **THEN** at least eight numeric values are visible, including a force or load number and a last
  performance, and both the band-work and effort rows are present without opening anything

### Requirement: Every collapsed section carries its own summary values

Anything deeper than the visible rows SHALL be an accordion, closed on first paint, and **every collapsed
section header SHALL carry a one-line summary containing real values** — a chevron beside a bare noun is a
defect. Expanding a section SHALL render that section's table or list only, never another section's
content and never the whole page's. A section with nothing to state SHALL say so in its summary line
(`no band sets`, `no note`) instead of opening onto emptiness.

#### Scenario: the summary lines hold values

- **WHEN** Today's collapsed sections are read without opening any of them
- **THEN** each summary line carries the section's own values, e.g. `8 sets · 3 with bands · 2 skipped`,
  `est. 36→46 lbf · 1,841 in·lbf`, `Z Press · 7 sessions · best 12 reps`, and the note's own words

#### Scenario: one section, one table

- **WHEN** a single section is expanded
- **THEN** its own rows are rendered, every other section stays collapsed, and no section contains
  another section's content

### Requirement: Today does not render the if–then plan or a "Start here" heading

Today SHALL NOT render the if–then row, a `Change` control pointing at the plan, or a "Start here"
heading. The plan and Coach's write path SHALL be unchanged; only their rendering on Today is removed,
because the week strip already states the planned session on each day.

#### Scenario: neither is present

- **WHEN** Today is searched for if–then markup, an arrow sentence, a link to `/plans`, or the text
  "Start here"
- **THEN** none of them exists in any state, including the empty and offline states

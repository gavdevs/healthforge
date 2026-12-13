# mcp-coach-surface — guide, if-then plan and append-only note

## MODIFIED Requirements

### Requirement: MCP tool surface v1

The MCP endpoint SHALL expose the v1 coach surface — nutrition plan lifecycle, workout plan
lifecycle, weekly review, nudges, weight and food logging, search, app info, the exercise library
with its guide, the if-then plan and coach notes (29 tools, pinned by test). Every tool SHALL wrap
the same service functions the tRPC routes call, and failures SHALL return `isError` text results.

#### Scenario: the Sunday loop over MCP

- **WHEN** a client pushes a plan twice, reads the summary, and completes
- **THEN** the second push archives the first (history preserved, exactly one active), the
  summary reflects the seeded data, and completing leaves no active plan

#### Scenario: the workout block rides the same rails

- **WHEN** a client pushes a two-week workout plan, reads the active plan, and completes it
- **THEN** the push archives any prior active workout plan in the same transaction, the active
  read returns every session's computed date and done state, and completing leaves no active
  workout plan

#### Scenario: refusing an invented quantity

- **WHEN** `log_food` is called without a quantity, or with more than one of its three modes
  (cached foodId / live source+ref / quick kcal entry)
- **THEN** the call fails with an explicit instruction instead of logging a guess

#### Scenario: live food resolves through the cache

- **WHEN** `log_food` receives a live search result's source + sourceRef
- **THEN** the food is fetched and cached (cache-on-selection) and the entry logs against the
  cached row

## ADDED Requirements

### Requirement: get_exercise answers with the guide and the last performance

`get_exercise` SHALL be read-only and take exactly one of `exerciseId` or `name`. It SHALL return the
library row with its setup authority, the authored how-to, the demo link with its provenance, and the
movement's last logged performance with its stored sets verbatim.

#### Scenario: how do I do a Z Press

- **WHEN** `get_exercise` is called with the name "Z Press"
- **THEN** it returns the row's setup authority and fine tags, a numbered list of instructions, the
  cues, the catalogue's demo clip, and the most recent session that logged the movement with that
  session's sets

### Requirement: A guide field the row does not carry is named, never invented

`get_exercise` SHALL report a missing instructions, cues or demo value as `null` and name it in
`guide.gaps`. A movement never logged SHALL report `lastPerformance: null`. Both are answers, not
errors.

#### Scenario: the starter rows carry no how-to

- **WHEN** `get_exercise` reads a library row with no authored guide
- **THEN** the guide fields are null, `gaps` lists instructions, cues and demo, and no sentence is
  fabricated in their place

### Requirement: set_if_then_plan keeps one row per training day

`set_if_then_plan` SHALL upsert days keyed by (profile, day of week) and remove the days named in
`clear`, in one transaction. It SHALL refuse an unconfirmed call and any day that is both written and
cleared.

#### Scenario: a re-set replaces the day

- **WHEN** a Tuesday row exists and `set_if_then_plan` writes a different Tuesday cue
- **THEN** one row remains for Tuesday, the response carries the row it replaced, and the rest of the
  week is untouched

### Requirement: The if-then write is reversible

`set_if_then_plan` SHALL return the rows it replaced and the rows it cleared in the same call, so
writing the reported prior rows back restores the previous plan exactly.

#### Scenario: undo a cleared day

- **WHEN** the owner clears Saturday and then writes back the row the response reported as cleared
- **THEN** Saturday is present with its original cue and action, and nothing else changed

### Requirement: coach_note is append-only

`coach_note` SHALL append a row and SHALL NOT update or delete any stored set. A note naming a logged
session SHALL borrow that log's date and title and SHALL leave the log row byte-identical.

#### Scenario: a note beside a session

- **WHEN** `coach_note` is called with a `workoutLogId` and `confirm: true`
- **THEN** a new note row carries the log's date and title, the logged sets are unchanged, and a
  repeat call appends a second note rather than editing the first

### Requirement: Both coach writes require explicit confirmation

`set_if_then_plan` and `coach_note` SHALL declare `confirm` in their input schema and SHALL refuse
when it is omitted or false, returning `isError` text that names the effect and writing nothing.

#### Scenario: an unconfirmed note

- **WHEN** `coach_note` is called without `confirm`
- **THEN** the call fails with an effect-specific error and no note row is written

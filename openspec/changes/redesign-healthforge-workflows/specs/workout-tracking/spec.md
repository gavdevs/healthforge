# Workout tracking delta

## MODIFIED Requirements

### Requirement: One active workout plan

Only owner approval of an exact reviewed revision SHALL activate a structured block containing its name, rationale, start date, dated sessions and ordered prescriptions. At most one workout plan SHALL be active; activation archives the prior one atomically. A session's day offset 0–6 anchors it to a calendar date within its week.

#### Scenario: the second push archives the first

- **WHEN** an owner approves a valid replacement while a workout plan is active
- **THEN** the prior plan and its actuals remain retrievable in history, only the new plan is active, and both survive a restart

#### Scenario: completing leaves no active plan

- **WHEN** the owner confirms completion of a named active block
- **THEN** there is no active plan, the block is archived with its evidence, and a repeat completion of that same block reports that it is already closed without affecting another block

### Requirement: Guided session logging

Web and LP3 SHALL show the dated, approved prescription separately from actual set inputs. A save SHALL use the original planned-session identity and actual date. Empty actual-reps slots SHALL NOT be filled from prescribed targets. Re-saving an existing planned session SHALL update that log only after verifying the version being edited.

#### Scenario: a full session logs from the web

- **WHEN** the owner records all prescribed slots with actual repetitions and any known load or effort on web and finishes the session
- **THEN** LP3 shows the same ordered sets and confirmed completion; a refresh or repeat of the same save creates no additional log

#### Scenario: partial sets are honest

- **WHEN** the first and third slots have actual reps and the second remains blank
- **THEN** a partial save retains the first and third slot identities, shows the second as unrecorded, and does not mark the session completed

#### Scenario: A connection is dropped after Save

- **WHEN** a client loses the response, restarts, or finds a newer server log for that session during recovery
- **THEN** it retains unsent input and checks for the original receipt; if another save won, it presents both versions and does not overwrite unless the owner explicitly reconciles against the latest version

### Requirement: Workout completion in the weekly summary

Weekly summary and Check-in SHALL distinguish completed, partial, skipped, and due-without-log among scheduled sessions through the server-local day. Rest days and future sessions SHALL NOT be counted as due. Known completion SHALL count explicit completions, not any presence of a log. Expenditure and nutrition suggestion math SHALL NOT use training data.

#### Scenario: a seeded week reports its completion

- **WHEN** four sessions are due with one completed, one partial, one skipped and one without a log
- **THEN** web, LP3 summary and MCP report one of four completed (25%), with breakdown; expenditure and nutrition outputs match the same fixture without workout data

#### Scenario: Zero due sessions and old actuals

- **WHEN** there are no due sessions, or a historical period has legacy logs with no explicit outcome
- **THEN** absent denominator yields no percentage, and legacy log presence is labeled separately rather than reclassified as completed or lost

## ADDED Requirements

### Requirement: Scheduled dates and outcomes are distinct

Both clients SHALL distinguish no active plan, upcoming block, expired block, rest, scheduled, due without actuals, partial, explicitly skipped and completed. A skipped session SHALL record the owner's decision without creating synthetic sets; a late entry SHALL retain both scheduled and actual dates.

#### Scenario: Rest, skip and late save do not collide

- **WHEN** the owner opens a rest day, marks a different scheduled session skipped, then records a late partial on its original session identity
- **THEN** rest creates no record, skip creates no set, and the owner must explicitly replace the skip with the late partial; plan schedule is unchanged

### Requirement: Archived plans retain their own evidence

History SHALL reopen prior approved prescriptions with their original evidence and distinguish archival from deletion. Drafts SHALL NOT appear as approved history. A stale local workout draft against an archived block SHALL open with the original context and SHALL NOT be silently moved to a replacement session.

#### Scenario: A plan changes while a workout is offline

- **WHEN** a locally entered session has unsent actuals and another client activates a replacement plan
- **THEN** reconnect offers an explicit save against the original archived session or keeping/discarding the local draft, and never writes against the new plan by matching exercise name

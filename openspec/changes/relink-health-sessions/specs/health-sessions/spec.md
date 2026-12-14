# health-sessions Specification (delta)

## ADDED Requirements

### Requirement: The link has one home

A measured Health Connect recording SHALL link to the workout session that did the work, stored on
`workout_sessions.health_session_id`, which SHALL be unique when set. A link written on
`workout_logs.health_session_id` before that rule SHALL stay readable there and SHALL resolve to the
session it was migrated to through `legacy_log_id`.

#### Scenario: a recording logged after the rebuild links to its session

- **WHEN** a recording is ingested that overlaps a finished session on that calendar day
- **THEN** `workout_sessions.health_session_id` holds it, `workout_logs` gains no row, and the archive
  list reports the recording with that session's `ref`

#### Scenario: a second session cannot claim the same recording

- **WHEN** any write tries to put one recording on a second session row
- **THEN** SQLite refuses it through the partial unique index — the rule does not depend on the caller

#### Scenario: a link that never reached the tree still answers

- **WHEN** a recording is linked on the archive row only, as every pre-rebuild link could be
- **THEN** the archive list and the effort view still report the linked session, reached through
  `legacy_log_id`

### Requirement: Matching is unambiguous or silent

Automatic matching SHALL consider only unlinked, non-`abandoned` sessions dated within one calendar
day of the recording, and SHALL link one only when exactly one candidate overlaps at least half the
shorter window, `duration_min` sizing the session's day. Two or more candidates SHALL leave the
recording unlinked and be counted `ambiguous`, and a repeated pass SHALL change no existing link.

#### Scenario: one candidate links, and a replay is a no-op

- **WHEN** the same batch is ingested twice
- **THEN** the first pass reports `matched: 1`, the replay reports `matched: 0` and `updated: 1`, and
  the session keeps exactly the recording it had

#### Scenario: two same-day candidates stay unlinked

- **WHEN** a recording's day holds two unlinked sessions and neither is distinguishable
- **THEN** both stay unlinked and the result reports `ambiguous: 1` — never a guess

#### Scenario: a discarded session is not a candidate

- **WHEN** the only session on that day was abandoned
- **THEN** the recording stays unlinked and is counted `unmatched`

### Requirement: The explicit link reaches the session

`hc.link` SHALL accept exactly one target: a `sessionRef` addressing the session, or a `logId`
addressing an archive row and written through the session the backfill made from it. It SHALL refuse a
target that already holds another recording, and a recording already linked elsewhere, unless
`replace` moves the single link.

#### Scenario: an owner attaches a recording to a live session

- **WHEN** `hc.link` is called with a `sessionRef` and the recording's id
- **THEN** that session holds the recording and the response names the session `ref`

#### Scenario: replace moves rather than copies

- **WHEN** a recording already linked to one session is linked to another with `replace`
- **THEN** the new session holds it, the old session holds nothing, and one link exists in total

### Requirement: The archive keeps answering

`workout_logs` SHALL stay readable and this rule SHALL NOT rewrite its `health_session_id`. The archive
list, the effort view and the trailing comparison SHALL report a link from whichever direction holds
it, naming the session `ref` when one exists and leaving the log id `null` when the link reaches a
live session with no archive row.

#### Scenario: the effort view resolves HR through the session

- **WHEN** the linked session is the one a log was migrated to
- **THEN** the effort view reports the recording, the session `ref` and a `full` basis rather than the
  `strength_only` one an unlinked log gets

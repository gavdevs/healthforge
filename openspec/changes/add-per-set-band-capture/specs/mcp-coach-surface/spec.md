# mcp-coach-surface — per-set workout logging delta

## MODIFIED Requirements

### Requirement: MCP tool surface v1

The MCP endpoint SHALL expose the v1 coach surface — nutrition plan lifecycle, workout plan
lifecycle, weekly review, nudges, weight and food logging, search, app info, and per-set
workout logging with comparable-set readback (the exposed tool surface is pinned by test). Every tool SHALL wrap
the same service functions the tRPC routes call, and failures SHALL return `isError` text
results.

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

### Requirement: log_workout writes actual sets through the shared service

`log_workout` SHALL write actual sets through the same service function the web
logger calls, accepting a date, the optional plan identity triple
(`planId`/`weekIndex`/`sessionIndex`), a session title and exercises whose sets
carry `reps`, `kg`, optional `rpe`/`rir`, optional `cadence` and an optional
per-set equipment stack. With the plan triple it SHALL replace that slot's log;
without it, it SHALL record an unplanned session.

#### Scenario: an unplanned session logs

- **WHEN** `log_workout` is called with a date and title and no plan triple
- **THEN** the session is stored as an unplanned log with every set as given

#### Scenario: a set tempo reaches the stored log

- **WHEN** `log_workout` is called with a set carrying
  `cadence: { downS: 2, pauseS: 1, upS: 2 }`, a set omitting the pause, and a
  set with no cadence at all
- **THEN** the tempo is stored on the set and echoed back by the write, the
  omitted phase is stored `null`, and the set with no cadence stores `null`
  rather than a default

### Requirement: log_workout previews and confirms before replacing

`log_workout` SHALL refuse to replace an existing log for the slot unless
called with `confirm: true`. With `dry_run: true` it SHALL return what would be
written and which existing log would be replaced, writing nothing. It SHALL NOT
invent reps, RIR, dates, bands or force values, and SHALL NOT accept a set
carrying both a weight and a stack.

#### Scenario: preview, confirm, then write

- **WHEN** Coach calls `log_workout` with `dry_run: true` for a session that
  already has a log
- **THEN** the result describes the sets that would be written and the log that
  would be replaced, and no stored data changes

#### Scenario: a blind replace is refused

- **WHEN** `log_workout` is called for an occupied slot without `confirm: true`
- **THEN** the call fails with `isError` naming the existing log, and stored sets
  are unchanged

#### Scenario: log_workout keeps the load-kind fence

- **WHEN** `log_workout` receives a set with both a stack and a nonzero `kg`
- **THEN** validation refuses the call with an explicit instruction

### Requirement: get_comparable_sets is a read-only exact-setup history

`get_comparable_sets` SHALL be read-only: given exercise identity, `setIndex`
and a setup, it SHALL return only exact-setup matches (plus their date, reps,
RIR/RPE and log/set identifiers), ordered newest first, and SHALL state when
none match instead of falling back to a different setup or exercise-wide
history.

#### Scenario: the owner's Floor Press pair

- **WHEN** `get_comparable_sets` is asked for Floor Press set 2 as
  White + Yellow both doubled and only set 1 (White single) exists that day
- **THEN** it reports no comparable set and names the setup difference, rather
  than returning the set-1 attempt

### Requirement: a comparable read can exclude one log

The comparison query SHALL accept an optional `excludeLogId` and, when it is
given, SHALL leave that log out of both the matches and the mismatch candidate.
Omitted, every stored log competes, newest first.

#### Scenario: the just-written set is not history

- **WHEN** the excluded log holds the only stored set at that exercise, set
  index and setup, asked for with a different setup
- **THEN** the read returns no matches and reports nothing to compare, without
  naming the excluded log as the candidate

### Requirement: log_workout answers with its own comparable history

`log_workout` SHALL return, beside the stored log, the comparable history for
each set it wrote, computed with that log already excluded, so a client never
reads the set it just logged as history.

#### Scenario: logging a repeat set

- **WHEN** an identical set exists seven days back and today's set is logged
- **THEN** the write's comparable entry lists the seven-day-old set and not the
  one just written

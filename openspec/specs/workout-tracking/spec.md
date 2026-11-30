# workout-tracking Specification

## Purpose

The training half of the coach loop: Coach pushes a structured block over MCP (one active at a
time, history preserved), the web renders the current week as a guided set-group log whose
re-logging replaces instead of duplicating, and the stats views turn logged sets into the two
coaching read-outs — weekly tonnage per muscle group and per-exercise Epley rep-max history —
against a small seeded exercise library instead of a community wiki. Completion feeds the weekly
summary as surface assembly only; the engine's intake/weight math never sees a set.

## Requirements

### Requirement: One active workout plan

Coach SHALL push a structured workout plan — name, start date anchoring the week grid, weeks →
sessions → exercises (sets, rep targets, load scheme or RPE target, progression notes, optional
exerciseId), rationale stored verbatim — and exactly one plan SHALL be active (partial unique
index, mealforge pattern). A push archives the prior active plan in the same transaction;
sessions position by `dayOffset` 0–6, so each computes to a real calendar date.

#### Scenario: the second push archives the first

- **WHEN** a plan is pushed while another is active
- **THEN** the prior plan is archived (status completed, preserved in history), the new plan is
  the only active one, and both survive a restart

#### Scenario: completing leaves no active plan

- **WHEN** the active plan is completed (omitted id = the active plan)
- **THEN** no plan is active and a repeat complete is an explicit error, not a no-op

### Requirement: Guided session logging

The web SHALL render the active plan's current week as a guided log — per session its computed
date, title, and planned exercises — with set-group rows showing the planned targets and
inputs for actual reps, weight (kg), and RPE per set. Saving round-trips through `workout_logs`
(date, planId, session indices, sessionTitle, exercises JSON with actual sets, optional
durationMin and notes); re-logging a planned session replaces its log.

#### Scenario: a full session logs from the web

- **WHEN** every set-group of a session is filled with actual reps/weight/RPE and saved
- **THEN** the row persists in `workout_logs` with every set captured, the session carries a
  completion mark that survives a reload, and re-logging replaces the row (still one row)

#### Scenario: partial sets are honest

- **WHEN** a set-group row is left empty
- **THEN** that set is not stored — the log keeps only sets with actual reps

### Requirement: Exercise library, seeded

An `exercises` table (name, muscleGroups, equipment) SHALL ship seeded with a starter set
spanning the canonical muscle groups; plan/log exercise rows MAY reference it by `exerciseId`.
Stats SHALL resolve muscle groups by exerciseId first, then by name match, else bucket the set
as `other` — never dropped silently.

#### Scenario: a cold boot has the library

- **WHEN** migrations run on an empty database
- **THEN** the starter exercises exist with their muscle groups, ready for plan references

### Requirement: Volume and rep-max history

The history view SHALL chart volume per muscle group — tonnage is Σ (reps × kg) per set, a
set's volume counting in full for every muscle group its exercise lists — and per exercise a
rep-max series using the Epley estimate `kg × (1 + reps / 30)` over sets with kg > 0, with the
best value surfaced.

#### Scenario: seeded history matches the hand-check

- **WHEN** three weeks of synthetic logs with known sets are seeded
- **THEN** the volume bars per muscle group and each exercise's e1RM points equal the
  hand-derived table (progression visible, bodyweight-only sets contributing zero tonnage and no
  e1RM point)

### Requirement: Workout completion in the weekly summary

`get_weekly_summary` and the dashboard check-in view SHALL report workout completion for the
plan week containing today: sessions planned (computed date ≤ today) vs done (a log matching
plan, week, and session indices), the percentage rounded to whole numbers, null when nothing is
planned. The engine's intake/weight math SHALL be untouched — completion is summary-surface
assembly, not an engine input.

#### Scenario: a seeded week reports its completion

- **WHEN** the current plan week has 4 sessions scheduled at-or-before today and 2 are logged
- **THEN** the summary reports 2 done of 4 planned — 50% — on both surfaces, and the
  expenditure/suggestion numbers are byte-identical to a run without any workout data

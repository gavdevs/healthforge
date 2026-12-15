# workout-tracking Specification

## Purpose

The training half of the coach loop: Coach pushes a structured block over MCP (one active at a
time, history preserved), a session is opened, half-logged and resumed from the same `ref` without
ever creating a second copy, and every set carries one load kind plus the force interval the band
model resolves for it. History turns those sets into read-outs that are never added together —
mass tonnage per muscle group and Epley rep-max over mass sets, joules of modelled band work over
band sets, reps per setup — against a small seeded exercise library instead of a community wiki.
Completion feeds the weekly summary as surface assembly only; the engine's intake/weight math never
sees a set, and the pre-rebuild `workout_logs` rows survive as a migrated archive.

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

A session SHALL be stored as one row with ordered exercise slots and ordered sets, each set written by
its stable position through an idempotent upsert. A set SHALL be one kind of load — positive mass or a
band stack, never both — and SHALL be `pending`, `logged` or `skipped`; only `logged` carries actual
reps, and empty rows SHALL NOT be filled from targets. Re-logging a planned session SHALL update the
same session after checking its revision, never replace it.

#### Scenario: a full session logs from the web

- **WHEN** every prescribed set is recorded with actual reps and any known load or reserve, and the
  session is explicitly finished
- **THEN** one session row holds every set at its position, completion survives a reload on web and on
  the phone, and repeating the same save creates no additional session or set

#### Scenario: partial sets are honest

- **WHEN** sets one and three are recorded and set two is left empty
- **THEN** the session persists as `active` or `paused` with sets one and three logged and set two
  `pending`, and it is not counted as completed
- **AND** the stored session keeps only what was confirmed, and a later save fills set two without
  replacing sets one and three

#### Scenario: a set is one kind of load

- **WHEN** a set arrives with positive `kg` and a band stack
- **THEN** the write is refused with an error naming the set, and nothing is stored

### Requirement: Exercise library, seeded

An `exercises` table (name, muscleGroups, equipment) SHALL ship seeded with a starter set
spanning the canonical muscle groups; plan/log exercise rows MAY reference it by `exerciseId`.
Stats SHALL resolve muscle groups by exerciseId first, then by name match, else bucket the set
as `other` — never dropped silently.

#### Scenario: a cold boot has the library

- **WHEN** migrations run on an empty database
- **THEN** the starter exercises exist with their muscle groups, ready for plan references

### Requirement: Volume and rep-max history

History SHALL read the session, exercise and set tables and SHALL present three read-outs that are never
combined: mass tonnage and Epley rep-max over sets with positive mass; modelled band work in joules over
band sets with a complete basis; and repetitions per setup signature. A band set SHALL never receive a
mass value or a rep-max, a mass set SHALL never receive joules, and an incomplete basis SHALL render as
a stated gap rather than a zero.

#### Scenario: seeded history matches the hand-check

- **WHEN** three weeks of synthetic logs with known sets are seeded
- **THEN** the volume bars per muscle group and each exercise's e1RM points equal the hand-derived table
  (progression visible, bodyweight-only sets contributing zero tonnage and no e1RM point), and band
  sets appear in none of those numbers

#### Scenario: the two kinds never mix

- **WHEN** a session contains both mass sets and band sets
- **THEN** the mass series contains only `kg`-bearing sets, the band-work series only band sets, and
  each series carries its own unit label

#### Scenario: a missing basis is a gap

- **WHEN** a band set records its stack but no range of motion
- **THEN** its band work is null with the reason recorded, it contributes to no total, and the history
  row states that the estimate is unavailable for that set

### Requirement: Workout completion in the weekly summary

`get_weekly_summary` and the dashboard check-in view SHALL report workout completion for the plan week
containing today: sessions planned (computed date ≤ today) vs done (a `complete` session holding that
plan, week and session index), the percentage rounded to whole numbers, null when nothing is planned.
A `paused` session SHALL NOT be done and an `abandoned` one SHALL free its slot. The engine's
intake/weight math SHALL be untouched.

#### Scenario: a seeded week reports its completion

- **WHEN** the current plan week has 4 sessions scheduled at-or-before today and 2 are logged
- **THEN** the summary reports 2 done of 4 planned — 50% — on both surfaces, and the
  expenditure/suggestion numbers are byte-identical to a run without any workout data

#### Scenario: a session logged after the archive closed still counts

- **WHEN** a session is finished through `log_workout`, the web logger or the phone, writing no
  `workout_logs` row
- **THEN** it counts as done on both surfaces, and a week holding it no longer reads "0 of N done"

#### Scenario: unfinished is not done

- **WHEN** the week holds a paused session and an abandoned one
- **THEN** neither counts as done, and the abandoned session leaves its plan slot free for a new one

### Requirement: A session resumes without duplicating sets

A session SHALL carry a client-minted `ref` unique per profile, a status of `active`, `paused`,
`complete` or `abandoned`, and a monotonic `version`. Opening an existing `ref` SHALL return that
session instead of creating another. Status transitions SHALL compare and set the version, and a stale
transition SHALL be refused with the current session. At most one non-abandoned session SHALL occupy a
plan slot, and abandoning SHALL free it without deleting the sets it recorded.

#### Scenario: opening twice is one session

- **WHEN** a client opens a session with a `ref` it already used, or the same open request is retried
  after a lost response
- **THEN** exactly one session row exists and the second call returns it with its current sets

#### Scenario: resume after a pause on another surface

- **WHEN** a session is paused on the web and the same `ref` is opened on the phone
- **THEN** the phone reads the same sets at the same positions, the pending set is the next one, and
  writing it does not alter the sets already logged

#### Scenario: a stale close is refused

- **WHEN** two clients close the same session with different expected versions
- **THEN** the first wins, the second receives a conflict carrying the current session, and the session
  has one end time

#### Scenario: abandoning frees the slot

- **WHEN** the owner discards a session and starts the same planned slot again
- **THEN** the discarded session keeps its sets with status `abandoned` and the new session occupies the
  slot, so exactly one non-abandoned session matches the slot

### Requirement: Every band set carries a model-derived force interval with a stated basis

A band set with a complete basis SHALL store the force at both ends of its range of motion, the modelled
work, both elongation ratios, the model identifier and a basis of `complete`. A set missing its range of
motion, its band spec or the model SHALL store null force and work with that reason instead. Modelled
force SHALL be displayed as an estimate and SHALL NOT be stored as measured, and recomputation SHALL be
an explicit operation that records its method and time.

#### Scenario: the interval is stored with its method

- **WHEN** a two-band stack with a recorded range of motion is saved
- **THEN** the set stores a low and high force, work, both elongation ratios and `neo_hookean_v1`, and
  the surface labels the values as estimated

#### Scenario: no basis is stated, not guessed

- **WHEN** a band set is saved without a range of motion
- **THEN** force and work are null, `force_basis` is `rom_missing`, and no number is invented from the
  band's printed rating

#### Scenario: a model change does not rewrite history

- **WHEN** a newer force model becomes available
- **THEN** existing sets keep their stored interval and method until an explicit recompute is run, and
  the two methods remain distinguishable in the data

### Requirement: Logged history is migrated and never dropped

Existing `workout_logs` rows SHALL be copied into the session tree by an idempotent backfill that
preserves date, title, duration, notes, the plan triple, exercise identity, set positions, reps, mass,
RPE, RIR, cadence, range of motion and every stack entry with its band identity, linked to its source
row. `workout_logs` SHALL NOT be altered or dropped, and a second run SHALL write nothing.

#### Scenario: the owner's history is preserved exactly

- **WHEN** the backfill runs against a database holding the owner's logged sessions
- **THEN** the session, set and band counts match the source, and a per-set digest of date, title,
  exercise, position, reps, mass, RIR, range of motion and band tuple is identical before and after

### Requirement: Per-band setup is hoisted, and a disagreement is preserved

The per-band setup recorded with a migrated stack SHALL be hoisted to the set when every entry agrees.
When the entries disagree the set SHALL be marked as varianced and SHALL keep the original per-band setup
verbatim, so no recorded value is rounded away or given a meaning it did not have.

#### Scenario: a stack that disagreed keeps its answer

- **WHEN** the entries of a migrated stack recorded different setup values
- **THEN** the set is marked as varianced and holds every entry's setup unchanged, and no value from one
  entry is presented as the whole stack's

#### Scenario: the backfill is idempotent and non-destructive

- **WHEN** the backfill runs a second time
- **THEN** it writes no rows and every `workout_logs` row is byte-identical to before the first run

### Requirement: The weekly summary's work totals keep their units

The weekly summary's workouts block SHALL report the plan week's logged sets, the mass tonnage (sum of
kg × reps over mass sets) and the band work (joules from each band set's stored force snapshot) as
separate numbers that SHALL NOT be added together. A set SHALL contribute to exactly one of them, or to
neither when it is bodyweight. A week with no logged set SHALL answer null for tonnage and band work,
never 0.

#### Scenario: the week's work in its own units

- **WHEN** the week holds three mass sets at 100 kg × 5, 5 and 4 plus a band set with a complete snapshot
- **THEN** the block reports four sets, 1 400 kg of tonnage and that band set's stored joules, and neither
  number includes the other's sets

#### Scenario: an unmeasured week answers with a gap

- **WHEN** the week holds only bodyweight sets, or nothing at all
- **THEN** tonnage and band work are null — a bodyweight week has sets but no load, an empty week says no
  sets are logged — and no 0 kg is reported

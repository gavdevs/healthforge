# Rebuild the workout feature from the ground up

## Why

The owner rejected the workout surface outright on 2026-12-13: _"I want to scratch everything we had
before and build from the ground up the workouts because I just don't like the way it is right now."_
The failure is measurable, not aesthetic:

- Every workout page renders in the app's **672 px** phone column (`max-w-2xl` in `__root.tsx`) — 47 %
  of a 1440 viewport, while the diary next door uses 1 309.8 px. The owner's second sentence is the
  same fact: _"Full screen — there's no reason to make it partial width of the page."_
- **75 of 93** type uses are ≤ 12 px against a 15 px app body; **0** icons in 1 893 lines; **40**
  distinct spacing tokens with no scale; **10** rows carry more than eight words, longest 14.
- A session has **no state between empty and whole**: the spec stores only sets with actual reps and
  re-logging replaces the row, so a half-finished session cannot be resumed on any surface.
- Verdict copy ("missed") contradicts the adherence rule the product already adopted.

The data the owner actually produced cannot be risked: **five logged sessions, 28 band set entries**,
ids already remapped to the restored band rows.

## What Changes

- **Information architecture.** Six screens, one decision each: Today (what am I starting), Session
  (what is next), Set (what load, how many reps), History (what did I do), Exercise (how do I do this),
  Equipment (what do I own). Three doors maximum on Today; exactly three, smallest first.
- **Surfaces.** Web moves onto the diary's own full-width shell (no 672 px column, no new top-level nav
  entry) and a closed token set: 6 type sizes, 7 spacing steps, 46 px rows, 12 icons, 0 px corners.
  The phone moves onto the measured 15.24 dp row grid with the wheel as the only implemented input.
- **Data model.** A normalized `workout_sessions → workout_session_exercises → workout_sets →
  workout_set_bands` tree replaces the `workout_logs.exercises` JSON as the write path. Sets are
  written by position (idempotent), sessions carry a client-minted `ref` and a status, so a partial
  session is resumable and cannot be duplicated. The band force interval (lo/hi/work/λ/method/basis) is
  stored per set as a snapshot.
- **Preservation.** `workout_logs` is never altered or dropped; a one-way backfill copies the five
  sessions and 28 band sets into the new tables and links both directions (`legacy_log_id`).
- **Honesty.** Missing basis is a null with a reason code, never a zero; durations are measured or
  labelled `est.`; felt effort and measured load stay separate columns with a calibration Δ.

Out of scope: the band force model itself (card `t_730b7505` owns it), exercise-library content, plan
authoring, chart moves onto `/progress` (`t_70203bfb`), Health Connect, deployment, and any change to
owner data.

## Capabilities

### New Capabilities

- `workout-surface`: the web information architecture, full-bleed diary shell, token set, row anatomy,
  three doors, honest durations, felt-vs-measured calibration, and the five required screen states.
- `helios-workouts`: the phone row spec (grid, heights, type, monochrome rules), the touch-path
  requirement, offline honesty, and field parity with the web set screen.

### Modified Capabilities

- `workout-tracking`: guided session logging becomes a session→exercise→set tree with resume; history
  reads the new tables and carries a model-derived force interval beside tonnage; the weekly summary's
  completion and work totals read the same tables, so a session logged after the archive closed is not
  invisible to the Coach; two requirements are added for migration preservation and force-basis honesty.
  The plan lifecycle and the seeded library are untouched.

## Relationship to pending, unarchived changes

Five workout-related changes are already in `openspec/changes/` as spec-only candidates, none of them
implemented: `add-workout-instance-logging`, `redesign-healthforge-workflows`, `add-lp3-guided-workouts`,
`add-per-set-band-setup`, `add-workout-recall-reads`. Three of them (the first two and this one) modify
the same requirement, _Guided session logging_, with different text.

This change absorbs the session-identity and partial-save intent of `add-workout-instance-logging` and
`redesign-healthforge-workflows` — that intent is exactly what the owner asked for — and keeps their
non-workout scope (check-in context, plan revisioning, nutrition review) out of this build. **No two
workout-tracking deltas may be applied or archived together.** Reconciling them (archive, or rebase the
surviving parts onto this change) is card W13, after acceptance. Until then, `openspec validate` passes
for each change individually and that is not evidence that they compose.

## Resolution — W13, 2026-12-14

The rebuild landed on `main` (`ccecbdd`, W1–W11) and this change was archived the same day, so its
deltas are now the base spec: `workout-tracking` states the session tree, and `workout-surface` and
`helios-workouts` exist as capabilities. That archive is also what ends the three-way collision below —
after it, **no unarchived change modifies _Guided session logging_ or _Workout completion in the weekly
summary_**:

- `add-lp3-guided-workouts` — archived as **superseded**, with `--skip-specs`, so none of its
  requirements entered `specs/`. Its phone screens are retired by W12 and its surface is now specified by
  `helios-workouts`.
- `add-workout-instance-logging` — kept, as the single owner of the remaining scheduled-outcome work
  (skip/undo, durable receipts, restart generations, check-in). Its two MODIFIED blocks were removed from
  its delta: they are this change's text now.
- `redesign-healthforge-workflows` — its `workout-tracking` delta was removed. Its deferred workout cut
  must rebase onto this spec plus `add-workout-instance-logging` before a delta is re-added.

## Impact

`apps/api` (four tables + migration + backfill module + session read/write service + MCP write path),
`apps/web` (the `/workouts*` shell, six screens, `tl-work` tokens, copy module, two new check scripts),
`apps/light-phone` (retirement of the guided screens) and the `helios` repo (the same four screens).
`packages/shared` gains the session/band schemas and the force-interval types it does not already own.
No dependency is added, no service is introduced, no owner data moves off the machine.

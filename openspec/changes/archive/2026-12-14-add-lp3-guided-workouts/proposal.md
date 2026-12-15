# Guided workouts on Light Phone III — SUPERSEDED

**Status: closed as superseded on 2026-12-14 (card W13). Archived with `--skip-specs`, so none of the
requirements below entered `openspec/specs/` — deliberately, because applying them would create a second
phone capability that contradicts the shipped one.**

## What happened

This change was built on the phone (`21cca4c feat(light-phone): guide and log planned workouts`; every
task below was ticked and exercised on the LP3 emulator), but its deltas were never applied to `specs/`.
The workouts rebuild then replaced the same three jobs — open today's session, record actual reps per
set, save and recover a draft — with the ROW-SPEC surface specified in `helios-workouts` (shipped, W9),
and W12 retires these screens along with the old web route.

Keeping the requirements would have left `lp3-guided-workouts` and `helios-workouts` describing one
surface with two contradictory contracts (one actual-reps row per prescribed set vs. a set address that
carries load, reserve and the model estimate). The jobs they ask for live on as:

- **Open the actual planned workout** → `helios-workouts` / _Rows sit on the device grid_, and the
  shipped `WorkoutTodayScreen` / `WorkoutPickerScreen`.
- **Record actual repetitions per set** → the shipped `Guided session logging` in
  `openspec/specs/workout-tracking/spec.md` plus `helios-workouts` / _The set screen carries the same
  fields as the web, in phone order_.
- **Save and recover the planned-session log** → `helios-workouts` / _The phone never claims a save it
  does not have_, over `workout_sessions.ref` and the client draft store.

## Why

_The original rationale, recorded before the rebuild replaced this surface:_

The shipped Plan view summarizes workouts but does not let the owner open today's prescription or record actual repetitions. The web guided logger and existing workout API already have the relevant contracts.

## What Changes

- Make today's session reachable directly from Today, and allow opening individual scheduled sessions from Plan.
- Show the actual prescription and provide a wheel-friendly editor for one actual-reps row per prescribed set. Keep targets visually separate; no assumed completion.
- Save through the planned-session workout endpoint; preserve unsent drafts and surface save status honestly.
- Keep this separate from P15, the weight-unit hotfix, and APK release. No new plan engine, timers, or redesign of web workouts.

# Design: add-p3-workouts

## Context

FR-10 (master spec §3.2, §2.7 lessons) plus the card deliverables. The P2 patterns are the
templates: `nutrition_plans` for the one-active lifecycle, `plans/service.ts` for the
archive-in-transaction push, the MCP instructions block craft for idempotency semantics, and
`packages/shared` pure functions for anything both surfaces render.

## Goals / Non-Goals

- **Goals:** the three MCP tools; the three tables; a guided set-group log that round-trips
  through `workout_logs`; volume + rep-max history charts; completion % in the weekly summary
  (both surfaces); the skill extension; OpenSpec housekeeping.
- **Non-Goals:** progress photos, mealforge bridge, fasting/water, camera/barcode scanning, LP3,
  auto-pilot, GitHub publishing — and above all **no engine changes**: workouts never feed
  expenditure/suggestion math in this phase.

## Decisions

1. **Week grid anchoring — `startDate` + `dayOffset`, not explicit dates per session.**
   `workout_plans` carries the user-local date week 1 begins (mirrors `nutrition_plans.weekStart`);
   each session positions by `dayOffset` 0–6 within its week, so
   `sessionDate = startDate + weekIndex×7 + dayOffset`. Explicit per-session dates would be
   verbose for a multi-week push and brittle across a re-push; offsets keep the plan portable
   and make "today's session" a pure computation.
2. **"This week" = the plan week containing today.** `weekIndex = floor(diffDays(today,
   startDate) / 7)`; null when the plan hasn't started or has expired. Completion counts the
   sessions of that week whose computed date ≤ today (a future session is not yet "missed") —
   done means a `workout_logs` row matches `(planId, weekIndex, sessionIndex)`.
   `completionPct = round(100 × done / planned)`, null when planned = 0. One definition, shared
   by the web view and `get_weekly_summary`.
3. **Log upsert keyed on the planned session.** Re-logging a planned session replaces its row
   (like `log_weight`'s per-day upsert) — retry-safe, and fixing a typo doesn't duplicate
   history. Free logs (no plan ref) would append, but v1's UI only logs planned sessions.
4. **Load prescription is `loadScheme` XOR `rpeTarget`, both optional at the schema level.**
   The card's "load-scheme-or-RPE" becomes two fields; the guided form prefills the RPE input
   from `rpeTarget` when present. No cross-field requirement (stretch/mobility lines are legal
   with neither).
5. **Volume semantics: tonnage counts for every listed muscle group.** Volume = Σ (reps × kg)
   per set; an exercise's set volume is attributed in full to each muscle group its `exercises`
   row lists (primary and secondary alike — the standard inclusive-volume view, and the
   hand-checkable one). kg 0 (bodyweight) contributes zero tonnage.
6. **Rep-max = Epley e1RM.** `e1RM = kg × (1 + reps / 30)`, computed per set with kg > 0,
   charted per exercise over log dates, best value surfaced. Bodyweight-only sets chart no
   e1RM point (kg 0), documented in the UI.
7. **Muscle-group resolution order: exerciseId → name → `other`.** Plan and log exercise rows
   carry an optional `exerciseId`; stats resolve the exercise's muscle groups by id first, then
   by case-insensitive name match against the seeded library, else the set falls in an `other`
   bucket (never dropped silently).
8. **Metric only.** Weights store and log in kg (same stance as `log_weight`; lb is a display
   concern elsewhere and out of scope here).
9. **The weekly engine is not touched.** `computeWeeklySummary` keeps its intake+weight inputs;
   the `workouts` block is assembled in `features/weekly/service.ts` next to the engine output —
   summary surface, not engine math (AC6's audit point).
10. **Exercises seed in the migration.** 14 starter exercises (barbell/dumbbell/cable/machine/
    bodyweight across the canonical groups) as INSERTs in 0004, so a cold boot has the library
    and migrations.test.ts can pin it.

## Risks / Trade-offs

- Inclusive volume double-counts multi-group exercises across groups by design (a bench set
  counts for chest AND triceps AND shoulders). Chosen for hand-checkability and the standard
  "weekly volume per muscle" coaching view; a fractional split would be un-auditable.
- Epley overestimates at high reps (>12); the UI caps visual context by also surfacing the raw
  best set. Acceptable for v1 — it is the industry-standard estimate and the chart is trend
  shape, not a 1RM certificate.

## Migration Plan

Migration 0004 creates `workout_plans` (+ one-active partial unique index), `workout_logs`
(indexed on date, unique-indexed on `(plan_id, week_index, session_index)` for the upsert),
and `exercises`, inserts the starter set, and sets `user_version = 4`. Purely additive — no
existing table changes; older DBs migrate forward at boot as before.

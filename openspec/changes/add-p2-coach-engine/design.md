# Design: add-p2-coach-engine

## Context

Master spec §7 fixes the engine's math (MacroFactor's energy-balance identity, Carbon's
guardrails) and §6 the tool surface shape (naming, craft notes adopted from the 2026-11-29
Almanac repo audit). The P1 trend-weight math in `packages/shared` is the verified baseline the
engine builds on. mealforge's `meal_plans` schema is the lifecycle pattern.

## Goals / Non-Goals

- **Goals:** one deterministic engine implementation shared by tRPC, MCP, and tests; a small,
  review-shaped MCP surface where every tool maps to a step in the weekly loop; the plan
  lifecycle with the one-active invariant enforced by the database; dashboard surfaces that
  render the same numbers Coach reads.
- **Non-Goals:** auto-pilot mode (the engine promoting its own suggestion — §7's productizable
  path, deliberately later), workout plans (P3), any Hermes profile wiring (owner step).

## Decisions

- **Engine placement:** pure functions in `packages/shared/src/utils/engine.ts` (spec §4's
  "engine module" pattern, like the P1 trend math). The API service slices DB data and passes it
  in; `today` is a parameter, pinned in tests.
- **Δtrend anchoring:** the expenditure window's trend anchor is the last point strictly before
  the window starts, so a full window spans exactly `windowDays` day-transitions — the spec
  formula's divisor is the span actually covered, never a diluted one. Weight data that starts
  inside the window anchors honestly on its first point.
- **Mean over complete days:** `meanDailyIntake` averages days logging ≥ `minLoggedKcalPerDay`
  (default 500 — an implausibly logged day is an unlogged day, spec §7's "implausible intake
  pattern"), over eligible (non-time-off) days. Completeness is reported alongside, and the 80%
  gate suppresses the suggestion — the expenditure estimate itself stays visible with its
  confidence, never silently invented.
- **Tissue blend:** fat fraction interpolates linearly from 0.9 at 0.2%/week to 0.5 at
  1.5%/week of bodyweight (|rate|); density = fraction·7,700 + (1−fraction)·1,000. All four
  anchors are config tunables — the curve is ours, marked as such.
- **Hold-protein + split:** protein holds the active plan's value, else the plan's floor, else
  1.6 g/kg (tunable). The remaining kcal splits by the previous plan's carb:fat energy ratio,
  else the default 0.65 carb fraction (tunable).
- **Suggestion ordering:** raw → rate-ceiling flag → ±300 cap vs the previous plan's kcal →
  calorie floor (each step flags visibly; a floor lifts, never silently).
- **Lifecycle:** push = one synchronous better-sqlite3 transaction { archive current active;
  insert new active } — the partial unique index `nutrition_plans_one_active` is the hard
  guarantee. Completing an already-completed plan is an explicit error, not a no-op.
- **per-day overrides:** keyed by full date inside the plan week (validated at the schema level);
  a plan stays authoritative past its first week until replaced or completed.
- **MCP transport shape:** stateless streamable-HTTP stays; handlers wrap the same service
  functions tRPC calls, converting thrown TRPCErrors into `isError` text results. The
  instructions block rides `initialize` (SDK's second constructor arg) and a unit test owns the
  <2,000-char budget.
- **Time-off:** a small `time_off_windows` table the web UI owns (list/create/delete over
  tRPC); the engine takes windows as data and excludes them from averages + completeness
  denominators, flagging each excluded day. No MCP tool in v1 — marking a week off is a
  human's call, not the bot's.
- **Diary goals:** the active plan's targets for a covered date win over settings-level goals;
  before a plan's weekStart the settings goals return (`goalSource` says which).

## Risks / Trade-offs

- **The completeness gate can suppress suggestions early in adoption** — by design: a number
  invented on a partial week poisons trust in every later one. Coach's skill tells him to ask
  for logging instead.
- **better-sqlite3 transactions are synchronous** — the push transaction must not be async
  (TypeError otherwise); drizzle's sync API (`.run()`/`.all()`) is used inside it.
- **Raw-SQL reads return epoch numbers, not Dates** — plan rows map through a tolerant
  `asMs()` (the P1 round-1 JSON-string lesson, applied up front).
- **Root scripts resolve imports from their own path** — the scripted MCP client imports the
  SDK through `apps/api/node_modules` deliberately; the seed script imports shared by relative
  path (the established bench-script convention).

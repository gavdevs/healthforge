# The diary states a missing goal, and plans record why they were completed

## Why

The owner reported that the latest HealthForge UI was "not showing me the graph bars on the diary
section". It was not a rendering bug: every row in `nutrition_plans` read `status = 'completed'`, so
there was no active plan, no denominator, and the target line drew an empty scale that reads as zero
progress (`before: [1 completed, 2 completed, 3 completed, 4 completed]`). The one row that flipped on
2026-12-14 (plan 4, `completed_at = 2026-12-14T21:11:21Z`) left no trace of who completed it or from
which surface: `completed_at` and `updated_at` are timestamps without an author, no request log
survives the 21:15:19Z container recreation, and no column records the reason.

Two failures to close, both of them silent-zero failures:

1. A day with no denominator rendered nothing. A missing goal must be **stated**, never drawn as a zero.
2. A plan flipping to `completed` recorded **when** but never **why**. The diary's fallback should name
   the last plan and its week instead of dropping the context.

## What Changes

- The target line: when no goal states a positive denominator (no active plan, no settings goals, or an
  all-zero goals object) the table renders one row — "No active goals — set them" — with the button that
  opens the goals editor, and draws no track, no bar and no axis. A partial goals object still renders
  the table; a row without a denominator keeps saying "No target" on its own.
- `nutrition_plans.completed_reason` (migration 0019): every write that completes a plan records its own
  reason — `push` (the next week archived it), `manual` (the web's complete button), `mcp` (Coach) —
  with `rollover` reserved for a time-based rollover that has no writer yet. Rows completed before the
  trail existed keep `null`: the reason was never recorded and is never guessed.
- The day view gains `goalSource: 'none'` and `lastPlan` (name, week start, completion stamp and reason).
  The diary renders "Last plan: <name> · week of <week start> · completed <day> (<reason>)" next to the
  goal source whenever the day is not measuring against a plan.
- The plans history card states the completion line, so the trail is visible where plans are read.

## Capabilities

### Modified Capabilities

- `food-diary`: the target line's missing-goal state, and the fallback line that names the last plan.
- `nutrition-plans`: a completion reason on the plan lifecycle and its audit trail.

## Out of scope

- No rollover job is added; `rollover` is an accepted value with no writer.
- The Light Phone client still labels a no-goal day "Goals from settings"; its own card owns that
  surface (the server contract it reads is additive: an unknown `goalSource` string is not an error).
- No attempt to retroactively attribute the 2026-12-14 completion: the evidence does not exist, which is
  the reason for this change.

## Impact

`apps/api/src/db/schema.ts` + migration `0020_plan_completion_reason.sql`, the plans service and its two
callers (`plans.complete` → `manual`, `complete_nutrition_plan` → `mcp`), the diary day view, `TargetLine`,
the diary and plans routes, `target-line.css`, and tests at the service, tRPC, MCP and route tiers.

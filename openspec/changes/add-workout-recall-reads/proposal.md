# Proposal

## Why

The training half records sessions but cannot answer the question the guided log actually asks:
"when did I last do this movement, and how did it go?" The web session card, the exercise detail page
and the LP3 logger all need the last performance of one movement, and the per-exercise chart needs a
trend series that never puts a band's estimated joules on a kilogram axis. Neither read exists today —
the history stats aggregate per exercise name across all sets, which mixes the two load kinds.

## What Changes

- Add a last-performance read for one movement (`workouts.lastExercise`, MCP `get_last_exercise`): the
  newest log containing that movement, its recalled set, and the setup in words. It SHALL answer null
  when the movement has never been logged — a fabricated zero would read as "you did nothing", which is
  a different fact from "no data".
- Add a per-exercise history read (`workouts.exerciseHistory`) that returns points tagged with their
  load kind and unit, plus the same points split into `mass` (kg) and `band` (J) series, so a chart
  cannot plot a joule against a kilogram.
- Resolve movement identity the way the stats already do: library id first, logged name otherwise. An
  unknown library id SHALL be a not-found error, never "never logged" — a typo must not look like
  missing history.

No schema change, no migration, no write path: both reads derive from the stored `workout_logs`
snapshots. Plan reference: `.kanban/helios-plan.md` §5.1 and §5.3.

## Impact

`apps/api/src/features/workouts` (service + router), `packages/shared/src/schemas/workouts.ts` (selector
and view types), and the Coach MCP surface (one read-only tool, contract row, write-contract table).
The web exercise page and the LP3 client are consumers, not part of this change.

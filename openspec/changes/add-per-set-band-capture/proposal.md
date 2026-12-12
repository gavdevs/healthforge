# Proposal

## Why

Coach cannot record how the owner actually trains band sets. P18's wire format
already accepts several bands per set, but each band records only `doubled`;
the web logger applies one stack and one ROM to every set of an exercise; and
no MCP write path exists for actual sets at all. Two real sets — Floor Press
set 1, 20 reps on a single White band, then set 2, 17 reps on White + Yellow
both doubled — cannot be represented. Until this ships, sessions are logged
notes-only in `~/Trainer` and never reach HealthForge.

## What Changes

- Give each band in a set's stack its own configuration: the existing
  `doubled` flag stays the single/doubled bit, plus optional per-band
  `orientation`, `attachment` and `spacers`.
- Make a set's `romMm` optional, so a set can record its setup with no force
  estimate. Estimates stay null when the basis is missing; band tension stays
  estimated and no force number is invented.
- Add optional `rir` beside `rpe` on a logged set, and an optional `cadence`
  (`downS`/`pauseS`/`upS`) beside them — recorded, never derived, never a
  comparability input.
- Add MCP `log_workout` (per-set actuals, same service as the web) and
  `get_comparable_sets` (exact-setup history read), plus a `workouts.comparable`
  tRPC query.
- Replace the per-exercise stack editor in the web logger with per-set load
  kind + setup editing, and render each saved row's own stored setup.

Out of scope: any new force/calibration model or curve, Harambe geometry,
equipment catalog kinds, the LP3 editor (phone still writes reps only), import
of the `~/Trainer` notes, deployment, and any write to owner data. Synthetic
fixtures only.

## Capabilities

### Modified Capabilities

- `workout-tracking`: per-band setup, setup-only band sets, and the
  comparable-set rule. Added as new requirements; P18 requirements untouched.
- `mcp-coach-surface`: two workout tools, their preview/confirm and retry
  contract, and the pinned tool count.

## Impact

Shared schemas (`packages/shared`), the workouts service/router and equipment
resolution (`apps/api`), the MCP server and `docs/mcp-write-contract.md`, and
the web Workouts route (`apps/web`). Set payloads are JSON, so the schema
change is additive with no database migration: P18 rows and v1/v2 backups keep
reading unchanged, and `doubled` remains authoritative for single/doubled.

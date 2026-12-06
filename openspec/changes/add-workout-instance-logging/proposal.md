# Proposal

## Why

A planned workout needs independently recorded sets and an explicit session outcome; today the presence of a log implies completion and a few actuals can look like a finished workout. An optional check-in provides weekly context without changing training or nutrition decisions.

## What Changes

- Give planned slots and actuals stable identities across MCP, web and the existing LP3 logger. Let the owner record or explicitly reuse a setup per row and read the last genuinely comparable completed set.
- Use one scheduled-instance lifecycle for partial, complete, skipped and unrecorded sessions. Add exact readback, safe retry and undo, and a reviewed date-based restart that preserves schedule and actuals history.
- Specify optional daily pre-workout sleep, energy and soreness plus a bounded, access-controlled weekly read alongside existing weight trend and explicit coverage. Deliver this independently of workout changes.
- **BREAKING for scheduled-workout clients:** a legacy write that cannot prove it preserves newer set data or explicit outcomes is refused after cutover; log presence is no longer proof of completion. Preserve existing plan push/completion behavior and unplanned logging.

Spec-only candidate. No application or schema changes, redesign activation, hardware calibration, wearables (`c_68cf214329`), live writes, release or rollout. The implementation checklist does not authorize dispatch.

## Capabilities

### New Capabilities

- `workout-check-in`: optional daily self-report and bounded weekly health context.

### Modified Capabilities

- `workout-tracking`: stable set identity, logger comparison, scheduled-instance outcomes, adherence, skip/undo and restart.
- `mcp-coach-surface`: shared scheduled-workout commands and exact readback; authorized weekly context.
- `lp3-guided-workouts`: reuse the existing native guided workflow for set editing, outcomes and recovery.

## Impact

Future changes touch shared contracts, workout persistence and services, versioned data import/export, MCP contracts and Coach guidance, web Workouts/Check-in and LP3 Today/Plan. Reuse P18 equipment and snapshots rather than adding a second equipment model. See [design](design.md) for pinned sources, delta reconciliation and verification boundaries.

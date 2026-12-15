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

## Impact

Future changes touch shared contracts, workout persistence and services, versioned data import/export, MCP contracts and Coach guidance, web Workouts/Check-in and LP3 Today/Plan. Reuse P18 equipment and snapshots rather than adding a second equipment model. See [design](design.md) for pinned sources, delta reconciliation and verification boundaries.

## Reconciliation — W13, 2026-12-14

The workouts rebuild shipped (`main` `ccecbdd`; `docs/plans/workouts-rebuild.md`, change
`rebuild-workouts` archived the same day) and absorbed this change's session-identity and partial-save
intent. Three edits keep this candidate from colliding with it:

1. **`Guided session logging` and `Workout completion in the weekly summary` are no longer modified
   here.** Both titles are the shipped spec's now (`openspec/specs/workout-tracking/spec.md`); this
   change used to carry a competing replacement for each, which is exactly the coexistence that W13
   removes. What the rebuild already does, and what is left below, split like this:

   | Shipped by the rebuild                                                                    | Still ahead of it (this change)                                                         |
   | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
   | One session row with ordered exercises and sets, written by position, idempotent          | Durable operation receipts and replay across transports                                 |
   | `pending` / `logged` / `skipped` per set; empty rows never filled from targets            | A session-level `skipped` outcome with undo, and a next-action read                     |
   | `ref` + `version` CAS on open/close; a stale close is refused with the current session    | Restart as a reviewed schedule generation, with a bound preview and confirmation        |
   | Last comparable set (`get_comparable_sets`), identical setup required, explicit none      | Schedule/source fencing across generations, superseded-vs-outcome labelling             |
   | Per-set setup hoisted on migration, variance preserved; force snapshot with `force_basis` | —                                                                                       |
   | Check-in workout block reading the session tree                                           | Optional daily pre-workout self-report and its bounded weekly read (`workout-check-in`) |

2. **The `lp3-guided-workouts` delta is deleted.** The capability it added to no longer exists: the
   rebuild's `helios-workouts` specifies the phone surface and W12 retires the old guided screens. If
   the server-outcome sharing and draft-recovery wording here is still wanted, it returns as a
   `helios-workouts` delta against the shipped screen, not as a revived capability.
3. **Tasks 5.1 and the native column of the acceptance matrix** describe the retired guided screens;
   an implementation of this change must retarget them at `helios-workouts`. Nothing else in the task
   list is invalidated — groups 2–4, 6 and 7 remain the work.

Strict validation passes for this change alone after the edits; that is still not evidence that it
composes with another workout delta, which is why no second change carries a workout-tracking delta.

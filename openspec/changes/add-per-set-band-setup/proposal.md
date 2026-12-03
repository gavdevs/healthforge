# Proposal

## Why

P18 records band stacks and estimated work, but its web editor applies one stack and range to an entire exercise. The owner needs repeatable, per-set equipment records without turning nominal band ratings or unknown routing into force measurements.

## What Changes

- Specify a general equipment catalog and per-set setup, with an optional Harambe preset and explicit reuse of a prior setup.
- Define when start, end and mean pull and band work are available, how their basis is recorded, and how P18 history is preserved.
- Extend the reviewed LP3 guided logger and the whole-product Coach review, without another logger, plan-approval flow or units preference.
- Specify a separately shippable P18 web display/input correction; carry the owner-wide units gate into the existing redesign inventory.

Discovery only: no implementation, owner data writes, force-curve claims about the original app, hardware calibration, automatic progression or release.

The discovery is reviewable with dated sources and synthetic baseline evidence. Unavailable historical footage is not a gate. The reviewed guided logger and owner review of the setup/evidence contract gate the broader implementation, not the standalone web conversion.

## Capabilities

### New Capabilities

- `training-display-units`: shared body, training and band unit behavior at presentation boundaries.

### Modified Capabilities

- `workout-tracking`: per-set setups, force evidence and compatible history.
- `lp3-guided-workouts`: compact setup selection in the existing guided workout.
- `coach-workout-review`: band-specific content and comparison rules in the redesign’s existing evidence packet.

## Impact

Workouts web and LP3, equipment and workout log schemas/backup, and the future Coach workout evidence packet. The existing kg/N/mm/J machine units and grams-first diary contract remain unchanged. The standalone P18 units correction does not depend on the redesign or the LP3 candidate; the broader setup work waits for guided-logger and calibration-contract verification. See the [design](design.md) and [evidence matrix](../../../docs/research/harambe-setup-evidence.md).

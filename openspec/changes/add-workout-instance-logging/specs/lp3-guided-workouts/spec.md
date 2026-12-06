# LP3 scheduled workouts delta

## ADDED Requirements

### Requirement: Guided workout actions share server outcomes

LP3 SHALL keep Today and Plan entry points and the existing ordered set rows. The editor SHALL offer independent setup, prior evidence and optional metadata without replacing direct reps entry. Save partial, finish, skip, undo and restart preview/confirmation SHALL use the shared scheduled-instance contract. History SHALL allow explicit resume of an eligible prior partial by its original identity.

#### Scenario: Walk the dated native session

- **WHEN** the owner opens a workout from Today, edits two distinct set slots (including their setup), leaves another blank and saves partial
- **THEN** Back returns to the originating screen, reopened rows and cross-client history show only the two confirmed actuals at their proper indices, and the partial instance is distinct from complete, skipped and upcoming
- **AND** after skip, Next uses the shared result and shows the item's dated context rather than relabeling an upcoming workout as Today

#### Scenario: Resume the original session after restart

- **WHEN** Plan confirms the exact reviewed restart and the owner reopens a partial from the old schedule
- **THEN** the new dates appear in Plan without gained actuals, and explicit resume edits the old instance without moving it or its draft to the new generation

### Requirement: Native draft recovery protects edits and owner decisions

LP3 SHALL preserve unsent set edits with instance ID and expected revision across navigation and process restart. It SHALL distinguish unconfirmed from saved, reconcile ambiguous writes by receipt and fresh read, and present conflicts without silently retrying a different command. Skip, undo and restart confirmation SHALL require an online revision check and SHALL NOT be queued from a cached view.

#### Scenario: Failure and cross-client reconciliation

- **WHEN** saving fails before commit, a reply is lost after commit, or web updates the same instance while LP3 is offline
- **THEN** an unsent draft is recoverable, a committed reply can be recovered without a duplicate, and stale edits retain the local draft and show the confirmed server state for explicit reconciliation
- **AND** failed or stale skip, undo or restart cannot put the native UI into a success state without server confirmation

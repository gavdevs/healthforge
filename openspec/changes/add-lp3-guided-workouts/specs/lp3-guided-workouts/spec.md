## ADDED Requirements

### Requirement: Open the actual planned workout

The Light Phone client SHALL offer a direct Today workout action and individually openable scheduled sessions in Plan. It SHALL show the selected session's ordered exercises, set counts, rep targets, and any provided setup, equipment, or coaching notes without inventing values. It SHALL distinguish rest days, no plan, completed sessions and stale cached data. Upcoming or overdue sessions SHALL retain their real dates and SHALL NOT be labeled Today.

#### Scenario: Start from Today

- **WHEN** the active plan has a session scheduled today
- **THEN** Today offers an action that opens that session with its exercise prescription on the phone
- **AND** Back returns to the originating view without losing entered work

### Requirement: Record actual repetitions per set

The editor SHALL display one independently editable actual-reps row per prescribed set. Actuals SHALL start blank unless loaded from saved work or a draft. Blank or skipped sets SHALL NOT be written as completed, synthesized from targets, or overwrite existing actuals. Load and effort metadata SHALL remain optional.

#### Scenario: Different actuals in the same exercise

- **WHEN** an exercise prescribes multiple sets and the owner enters 19 and 16 on two distinct rows and leaves another row unfilled
- **THEN** only the two actual values are submitted in their intended order, not the programmed targets
- **AND** after a successful save the existing web workout log exposes those actuals

### Requirement: Save and recover the planned-session log

Save SHALL use the existing planned-session identity and workout contract, including the actual workout date. The client SHALL preserve unsent drafts, avoid marking an unconfirmed save complete, and reconcile ambiguous replies without duplicating a log or erasing newer known work.

#### Scenario: Save interrupted

- **WHEN** a save fails or the app restarts before it is confirmed
- **THEN** the owner can recover the draft and see which work is still unsent
- **AND** a retry does not create a duplicate planned-session log

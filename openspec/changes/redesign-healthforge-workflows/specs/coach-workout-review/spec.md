# Coach workout review

## Purpose

Make training recommendations traceable to decision inputs and require explicit owner approval of the exact workout revision before it becomes active.

## ADDED Requirements

### Requirement: Coach reads decision context before asking

Coach SHALL read the current plan, goal, schedule, equipment and recent planned-versus-actual evidence before requesting a block or adjustment. The packet SHALL distinguish known, unknown, stale and insufficient inputs; Coach SHALL ask only when a missing input changes the proposed plan or makes it infeasible.

#### Scenario: Missing availability changes the schedule

- **WHEN** the owner asks for the next block and their goal, equipment and actuals are known but available days are not
- **THEN** Coach asks which days are available, not for known facts; it does not invent a start schedule or set an active plan

#### Scenario: No training history

- **WHEN** Coach has the inputs for a first block but no comparable actual loads
- **THEN** the draft can use a bounded effort target with no invented load and labels the evidence gap; it does not claim progress

### Requirement: A workout draft has an ordered prescription

A draft SHALL retain dated sessions, ordered exercises and stable set slots; each exercise SHALL show setup, sets, rep target, known load or band details or an effort alternative, an applicable substitution or why none is known, and progression guidance. A saved draft or edit SHALL NOT modify the live plan.

#### Scenario: The same block renders on both clients

- **WHEN** the owner opens a reviewed draft containing a free-weight press, stacked-band row and a substitution
- **THEN** both clients show the same date, order, setup, targets, prescribed equipment and substitution conditions; unknown setup values are identified, not fabricated

### Requirement: Preview shows the exact change and its reason

Preview SHALL identify the active revision it replaces, dated changes and unchanged prescriptions relevant to the recommendation, supporting evidence, coverage gaps and what approval will do. Preview SHALL NOT change plan, log, or draft records.

#### Scenario: Schedule changes but evidence does not justify a load increase

- **WHEN** a draft moves a session to Tuesday after a schedule change and only two of three press sets were recorded
- **THEN** preview shows the old and new dates, reason, and unchanged press load with the missing-set caveat; the active plan is unchanged

### Requirement: Activation requires owner approval of a current revision

Only an explicit online owner action SHALL activate the exact previewed draft revision against its expected active plan. Activation SHALL archive the prior active plan and leave its prescriptions and logs intact. Coach dry-run and draft operations SHALL NOT activate a plan; direct workout push writes SHALL be refused after cutover.

#### Scenario: Approval is lost or repeated

- **WHEN** the owner approves an unchanged preview and the reply is lost or both clients submit approval of that revision
- **THEN** recovery returns the original activation receipt and just one new plan exists; it does not archive any later plan or re-run the activation

#### Scenario: Stale or unapproved revision

- **WHEN** the active plan, material draft content or decision evidence changes after preview, an offline client tries to approve, or Coach attempts a direct push
- **THEN** no activation occurs; the owner sees which condition failed and can obtain a fresh preview when online

### Requirement: The next proposal uses actual comparable evidence

Coach SHALL cite the dated plan and actual set data behind an adjustment and distinguish rest, skipped, missing logs, partial and completed sessions. It SHALL NOT treat unrecorded sets as zero, equate band force with free-weight load, or silently advance the approved plan.

#### Scenario: Actuals prompt a conservative revision

- **WHEN** two press sets are recorded, the third has no actual, and band setup changed between sessions
- **THEN** Coach cites the two actuals, identifies the unknown set and non-comparable band condition, and can propose a hold or ask the one decisive question without rewriting a prescription or log

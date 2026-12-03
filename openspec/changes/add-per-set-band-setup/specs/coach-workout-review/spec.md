# Coach workout review delta

## ADDED Requirements

### Requirement: Workout evidence keeps band prescription and actuals separate

The bounded workout evidence packet SHALL identify the approved revision, dated planned session, actual date, exercise and set slot. It SHALL show prescribed reps/setup or unknown beside recorded reps/setup and its estimate/measurement basis or missing reason. It SHALL distinguish unrecorded, skipped and zero-rep attempts. Historical evidence SHALL use recorded gear, not current catalog substitutions.

#### Scenario: band selections diverge from the prescription

- **WHEN** a prescribed band setup differs from two recorded picks on the same lift, a third slot is blank and one recorded setup has unknown routing
- **THEN** the packet returns the prescription, both individually identified actuals with the mismatch and missing basis, and the unrecorded slot without fabricated zero reps or force
- **AND** after archival the same actuals are joined to the original prescription rather than a replacement plan

### Requirement: Band progression is proposed from comparable evidence

Coach SHALL cite comparable dated actuals using recorded gear, modes, routing, range and evidence basis. It SHALL name material unknowns, distinguish rep progression from increased resistance, and propose a hold, clarify, or propose a change for review. It SHALL NOT substitute gear, infer force from doubling or exercise name, equate force with mass, write actuals, or activate or auto-update the plan.

#### Scenario: unchanged setup and comparable reps

- **WHEN** comparable sets on a verified unchanged setup were performed on two dates and reps increased
- **THEN** Coach can propose a rep-target change citing both sets without claiming an increase in resistance; draft and preview leave the plan unchanged until explicit owner approval

#### Scenario: comparable geometry without a force curve

- **WHEN** the owner has confirmed the same setup and range across two dated actuals but neither has an eligible force curve
- **THEN** Coach can cite the reps as comparable while reporting resistance and work as unavailable; no amount of rep improvement is evidence of increased resistance

#### Scenario: changed setup or unknown basis

- **WHEN** the prior setup had a different mode/routing or lacks enough evidence to establish comparability
- **THEN** Coach calls out the discrepancy, asks only the material question or proposes a hold, and does not substitute another band or turn an estimate into a measured load

## ADDED Requirements

### Requirement: Read the logged portion before editing

The web diary SHALL open a read-only nutrition label on a single activation of a logged-food row. The label SHALL show the diary date, meal, saved name and brand when available, the logged portion with grams where known, and the energy, macros and available micronutrients for that portion. It SHALL identify manual entries without weight and disclose available snapshot provenance without inferring absent provider identifiers or capture times.

#### Scenario: Inspect a named portion after a source refresh

- **GIVEN** a named portion of 150 g was logged under Lunch before its source record changed
- **WHEN** the user opens the logged row
- **THEN** the label shows the saved portion name and 150 g, the original source details available in the snapshot, and nutrients scaled to 150 g without fetching the source or writing the diary

#### Scenario: Navigate back or edit explicitly

- **WHEN** the user opens a label on desktop or narrow web and returns using Back or Escape
- **THEN** the selected date and meal remain and focus returns to the originating row, or the meal control if that row was moved or removed
- **AND** changes to quantity, meal or deletion require opening Edit entry explicitly

### Requirement: Explain item-level carbohydrate amounts

The label SHALL present Total carbs, Fiber, Sugar alcohols and Net carbs together, explain the saved basis, and distinguish unreported values from explicit zeroes. An intermediate fiber-adjusted amount with an unresolved sugar-alcohol adjustment SHALL be identified as Before sugar alcohols, not Net carbs.

#### Scenario: Reported zero and omitted sugar alcohols differ

- **GIVEN** total carbs are 10.2 g, fiber is 4.2 g and both components are included in the total
- **WHEN** sugar alcohols are explicitly 0 g
- **THEN** net carbs show 6 g
- **WHEN** sugar alcohols are not reported
- **THEN** net carbs are unavailable with an explanation and 6 g is shown separately as Before sugar alcohols

### Requirement: Derive net carbs from the saved source basis

The diary SHALL NOT deduct a component that the source total excludes. If the total includes a component, exact net requires its reported value. If inclusion is unknown, exact net requires an explicit zero for that component. Inconsistent deductions SHALL make net carbs unavailable, not zero.

#### Scenario: Source excludes unreported fiber

- **GIVEN** disjoint source carbs are 8 g, fiber is excluded and unreported, and 2 g sugar alcohols are included
- **THEN** net carbs show 6 g and fiber is still marked Not reported

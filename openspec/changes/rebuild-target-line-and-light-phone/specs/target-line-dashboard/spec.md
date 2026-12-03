## ADDED Requirements

### Requirement: Dark Target Line dashboard

The desktop dashboard SHALL compare logged calories and macros with their daily targets on one shared target line, show the meal log and a micronutrient coverage summary, and preserve links to existing actions and routes.

#### Scenario: Trace a meal

- **WHEN** the user selects a meal by pointer or keyboard
- **THEN** the dashboard shows the meal contribution and food portions, preserves full-day totals, and allows clearing the selection

#### Scenario: Coverage and missing values

- **WHEN** nutrients or targets are missing
- **THEN** the dashboard distinguishes absence from zero and shows report coverage separately from target progress

#### Scenario: Mixed nutrient reporting in a meal or day

- **WHEN** some entries report a nutrient, including an explicit zero, and others do not
- **THEN** the web dashboard shows the reported amount and count for that nutrient, including fiber in the meal trace, without presenting an incomplete total or delta as complete
- **AND** the existing strict diary totals and micronutrient coverage remain unchanged

### Requirement: Web summary net carbohydrate semantics

The web Daily Nutrition/Target Line day and selected meal summaries SHALL show net carbs as the displayed Total carbs minus the displayed Fiber for the same day or meal. This replaces the previous web summary's per-entry net-carb subtotal. The rule is limited to these web summaries; Light Phone, shared per-food calculations, API read models, and stored food and diary data are unchanged.

#### Scenario: Reconcile the daily net-carb row with displayed operands

- **WHEN** Total carbs and Fiber are both reported for the day
- **THEN** the Target Line and expanded day breakdown subtract the operands after each is rounded to the displayed one-decimal precision
- **AND** the calculation does not use a per-entry eligibility check, an independent subtotal, or a sugar-alcohol deduction or estimate

#### Scenario: Expand the selected meal's carbohydrate detail

- **WHEN** the user selects a meal and expands its carbohydrate detail
- **THEN** the meal summary and breakdown use the same rule with the meal's own displayed amounts
- **AND** Net carbs stays grouped with Total carbs, Fiber, and informational Reported sugar alcohols at desktop and narrow widths

#### Scenario: Read partial or missing inputs

- **WHEN** both operands are available but report coverage is partial
- **THEN** the summary shows net carbs with a partial-input indication and preserves each operand's own coverage rather than suppressing the result or claiming complete reporting
- **AND** if either operand is unavailable, no net-carb amount is shown; a reported zero is an available operand

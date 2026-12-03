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

### Requirement: Shared net carbohydrate semantics

Both clients SHALL agree on net carbs: subtract fiber and reported sugar alcohols only to the extent included in the source total carbohydrate. Unknown values SHALL NOT be treated as zero.

#### Scenario: Exact and incomplete inputs

- **WHEN** total carbs, fiber, and included sugar alcohols are known, or known not to be included
- **THEN** the displayed result deducts only the applicable amounts and distinguishes reported zero from unreported
- **AND** when sugar alcohol inclusion or amount is unresolved, a before-sugar-alcohols subtotal is labeled as such, not exact net carbs
- **AND** when carbs or fiber is unavailable, exact net carbs is unavailable

#### Scenario: Read net carbs alongside its components

- **WHEN** the user expands day or meal carbohydrate details
- **THEN** Net carbs follows Total carbs, Fiber, and Reported sugar alcohols on the same row on desktop and stays grouped with them on narrow screens
- **AND** the result uses each entry's source convention before summing, identifies any subtotal and its coverage, and labels any contribution that is still before sugar alcohols
- **AND** if no entry supports a result, the dashboard shows no number and names the unresolved inputs

## ADDED Requirements

### Requirement: Dark Target Line dashboard

The desktop dashboard SHALL compare logged calories and macros with their daily targets on one shared target line, show the meal log and a micronutrient coverage summary, and preserve links to existing actions and routes.

#### Scenario: Trace a meal

- **WHEN** the user selects a meal by pointer or keyboard
- **THEN** the dashboard shows the meal contribution and food portions, preserves full-day totals, and allows clearing the selection

#### Scenario: Coverage and missing values

- **WHEN** nutrients or targets are missing
- **THEN** the dashboard distinguishes absence from zero and shows report coverage separately from target progress

### Requirement: Shared net carbohydrate semantics

Both clients SHALL agree on net carbs: subtract fiber and reported sugar alcohols only to the extent included in the source total carbohydrate. Unknown values SHALL NOT be treated as zero.

#### Scenario: Exact and incomplete inputs

- **WHEN** total carbs, fiber, and included sugar alcohols are known, or known not to be included
- **THEN** the displayed result deducts only the applicable amounts and distinguishes reported zero from unreported
- **AND** when sugar alcohol inclusion or amount is unresolved, a before-sugar-alcohols subtotal is labeled as such, not exact net carbs
- **AND** when carbs or fiber is unavailable, exact net carbs is unavailable

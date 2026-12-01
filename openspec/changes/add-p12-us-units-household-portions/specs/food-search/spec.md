# food-search — P12 delta

## ADDED Requirements

### Requirement: Household portions are fetchable lazily, per food

The app SHALL expose a per-food portions query that answers from the local
`foods` cache when the `(source, sourceRef)` row exists, and otherwise makes at
most one detail request to the food's source, caches the result like a
selection, and returns the portions with `cached: false`. The live search
payload SHALL NOT carry portions, so a search never spends the source's request
budget on foods the owner does not open.

#### Scenario: the first expand costs one call, the second none

- **WHEN** portions are requested for an uncached USDA row and then requested again
- **THEN** the first answer reports `cached: false` after exactly one upstream detail request, and
  the second reports `cached: true` with no further request

#### Scenario: picking a portion after expanding is offline

- **WHEN** the owner picks a portion chip on a row whose portions were just fetched
- **THEN** the food is already cached, and selecting it makes no upstream request

### Requirement: Portions are honest — an empty answer is stated, never invented

When a food's source carries no household portion, the portions query SHALL
return an empty list, and the UI SHALL tell the owner that grams are the way
in. The app SHALL NOT synthesize a portion name or a "typical" gram weight.

#### Scenario: a generic meat with no household portion

- **WHEN** portions are requested for a food whose detail record has no
  `foodPortions` and no household serving
- **THEN** the answer is an empty list and the row offers no portion chip

### Requirement: Portions display in the owner's units with grams preserved

A portion SHALL be stored and transported as `{name, grams}`. Its display label
SHALL render the name and the exact grams, adding the US weight when the
display preference is `us` and the name does not already carry a kitchen unit:
`1 chop (5.3 oz · 151 g)`, `3 oz (85 g)`, or `1 chop (151 g)` in metric.

#### Scenario: a bare name gains its US weight

- **WHEN** a `{name: "1 chop", grams: 151}` portion renders with `us` selected
- **THEN** its label is `1 chop (5.3 oz · 151 g)`

#### Scenario: a source's own unit is not duplicated

- **WHEN** a `{name: "3 oz", grams: 85}` portion renders with `us` selected
- **THEN** its label is `3 oz (85 g)`

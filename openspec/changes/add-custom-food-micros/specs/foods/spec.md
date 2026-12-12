# foods specification (delta, add-custom-food-micros)

## ADDED Requirements

### Requirement: A custom food may carry a full nutrient vector

`foods.createCustom` SHALL accept an optional `micros` object in the `MicroVector` shape already used
by USDA and OFF rows, and SHALL store it verbatim on the `foods` row. When it is absent the row keeps
the current behaviour: the five core values and an empty vector.

#### Scenario: a custom food with micros

- **WHEN** a custom food is created with kcal, protein, carbs, fat and three micros
- **THEN** the `foods` row holds all three with their units
- **AND** a later `foods.searchLocal` returns the same values

#### Scenario: a custom food without micros

- **WHEN** one is created with the five core values only
- **THEN** the row is stored exactly as it is today

### Requirement: A logged custom food carries its micros into the diary

Logging a custom food SHALL store an entry snapshot containing the food's whole nutrient vector, so
the device contract's `totals.micros` is populated for that entry. The entry SHALL be food-backed
(`quantityKind: "grams"` or `"portion"`), not a quick add.

#### Scenario: dinner entry from a custom food

- **WHEN** a custom food with micros is logged to dinner
- **THEN** `device.days` returns that entry with the same micros
- **AND** the entry names the food and the portion used

### Requirement: Coach can create one over MCP

The MCP `create_custom_food` tool SHALL accept the same optional vector, and a food it creates SHALL
be indistinguishable from one created in the web UI.

#### Scenario: creating over MCP

- **WHEN** the tool is called with a micro vector
- **THEN** the stored row and any diary entry made from it carry those micros

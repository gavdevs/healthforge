# foods specification (delta, add-mcp-food-library-write)

## ADDED Requirements

### Requirement: A custom food may carry a stable reference

`foods.createCustom` SHALL accept an optional `clientRef` and store it as `sourceRef` on the `user`
row. Creating twice with the same `clientRef` SHALL update that row and return its existing id
instead of inserting a second food.

#### Scenario: the same vendor food is created once

- **WHEN** a custom food is created with `clientRef: "mobettahs:pulehu-chicken-4oz"` and then created
  again with the same ref and a corrected sodium value
- **THEN** both calls return the same `foodId`, exactly one `foods` row carries that ref, and the
  second call's sodium is what a later `foods.get` reports

#### Scenario: no ref keeps today's behaviour

- **WHEN** two custom foods are created with no `clientRef`
- **THEN** two distinct rows exist, as today

### Requirement: A custom food records its provenance and source

The custom-food input SHALL accept a `provenance` of `user` or `label` and an optional `sourceUrl`.
A `label` row SHALL require a non-empty `sourceUrl` and SHALL be refused without one. `foods.get` and
`searchLocal` SHALL return both fields.

#### Scenario: a vendor panel is cited

- **WHEN** a custom food is created with `provenance: "label"` and the vendor's nutrition-page URL
- **THEN** the stored row and every read of it carry that tier and URL

#### Scenario: an uncited label is refused

- **WHEN** `provenance: "label"` arrives without a `sourceUrl`
- **THEN** the call fails with a message naming the missing citation and writes nothing

#### Scenario: default provenance is unchanged

- **WHEN** a custom food is created with no provenance
- **THEN** the row is stored with provenance `user`, exactly as before this change

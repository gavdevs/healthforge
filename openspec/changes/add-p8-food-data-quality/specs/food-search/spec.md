# food-search — P8 delta

## ADDED Requirements

### Requirement: The recipe-mapping sheet searches the merged stack

The recipe-mapping sheet's per-line search and prefill pass SHALL use the diary's stack: local
FTS plus live sources, ranked `lab` above `label`, with cache-on-selection. A live prefill SHALL
stay an unpersisted suggestion until accepted, and every prefill SHALL remain overridable.

#### Scenario: a fresh install maps a recipe from live data

- **WHEN** the local store is empty, a mealforge recipe is imported, and its mapping sheet is
  opened for a typical line such as "canned diced tomatoes"
- **THEN** the line carries a prefill derived from the live sources (or an explicit "nothing
  found" state), and accepting that prefill caches the food with its per-100 g values and maps the
  line

#### Scenario: live selection is the diary's selection

- **WHEN** the owner picks a live result in a mapping row
- **THEN** the food is cached through cache-on-selection (one row per source + source reference,
  idempotent) and the row is mapped to that row's id, exactly as in the diary's search sheet

#### Scenario: mapping no longer requires a prior diary search

- **WHEN** an ingredient line's food has never been cached
- **THEN** the row still resolves it from the live sources instead of answering "nothing local"

### Requirement: FatSecret as an optional third live source

The app SHALL support FatSecret as a third live food source, enabled only when both
`FATSECRET_CLIENT_ID` and `FATSECRET_CLIENT_SECRET` are set. When enabled it SHALL report its own
source-tagged section with `label` provenance, and its rows SHALL carry per-100 g values where the
response provides them.

#### Scenario: three tagged sections with keys

- **WHEN** all three sources are configured and a text query is searched live
- **THEN** the response carries usda, off and fatsecret sections, each tagged with its source and
  each row carrying per-100 g values, provenance and an uncached/cached flag

#### Scenario: selection re-fetches the authoritative vector

- **WHEN** a FatSecret search result is selected
- **THEN** the app fetches that food's detail, caches the full available nutrient vector and
  portions, and a second selection returns the same row without a second detail call

#### Scenario: account gates are reported honestly

- **WHEN** the account's IP is not whitelisted, or a Basic-tier key is used for a Premier-scoped
  method
- **THEN** the source reports an unavailable reason naming the gate (IP whitelist; missing scope)
  and no error reaches the diary flow

### Requirement: Unset FatSecret keys leave the live surface unchanged

When either FatSecret key is unset the source SHALL be absent from the live search response rather
than reported as unavailable, and no FatSecret request SHALL be attempted.

#### Scenario: unset keys change nothing

- **WHEN** the FatSecret keys are unset and the same query is searched live
- **THEN** the response carries exactly the usda and off sections and no FatSecret request is
  attempted

### Requirement: Barcode lookup walks OFF then FatSecret

A barcode query SHALL resolve the local cache, then Open Food Facts' product lookup, and SHALL
consult FatSecret's barcode method only when OFF cannot answer.

#### Scenario: OFF answers first

- **WHEN** a configured instance looks up a barcode OFF knows
- **THEN** the result comes from OFF and no FatSecret barcode request is made

#### Scenario: chain falls through

- **WHEN** OFF reports no product (or is unavailable) and FatSecret is configured
- **THEN** the barcode is sent to FatSecret as GTIN-13 and any result is selectable and cached
  normally

### Requirement: Data-source attribution

The web app SHALL carry a visible credit block naming USDA FoodData Central, Open Food Facts and
fatsecret as its live food-data sources, noting FatSecret's required attribution and OFF's ODbL
terms.

#### Scenario: the credit is reachable in the app

- **WHEN** the owner opens the Data page
- **THEN** a "Data sources" block names all three sources and states that picked foods are cached
  locally

# food-search — P9 delta

## ADDED Requirements

### Requirement: FatSecret is the first source of truth

The live search SHALL attempt FatSecret first and return its section first whenever the
source is configured, followed by USDA FoodData Central and Open Food Facts as backups
(owner decision 2026-12-01: _"I think fat secret should be first source of truth and usda
and other api are backups essentially"_). With FatSecret keys unset, the live surface
SHALL remain exactly the two pre-P9 sections (`usda`, `off`) and SHALL make no FatSecret
request.

#### Scenario: sections come back in source order

- **WHEN** a text query is answered live with all three sources configured
- **THEN** the sections are returned in the order `fatsecret`, `usda`, `off`, each tagged
  with its own source and its own availability

#### Scenario: no keys, no third section

- **WHEN** FatSecret is not configured
- **THEN** the live surface is `usda`, `off`, and no FatSecret traffic is attempted

### Requirement: The merged list is ranked by source, then by nutrition

The merged live list SHALL sort by source rank (`fatsecret` 0, `usda` 1, `off` 2), then by
whether the row carries nutrient data (populated rows before empty ones), then by each
source's own relevance order. `provenance` SHALL remain a per-row badge and SHALL NOT be a
sort key. Rows from different sources SHALL NOT be deduplicated or merged.

#### Scenario: a FatSecret package outranks a USDA generic

- **WHEN** FatSecret (label) and USDA (lab) both answer a query
- **THEN** the FatSecret row appears above the USDA row, and both keep their badges

#### Scenario: an empty row never ranks above a populated one from the same source

- **WHEN** one source returns a row with nutrient values and a row with `nutrientCount: 0`
- **THEN** the populated row is listed first even if the empty row arrived first

### Requirement: A barcode resolves to one best food

A barcode lookup SHALL resolve to a single product, never a list: the local cache by
`foods.barcode` first (zero network), then FatSecret's barcode method with the code padded
to GTIN-13 (a 12-digit UPC-A becomes 13 digits), then Open Food Facts only when FatSecret
has no answer. No other source SHALL be added, a found product SHALL NOT be looked up
again on a later rung, and a product found on a live rung SHALL be cached immediately so
the next lookup of the same code answers from the cache.

#### Scenario: a cached product needs no network

- **WHEN** a barcode that is already cached is looked up again
- **THEN** the answer names the local cache as its source, returns the same food row, and
  makes no external request

#### Scenario: FatSecret answers first and OFF is never consulted

- **WHEN** FatSecret knows the barcode (with the `premier barcode` token scope)
- **THEN** the product comes from FatSecret with its per-100 g values and portions, is
  stored with its GTIN-13 in `foods.barcode`, and no Open Food Facts request is made

#### Scenario: FatSecret misses and OFF answers as the backup

- **WHEN** FatSecret reports no product and Open Food Facts knows the barcode
- **THEN** the product comes from OFF, is cached under the canonical GTIN-13, and the
  answer names OFF as its source

#### Scenario: a product with no nutrition is not an answer

- **WHEN** a rung answers with the product for the code but carries no nutrient values at
  all (a non-food item, an empty label, an `ml`-only record)
- **THEN** that product is not returned as `found`: the resolution continues to the next
  rung, and if no rung carries nutrition the answer is `found: false` with a note that
  names the product and offers a custom food

#### Scenario: a miss is an answer

- **WHEN** no source knows the barcode
- **THEN** the lookup answers `found: false` with a note offering a custom food and with
  the rungs it tried, in chain order, and no error is raised into the offer flow

### Requirement: Scanning is offered only where the browser can decode

The web search sheet SHALL offer a scan affordance only when the browser exposes both a
barcode decoder (`BarcodeDetector`) and a camera API, detected by capability rather than
user agent. Where the capabilities are absent the control SHALL be absent (with an
explanation of why typed entry is the fallback), never present but dead.

#### Scenario: Chromium can scan

- **WHEN** the sheet is opened in a browser with `BarcodeDetector` and a camera
- **THEN** a scan button is present, pressing it opens a camera preview, and a decoded
  retail code closes the preview and resolves the product

#### Scenario: Safari or Firefox degrades to typed entry

- **WHEN** the sheet is opened in a browser without `BarcodeDetector`
- **THEN** no scan button is rendered, the reason is stated, and typing the code into the
  field resolves it exactly as before

### Requirement: A scanned code and a typed code share one path

The scan affordance SHALL deliver a decoded code into the same search-field state a typed
barcode occupies, so both resolve through one procedure on the server and one branch in
the sheet. A barcode query SHALL NOT be fanned out to the three-source search list.

#### Scenario: the same lookup answers both

- **WHEN** a code arrives by scan and the same code is typed
- **THEN** both produce the identical barcode-lookup request and the identical
  single-product result (or the identical honest miss)

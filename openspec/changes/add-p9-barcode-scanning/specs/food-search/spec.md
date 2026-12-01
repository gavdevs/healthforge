# food-search — P9 delta

## ADDED Requirements

### Requirement: A barcode resolves to one best food

A barcode lookup SHALL resolve to a single product, never a list: the local cache
by `foods.barcode` first (zero network), then Open Food Facts, then FatSecret's
barcode method with the code padded to GTIN-13. No other source SHALL be added,
and a product found on a live rung SHALL be cached immediately so the next lookup
of the same code answers from the cache.

#### Scenario: a cached product needs no network

- **WHEN** a barcode that is already cached is looked up again
- **THEN** the answer names the local cache as its source, returns the same food
  row, and makes no external request

#### Scenario: OFF answers, and FatSecret is never consulted

- **WHEN** Open Food Facts knows the barcode
- **THEN** the product comes from OFF with its per-100 g values and portions, is
  stored with its GTIN-13 in `foods.barcode`, and no FatSecret barcode request is
  made

#### Scenario: OFF misses and FatSecret answers as GTIN-13

- **WHEN** OFF reports no product and FatSecret is configured
- **THEN** the code is sent as GTIN-13 (a UPC-A is padded), the returned product
  is cached under that canonical code, and the answer names FatSecret as its
  source

#### Scenario: a product with no nutrition is not an answer

- **WHEN** a rung answers with the product for the code but carries no nutrient
  values at all (a non-food item, an empty label)
- **THEN** that product is not returned as `found`: the resolution continues to
  the next rung, and if no rung carries nutrition the answer is `found: false`
  with a note that names the product and offers a custom food

#### Scenario: a miss is an answer

- **WHEN** no source knows the barcode
- **THEN** the lookup answers `found: false` with a note offering a custom food
  and with the rungs it tried, and no error is raised into the offer flow

### Requirement: Scanning is offered only where the browser can decode

The web search sheet SHALL offer a scan affordance only when the browser exposes
both a barcode decoder (`BarcodeDetector`) and a camera API, detected by
capability rather than user agent. Where the capabilities are absent the control
SHALL be absent (with an explanation of why typed entry is the fallback), never
present but dead.

#### Scenario: Chromium can scan

- **WHEN** the sheet is opened in a browser with `BarcodeDetector` and a camera
- **THEN** a scan button is present, pressing it opens a camera preview, and a
  decoded retail code closes the preview and resolves the product

#### Scenario: Safari or Firefox degrades to typed entry

- **WHEN** the sheet is opened in a browser without `BarcodeDetector`
- **THEN** no scan button is rendered, the reason is stated, and typing the code
  into the field resolves it exactly as before

### Requirement: A scanned code and a typed code share one path

The scan affordance SHALL deliver a decoded code into the same search-field state
a typed barcode occupies, so both resolve through one procedure on the server and
one branch in the sheet. A barcode query SHALL NOT be fanned out to the
three-source search list.

#### Scenario: the same lookup answers both

- **WHEN** a code arrives by scan and the same code is typed
- **THEN** both produce the identical barcode-lookup request and the identical
  single-product result (or the identical honest miss)

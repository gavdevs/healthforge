# food-search — P14 delta

## ADDED Requirements

### Requirement: A bundled search index answers before the network

The app SHALL ship a read-only, USDA-derived search catalog as a versioned
artifact under the data directory, verified against its committed manifest
(sha256 + byte size) at load. When present and verified, search SHALL return
bundled rows after cache/custom/recipe rows and before any network request for
foods the cache does not hold; each bundled row SHALL carry provenance `lab`,
normal USDA identity, its full per-100g vector with micros, and its sourced
household `portions` in the P12 `{name, grams}` shape. An absent, corrupt, or
stale artifact SHALL degrade to exactly the pre-P14 behavior with one honest
log line — the layer SHALL never crash the boot or block logging.

#### Scenario: airplane mode, fresh install, never-eaten food

- **WHEN** the network is unreachable, the cache is empty, and the owner
  searches "chicken breast"
- **THEN** bundled rows answer with zero network calls, each carrying portions
  and micros, in under 100 ms on laptop-class hardware

#### Scenario: artifact tampering degrades honestly

- **WHEN** the index file does not match its manifest sha256 at load
- **THEN** the server logs one line naming the mismatch, boots, live search
  runs, and no bundled row is ever served

#### Scenario: a bundled selection becomes an ordinary cached row

- **WHEN** the owner selects a bundled row
- **THEN** it is cached through the normal cache-on-selection path keyed by
  `(source, sourceRef)`, and re-selecting it never touches the artifact again

### Requirement: Bundled and live USDA rows of the same food collapse; cross-source rows never do

A merged search result SHALL list one row per food identity: a bundled USDA
row and a live USDA row carrying the same `sourceRef` SHALL appear once
(marked bundled, since it answers offline), preserving the P11 no-dedupe rule
across different sources — a FatSecret, OFF, or cache row with the same
product name is never merged into it and never hidden by it.

#### Scenario: one identity, two lanes

- **WHEN** live USDA returns the same fdcId a bundled row already showed
- **THEN** the list shows the row once, marked bundled, and the live fetch's
  source rank section order is otherwise unchanged

### Requirement: The barcode pack is a separate artifact and never answers text search

The GTIN pack (USDA Branded barcodes → name, brand, kcal per serving,
serving description) SHALL be a distinct artifact from the search catalog and
SHALL be reachable only from the barcode chain, never from text search — a
pack row cannot satisfy a text query and SHALL NOT be returned by any search
procedure.

#### Scenario: text search of an unbundled branded product

- **WHEN** the owner types a packaged product's name that exists only in the
  GTIN pack
- **THEN** text search returns no bundled row for it; resolving it still goes
  through the live merge

#### Scenario: the pack is one rung of the chain, not a lane

- **WHEN** a barcode is scanned or typed
- **THEN** the chain runs cache → GTIN pack → FatSecret → OFF, the pack rung
  answering only when the cache misses, and a pack answer still not ending
  the owner's option to continue to the live sources

### Requirement: A pack answer states what it is: kcal-only

A barcode answered by the pack SHALL be returned labeled as carrying name,
brand, and calories per serving only. Logging it SHALL use the quick-entry
path (kcal, no macro claims), the UI SHALL offer continuing to the live chain
for full macros, and the row SHALL NOT display zeros for nutrients the pack
does not carry — null is not a value.

#### Scenario: scan resolves only in the pack

- **WHEN** a scanned GTIN hits the pack and both live sources miss or are
  unreachable
- **THEN** the owner is offered an honest kcal-only quick entry with the "kcal
  only — no macro data" label, and a "fetch full macros" affordance that runs
  the live chain on demand

#### Scenario: the pack's kcal survives no better data arriving

- **WHEN** the owner logs the pack's kcal-only row and later the live chain
  resolves the same barcode to a full macro vector
- **THEN** the earlier diary entry is untouched (snapshot rule), and the cache
  holds the full row for future scans

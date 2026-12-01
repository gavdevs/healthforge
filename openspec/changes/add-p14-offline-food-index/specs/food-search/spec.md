# food-search — P14 delta

## ADDED Requirements

### Requirement: A bundled search index answers before the network

When a verified, USDA-derived search catalog artifact is present, search
SHALL return its rows after cache/custom/recipe rows and before any network
request, for foods the cache does not hold. Each bundled row SHALL carry
normal USDA identity, provenance `lab`, its full per-100g vector with micros,
and its sourced household `portions` in the P12 `{name, grams}` shape.

#### Scenario: airplane mode, fresh install, never-eaten food

- **WHEN** the network is unreachable, the cache is empty, and the owner
  searches "chicken breast"
- **THEN** bundled rows answer with zero network calls, each carrying portions
  and micros, in under 100 ms on laptop-class hardware

#### Scenario: a bundled selection becomes an ordinary cached row

- **WHEN** the owner selects a bundled row
- **THEN** it is cached through the normal cache-on-selection path keyed by
  `(source, sourceRef)`, and re-selecting it never touches the artifact again

### Requirement: Bundled artifacts are verified and degrade honestly

Each bundled artifact SHALL be verified against its committed manifest
(sha256 + byte size) at load. A missing file or digest mismatch SHALL
degrade to exactly the pre-P14 behavior with one honest log line — the layer
SHALL never crash the boot or block logging. A **verified artifact serves
regardless of age**; each artifact's build date and dataset versions SHALL
be surfaced on the Data page so staleness is visible.

#### Scenario: artifact tampering degrades honestly

- **WHEN** the index file does not match its manifest sha256 at load
- **THEN** the server logs one line naming the mismatch, boots, live search
  runs, and no bundled row is ever served

#### Scenario: a verified artifact keeps serving when old

- **WHEN** the loaded index verifies against its manifest but was built three
  months ago
- **THEN** bundled rows serve as normal, and the Data page shows the artifact's
  build date and USDA dataset versions

### Requirement: A scheduled workflow keeps the index fresh

A scheduled GitHub Actions workflow SHALL rebuild both artifacts from current
USDA downloads and publish them, with a rebuilt manifest, as rolling release
assets; an update script SHALL fetch those assets on the host at deploy (or
on demand), verify digests against the manifest, and atomically swap them
into the packs directory. CI test jobs SHALL NOT download USDA data — the
scheduled workflow is the only place artifact builds happen.

#### Scenario: the weekly rebuild publishes fresh artifacts

- **WHEN** the scheduled workflow runs while USDA published new dataset
  versions since the last release
- **THEN** the release assets carry the new dataset versions in the manifest,
  and a host running the update script swaps to them without a manual edit

#### Scenario: a fresh install gets the current release

- **WHEN** the deploy pulls packs for the first time
- **THEN** update-packs fetches the current release, verifies every digest,
  and refuses the swap if any file fails — leaving any previous pack intact

### Requirement: Bundled and live USDA rows of the same food collapse; cross-source rows never do

A merged search result SHALL list one row per food identity: a bundled USDA
row and a live USDA row carrying the same `sourceRef` SHALL appear once,
marked bundled (it answers offline) — while a FatSecret, OFF, or cache row of
the same product is never merged into it and never hidden by it (the P11
no-dedupe rule).

#### Scenario: one identity, two lanes

- **WHEN** live USDA returns the same fdcId a bundled row already showed
- **THEN** the list shows the row once, marked bundled, and the live source
  rank section order is otherwise unchanged

### Requirement: The barcode pack is a separate artifact and never answers text search

The GTIN pack (USDA Branded barcodes → name, brand, kcal per serving, serving
description) SHALL be a distinct artifact from the search catalog, reachable
only from the barcode chain: cache → pack → FatSecret → OFF. No search
procedure SHALL return pack rows.

#### Scenario: text search of an unbundled branded product

- **WHEN** the owner types a packaged product's name that exists only in the
  GTIN pack
- **THEN** text search returns no bundled row for it; resolving it still goes
  through the live merge

#### Scenario: the pack is one rung of the chain, not a lane

- **WHEN** a barcode is scanned or typed
- **THEN** the chain runs cache → pack → FatSecret → OFF, the pack rung
  answering only when the cache misses, and a pack answer never removes the
  owner's option to continue to the live sources

### Requirement: A pack answer states what it is: kcal-only

A barcode answered by the pack SHALL be labeled as carrying name, brand, and
calories per serving only — never zeros for nutrients the pack does not carry
(null is not a value). Logging it SHALL use the quick-entry path, and the UI
SHALL offer continuing to the live chain for full macros.

#### Scenario: scan resolves only in the pack

- **WHEN** a scanned GTIN hits the pack and both live sources miss or are
  unreachable
- **THEN** the owner is offered an honest kcal-only quick entry labeled
  "kcal only — no macro data", and a "fetch full macros" affordance that runs
  the live chain on demand

#### Scenario: the pack's kcal survives no better data arriving

- **WHEN** the owner logs the pack's kcal-only row and later the live chain
  resolves the same barcode to a full macro vector
- **THEN** the earlier diary entry is untouched (snapshot rule), and the cache
  holds the full row for future scans

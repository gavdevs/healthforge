# food-search Specification

## Purpose

Finding a food to log: cache-first FTS5 search over everything ever picked, live USDA FoodData Central + Open Food Facts results merged after, and cache-on-selection so the everyday stuff becomes one tap forever. A down or absent API never blocks logging what is already local.

## Requirements

### Requirement: Cache-first local food search

The app SHALL answer food search queries from local data first: an exact barcode match,
then SQLite FTS5 (unicode61 tokenizer, per-token prefix queries) over the `foods` table's
name, brand, and search text. Results SHALL rank `lab` provenance above `label` above
`user`, and relevance within each tier, and SHALL expose each row's provenance,
`nutrientCount`, and brand/barcode. Local search SHALL make zero external network calls.

#### Scenario: instant repeat search

- **WHEN** a food that was previously selected (cached) is searched again
- **THEN** results return from the FTS5 index and the external-call log shows zero new
  external requests for that query

#### Scenario: prefix search

- **WHEN** the query is a word prefix such as "chick"
- **THEN** foods whose name starts with that prefix match

#### Scenario: typo tolerance

- **WHEN** the prefix search returns no results and the query is trigram-eligible
- **THEN** the trigram index plus a bounded edit-distance filter still return the intended
  food for single-typo queries such as "chikcen"

### Requirement: Live search merged after local results

The app SHALL offer live results from USDA FoodData Central (generic foods; enabled only
when `USDA_API_KEY` is set) and Open Food Facts (branded products; no key) in addition to
local results, with the live query debounced client-side. Each source SHALL use its own
~3 s timeout and degrade to an unavailable flag on failure — a down or slow API SHALL NOT
block or break logging from local data.

#### Scenario: barcode resolves to a loggable food

- **WHEN** an 8–14 digit barcode is entered (search field or barcode field)
- **THEN** the local cache is checked first and Open Food Facts product lookup answers
  otherwise, producing a loggable food

#### Scenario: OFF search degradation

- **WHEN** an OFF search endpoint answers 503 or times out
- **THEN** the client falls back to its alternate search endpoint once and otherwise
  reports the source unavailable without throwing into the diary flow

### Requirement: Cache-on-selection with full nutrient vector

Selecting any live search result SHALL write the food to `foods` with its source reference,
provenance, a `nutrientCount`, its full available nutrient vector (USDA detail; OFF label
nutriments), and any known portions. Re-selection SHALL be idempotent — the cached row is
returned, not a duplicate.

#### Scenario: select then re-select

- **WHEN** the same USDA or OFF result is selected twice
- **THEN** one `foods` row exists with the source's reference recorded and the second
  selection returns the same row without a second detail fetch

#### Scenario: USDA detail depth

- **WHEN** a Foundation/SR Legacy/FNDDS food is selected
- **THEN** the cached row carries the full micronutrient vector from the detail response
  and a lab provenance badge

### Requirement: USDA DNS-over-HTTPS fallback

When the OS resolver cannot resolve the USDA API host, the USDA client SHALL resolve it
via DNS-over-HTTPS and cache the address per-process with a TTL, connecting by address
while TLS identity stays the API hostname. An env-pinnable base-URL override SHALL be
honored, and live USDA tests SHALL skip gracefully when the host is unresolvable and no
override is configured.

#### Scenario: unresolvable host at runtime

- **WHEN** the OS resolver returns no address for `api.nal.usda.gov` and no
  `USDA_API_BASE` is set
- **THEN** the client resolves the host over DoH and the search/detail request succeeds on
  the retry-by-address path

### Requirement: External call logging

Every external USDA/OFF request attempt SHALL be recorded in an in-process request log
(source, URL, status, duration) exposed over tRPC, so cache-first behavior is verifiable.

#### Scenario: offline resilience

- **WHEN** both external APIs are unreachable in a test environment
- **THEN** cached and custom foods still search, select from cache, and log, and the live
  sources report unavailable rather than erroring

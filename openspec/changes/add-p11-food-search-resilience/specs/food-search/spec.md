# food-search — P11 delta

## ADDED Requirements

### Requirement: A failing source falls back to the local cache on select

When a live detail fetch fails (429, timeout, 5xx, DNS), cache-on-selection SHALL resolve the
requested `(source, sourceRef)` from the local `foods` cache if that row exists, and SHALL fail
only when the food is genuinely uncached. The failure message SHALL state that the food was absent
from the cache and why the source could not answer.

#### Scenario: cached food under a rate-limited source

- **WHEN** a USDA food was cached earlier and USDA now answers `HTTP 429`
- **THEN** selecting that food returns the cached row with no error and no new upstream call

#### Scenario: uncached food under a failing source

- **WHEN** an uncached USDA food is selected while USDA answers `HTTP 429`
- **THEN** the request fails with a message naming both the missing cache row and the rate limit,
  not a generic upstream error

### Requirement: A failing source keeps its cached rows in search

When a live source fails, the live search response SHALL still carry that source's section, filled
from the local FTS index and marked `cached: true`, together with the source's unavailable reason.
The rows SHALL remain selectable.

#### Scenario: rate-limited USDA does not empty the list

- **WHEN** USDA is rate-limited and a query matches a previously cached USDA food
- **THEN** the usda section reports `available: false` with its reason and contains the cached row
  flagged `cached: true`

### Requirement: Rate limits are reported honestly and never retried

The app SHALL detect a rate limit (HTTP 429 or an upstream error code such as
`OVER_RATE_LIMIT`) and explain it in terms of the key tier — the free `DEMO_KEY` allows 30
requests/hour and 50/day; a data.gov key allows 1,000/hour. A 429 SHALL NOT be retried within the
same request, and the source SHALL NOT be silently hidden.

#### Scenario: the message teaches the tier

- **WHEN** USDA answers `HTTP 429 {"error":{"code":"OVER_RATE_LIMIT"}}`
- **THEN** the unavailable reason names the rate limit and mentions the DEMO_KEY and data.gov tier
  limits

> **Superseded 2026-12-01 by P9** (`add-p9-barcode-scanning`): the owner set the source order to
> FatSecret first, USDA and OFF as backups. The "never merged across sources" rule below stands;
> the ordering it describes does not. The live ordering now in force is in
> `docs/sources-and-weighting.md` and the P9 delta.

### Requirement: Merged results are ordered by provenance, never merged across sources

The merged live list SHALL order rows by provenance tier (`lab` → `label` → `recipe` → `user`),
then by source quality within a tier (USDA, then FatSecret, then Open Food Facts), then by each
source's own relevance order. Every row SHALL keep its source badge. Rows from different sources
SHALL NOT be deduplicated or merged, even when their names and brands match.

#### Scenario: lab outranks a branded label

- **WHEN** a query is answered by USDA (lab) and FatSecret (label)
- **THEN** the USDA row appears above the FatSecret row and both carry their source badges

#### Scenario: same-name collision stays two rows

- **WHEN** USDA and FatSecret both return "chicken breast"
- **THEN** both rows are shown, ranked, and the user picks one

### Requirement: A failed select may offer a cached alternative from another source

After a select fails, the app MAY look up cached foods with the exact same name and brand from a
different source and SHALL present them as explicit, user-chosen alternatives. It SHALL NOT
substitute one automatically, and matching SHALL be exact (case-insensitive), never fuzzy.

#### Scenario: the alternative is offered, not chosen

- **WHEN** a USDA select fails and the cache holds the same name+brand from FatSecret
- **THEN** the FatSecret row is offered as a tappable alternative and nothing is mapped until the
  user taps it

### Requirement: Barcode resolution remains a single-product chain

> **Superseded 2026-12-01 by P9** (`add-p9-barcode-scanning`): FatSecret is now the first hop and
> Open Food Facts the backup. "Single-product chain, no interleaving, no duplicate rows" stands.

A barcode SHALL continue to resolve as a single-product chain with no interleaving and no
duplicate rows.

#### Scenario: one product, one row

- **WHEN** a barcode is searched
- **THEN** at most one result row is produced per answering source

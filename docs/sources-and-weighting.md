# Food sources and weighting

Decisions recorded 2026-12-01 (P11, revised the same day by P9): **which source
wins when several answer the same search, and which one is asked first for a
barcode?**

## Who is first: FatSecret, then USDA, then OFF

The owner's decision (2026-12-01, verbatim): _"I think fat secret should be
first source of truth and usda and other api are backups essentially."_ That
supersedes the earlier USDA-first default.

| Source              | Rank | Tier stamped on rows           | Why                                                                                                                                                                                                     |
| ------------------- | ---- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **FatSecret**       | 1    | `label`                        | The first source of truth: curated, verified US packaged + generic records, 19 nutrient fields, per-serving and metric grams. Premier dataset, unlimited calls. Attribution required (credited in-app). |
| **USDA FDC**        | 2    | `lab` generic, `label` branded | The backup: lab-analysed values for generic foods, label values for USDA-branded foods. Public domain, no attribution burden. 30/hr on `DEMO_KEY`.                                                      |
| **Open Food Facts** | 3    | `label` (crowdsourced)         | The last backup: volunteer-entered package labels. Best for odd packaging, least trustworthy values of the three — so it ranks below both.                                                              |
| **user / recipe**   | —    | `user`, `recipe`               | The owner's own entries. Trusted for _his_ food, but never used to overwrite a sourced record.                                                                                                          |

## Display rules

- **Merge the sections, rank by source.** The API returns sections in that order
  (`fatsecret`, `usda`, `off`) and the merged list sorts by source rank first —
  `fatsecret 0, usda 1, off 2` — so the package the owner actually buys is not
  buried under a USDA generic.
- **Then rows that carry nutrition before empty ones.** A row with real macros
  must never sit below an empty row. USDA-branded rows are frequently
  nutrient-empty (a name, a brand and no numbers) and an empty row cannot be
  logged — that is exactly what this tiebreaker is for.
- **Then the API's own relevance order.** Within one source, the provider's own
  ranking stands.
- **Provenance is a badge, not the sort.** Every row keeps its `lab` / `label` /
  `user` badge and its source badge (`USDA`, `FatSecret`, `OFF`). The badge is
  the transparency; the source rank is the order. `lab` no longer outranks a
  FatSecret `label` row — that was the P11 default, and it pushed the owner's
  actual packages below lab generics.
- **Honest caveat, kept:** USDA still owns lab-measured _generic_ foods ("chicken
  breast, raw" is better data than any branded entry), and it stays the right
  offline/fast fallback once a bundled index exists. It is the backup, not the
  first source.
- **Never merge two sources into one row (no dedupe by name).** The same
  product can legitimately differ between databases, and silently choosing one
  destroys the audit trail the per-100 g snapshot depends on.
- **Same-name collision:** both rows are shown, ranked; the user picks. This is
  the manual-mapping stance applied to search — the no-auto-matching fence.

## The offline layer (P14, owner decision 2026-12-02)

FatSecret cannot be bundled: it is a keyed, per-IP-whitelisted API and its data
may not be redistributed. "FatSecret first" is therefore a _live_ rule. The
offline and fast path is now built: two USDA-derived, digest-verified artifacts
that answer before any network request. FatSecret remains the live primary.

| Artifact               | Contents                                                                                                              | Answers                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `food-index.sqlite.gz` | Foundation + SR Legacy + FNDDS generic foods: per-100 g core + micros, sourced `{name, grams}` portions, trigram FTS5 | text search, offline/first keystroke |
| `usda-gtins.sqlite.gz` | Branded GTIN → name, brand, kcal per serving, serving description — nothing else                                      | the barcode chain only               |

- **Search order gains one layer.** Cached + custom + recipe rows stay first;
  bundled catalog rows answer next (provenance `lab`, source `usda`, badged
  "bundled — on-device"); the live merge still runs. A live USDA row with the
  same `fdcId` collapses into the bundled row (same identity); cross-source
  rows never merge — the P11 no-dedupe rule is untouched.
- **The pack is one rung, not a lane.** Barcode resolution: cache → GTIN pack →
  FatSecret → OFF. A pack answer is explicit and honest — "kcal only — no macro
  data" — loggable as a quick entry, with "fetch full macros" continuing the
  live chain. Text search never returns pack rows.
- **Verification at load.** Each artifact is checked against the committed
  `pack-manifest.json` (sha256 + byte size). A missing or corrupt file logs one
  line and the layer is off; live search is unchanged. A verified artifact
  serves regardless of age — the Data page shows its build date and dataset
  versions, so staleness is visible.
- **Freshness is scheduled.** `.github/workflows/food-index.yml` rebuilds both
  artifacts weekly from current USDA downloads and publishes them, with a
  rebuilt manifest, as rolling release assets tagged `food-index`.
  `scripts/update-packs.ts` verifies and atomically swaps them under
  `./data/packs/` on the host at deploy. CI test jobs never download USDA data;
  the suite builds a tiny fixture artifact with the same script.

Nothing here changes the cache-first behaviour: anything ever picked is served
from the local FTS index with zero network.

## The one exception — barcode

A barcode identifies a single product, so the resolution is **one best food**,
never a list: the local cache first (`foods.barcode`, zero network), then
**FatSecret** (`food.find-by-id/v3`, code padded to GTIN-13 so a 12-digit UPC-A
and a 13-digit EAN agree; the response carries the food's `servings`, so the
serving vector arrives in one call — no second lookup), then **Open Food Facts**
only when FatSecret has no answer. No interleaving, no duplicate rows, no third
source. A miss is an answer — the UI offers a custom food rather than an error.

OFF-first was the old rule, and it existed for exactly one reason: FatSecret's
barcode rung needed Premier. Premier Free was granted 2026-12-01 and the token
now carries the `barcode` scope, so that reason is gone — and FatSecret's US
packaged-food coverage makes it the better first hop.

The same procedure backs the web scan button, typed barcode entry, the
`foods.lookupBarcode` route and the MCP `lookup_barcode` tool.

A rung only answers when it has nutrition: OFF carries non-food barcodes (a
shower gel has a code and an empty `nutriments` block), and FatSecret carries
`ml`-only records with no gram basis. Such a row is skipped rather than returned
— the chain continues to the next rung, and if nothing carries nutrition the
answer is an honest miss that names the product it saw and offers a custom food.
A product with no numbers cannot be logged, so it is not a found product.

## Resilience (P11)

A source that is rate-limited (USDA `HTTP 429 OVER_RATE_LIMIT`) or otherwise
down does not disappear:

- its cached rows still appear in the merged list, marked cached, and selecting
  them resolves from the local cache;
- selecting an **uncached** row from the down source fails with an honest
  message naming the rate limit and the key tier (`DEMO_KEY` = 30 req/hour +
  50/day; a data.gov key = 1,000/hour);
- if the cache holds the same name+brand from another source, it is offered as
  an explicit alternative the user taps — never an automatic substitution;
- 429s are never retried in a loop: the quota is already spent, and retrying
  only burns it further.

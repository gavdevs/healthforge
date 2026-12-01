# Food sources and weighting

Decision recorded 2026-12-01 (P11), answering the owner's question: **which
source wins when several answer the same search?**

The rule: **order by data quality, not by which API answers first.** Within one
result list, rows sort by provenance tier:

`lab` → `label` → `recipe` → `user`

| Source              | Tier                   | Why                                                                                                                                                          |
| ------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **USDA FDC**        | `lab` (highest)        | Lab-analysed values for generic foods (Foundation / SR Legacy / FNDDS) and label values for branded foods. Public domain, no attribution burden.             |
| **FatSecret**       | `label`                | Curated, verified branded + generic records; 19 nutrient fields, per-serving + metric grams. Attribution required (already credited in-app).                 |
| **Open Food Facts** | `label` (crowdsourced) | Volunteer-entered package labels. Best for barcodes and odd packaging, least trustworthy values of the three — so it ranks below FatSecret on equal footing. |
| **user / recipe**   | lowest                 | Your own entries. Trusted for _your_ food, but never used to overwrite a sourced record.                                                                     |

## Display rules

- **Merge the sections, interleave by tier.** USDA lab results for
  "chicken breast" sit above FatSecret branded results for the same query,
  even if the branded one is what you actually buy. Within a tier, source
  quality decides (USDA > FatSecret > OFF); within a source, the API's own
  relevance order stands.
- **Every row keeps its source badge** (`USDA`, `FatSecret`, `OFF`). The badge
  is the transparency; the tier is only the default order.
- **Never merge two sources into one row (no dedupe by name).** The same
  product can legitimately differ between databases, and silently choosing one
  destroys the audit trail the per-100 g snapshot depends on.
- **Same-name collision:** both rows are shown, ranked; the user picks. This is
  the manual-mapping stance applied to search — the no-auto-matching fence.

## The one exception — barcode

A barcode identifies a single product, so the resolution is **one best food**,
never a list: the local cache first (`foods.barcode`, zero network), then
**OFF → FatSecret GTIN-13** (FatSecret only when OFF has no answer; UPC-A is
padded to GTIN-13 so both sources agree on the code). No interleaving, no
duplicate rows, no third source. A miss is an answer — the UI offers a custom
food rather than an error.

Since P9 the FatSecret rung is live (Premier Free granted 2026-12-01, barcode
scope on the token), so a product OFF does not know can still resolve. The same
procedure backs the web scan button, typed barcode entry, the `foods.lookupBarcode`
route and the MCP `lookup_barcode` tool.

A rung only answers when it has nutrition: OFF carries non-food barcodes (a
shower gel has a code and an empty `nutriments` block), and such a row is skipped
rather than returned — the chain continues, and if nothing carries nutrition the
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

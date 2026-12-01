# Open Food Facts — search outage, diagnosed and parked (2026-11-30)

**Status: documented, deliberately not patched.** OFF's _search_ endpoints are
globally degraded; its _product_ (barcode) endpoints are fine. HealthForge's
existing host × endpoint chain plus the per-source `available: false` flag
already does the right thing, so the only action this note records is "stop
re-diagnosing it".

## What was observed

Recorded from two independent egress points on 2026-11-30 (the owner's home
egress and a Mullvad exit — i.e. not IP-shaped, no per-IP throttling story), and
re-confirmed first-hand while writing this note from the dev box
(`209.147.110.110`, home ISP egress):

| Endpoint                                                      | Result (2026-11-30)     |
| ------------------------------------------------------------- | ----------------------- |
| `us.openfoodfacts.org/api/v2/search?search_terms=…`           | **HTTP 503** in ~0.75 s |
| `world.openfoodfacts.org/api/v2/search?search_terms=…`        | **HTTP 503** in ~0.61 s |
| `world.openfoodfacts.org/cgi/search.pl?search_terms=…&json=1` | **HTTP 503** in ~0.51 s |
| `world.openfoodfacts.org/` (front page)                       | HTTP 200 in ~1.35 s     |
| `world.openfoodfacts.org/api/v3/product/3017620422003.json`   | **HTTP 200** in ~0.46 s |
| `world.openfoodfacts.org/api/v2/product/3017620422003.json`   | **HTTP 200** in ~0.82 s |

The front page answering 200 while every search rung 503s rules out "the whole
site is down" and "our token/UA is banned"; the same result from a second,
unrelated exit rules out "our IP is blocked".

## Why this is expected, not a bug to chase

OFF documents search as a best-effort service: roughly ten searches per minute
per client, with heavy users pushed toward their data dumps instead of the live
API. Their search back end (Elasticsearch-backed) has long stretches of 503s
under load, and a maintenance window or capacity squeeze shows exactly this
shape: product-by-barcode reads (cheap, cached, static) work, search (expensive,
live) does not.

## What the code already does

`apps/api/src/features/foodapi/off.ts` walks a host × endpoint chain — the
country host then `world`, `api/v2/search` then the legacy `cgi/search.pl` — one
attempt per rung, so "the next rung IS the retry". When every rung fails, the
live merge reports that source as `available: false` with the last reason, and
the diary, mapping sheet, customs, recipes, and cached foods keep working. The
barcode lane is unaffected because it uses the product endpoints.

## Deliberately out of scope

- No OFF data dumps or nightly sync — that is parked with the LP3 offline-subset
  phase (a dump is ODbL share-alike territory, and there is no offline client
  yet).
- No retry storms, no alternate mirrors, no scraping the website.
- Do not "fix" the 503s by pointing at unofficial mirrors.

If OFF search comes back, the merge picks it up with no code change. If it stays
degraded for good, FatSecret (P8) and USDA already cover the same lane.

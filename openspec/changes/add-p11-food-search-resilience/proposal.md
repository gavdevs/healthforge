# Proposal: add-p11-food-search-resilience

## Why

The owner's live report on 2026-12-01: "selecting an item from the list when
importing a recipe is broken" and "USDA actually is broken". USDA was not
broken — it was **rate-limited**, `HTTP 429 {"error":{"code":"OVER_RATE_LIMIT"}}`,
because the deployment runs the free `DEMO_KEY` tier (30 requests/hour, 50/day)
and the budget was spent.

Two defects turned that upstream state into a broken app:

1. **`selectFood` failed closed on a source error.** It checked the cache by
   `(source, sourceRef)`, then called the live detail endpoint, and threw a bare
   `BAD_GATEWAY` when the source was unavailable — even when the row had been
   cached earlier. A USDA row in the recipe-mapping sheet could not be picked.
2. **`searchLive` dropped a failing source's section entirely.** A 429 removed
   every USDA row from the merged list, hiding cached USDA foods that were
   perfectly selectable. Production held no USDA rows to fall back on because
   every earlier select had died on the 429 before caching.

It also left a design question the owner asked: when several sources answer,
which do you show first? Answered here as a recorded decision — order by data
quality (provenance tier), not by which API responded first.

## What Changes

- **Cache fallback on select.** A live detail failure first re-checks the cache;
  if the `(source, sourceRef)` row exists it is returned. Only a genuinely
  uncached food fails, with an honest message ("usda food 2759004 is not cached
  locally and USDA FDC is unavailable right now…").
- **Cached rows survive a failing source in search.** `searchLive` fills a
  failing source's section from the local FTS index, marks those rows
  `cached: true`, and keeps the section — the source is still reported
  unavailable, with the reason.
- **Rate-limit awareness.** HTTP 429 / upstream `OVER_RATE_LIMIT` is detected
  and explained as a key-tier fact (`DEMO_KEY` 30/hour + 50/day; data.gov key
  1,000/hour). 429 is never retried (unchanged: `RETRY_STATUS = {503}`), and the
  select path answers `TOO_MANY_REQUESTS` rather than a generic 502.
- **Provenance-ordered merged list.** Rows are ordered `lab` → `label` →
  `recipe` → `user`, then by source quality (USDA > FatSecret > OFF within a
  tier), then by the source's own relevance order. Every row keeps its source
  badge. No cross-source dedupe.
- **Explicit cross-source suggestion.** After a failed select, exact
  name+brand matches already cached from another source are offered as tappable
  alternatives — never substituted automatically.
- **Docs:** `.env.example` and `docs/deploy-isengard.md` document the USDA key
  tiers; `docs/sources-and-weighting.md` records the weighting decision.

## Out of scope

Fuzzy/alias matching, cross-source row merging, automatic retries of 429,
client-side caching beyond the existing local `foods` cache, and new sources.

## Impact

- **Code:** `features/foodapi/{types,http,usda,availability}.ts` (structured
  failure: status + upstream code, one honest-message helper);
  `features/foods/{service,router}.ts` (cache fallback, cached-row surfacing,
  `cachedAlternatives`); `apps/web/src/lib/rankLive.ts` + the search sheet,
  mapping sheet and food rows (tier ordering, badges, cached markers,
  alternatives).
- **Specs:** `food-search` gains resilience and provenance-ordering
  requirements.
- **Data:** no schema change.
- **Tests:** fixture/mock-server suite in API (cache fallback, cached-row
  surfacing, rate-limit message, no retry, alternatives) and a `rankLive` unit
  suite in web. CI makes no live calls.

# Tasks: add-p11-food-search-resilience

P11 — verified against the board card's seven acceptance criteria
(`t_92586aed`). Fixture-driven; CI makes no live calls.

## 1. Structured failures + honest rate-limit messages

- [x] `foodapi/types.ts`: `SourceFailure` (`reason`, `status`, `code`) on the
      failure arm of `SourceOutcome`.
- [x] `foodapi/http.ts`: failure outcomes carry the upstream error code parsed
      from a JSON error body (`error.code`, `errors[0].code`); 429 still not in
      `RETRY_STATUS` (only 503 retries).
- [x] `foodapi/usda.ts`: passes `status`/`code` through from the transport.
- [x] `foodapi/availability.ts`: `isRateLimit`, `rateLimitMessage`,
      `describeUnavailable` — USDA 429 names DEMO_KEY (30/hr, 50/day) and the
      data.gov key (1,000/hr).

## 2. Cache fallback on select (AC1, AC3)

- [x] `features/foods/service.ts` `selectFood`: on a live failure, re-check the
      cache by `(source, sourceRef)` and return it; otherwise throw with the
      uncached-and-unavailable message (`TOO_MANY_REQUESTS` on a rate limit,
      `BAD_GATEWAY` otherwise).
- [x] Test: cached USDA select under a 429 succeeds with zero new calls; an
      uncached USDA select under a 429 fails with the tier message.

## 3. Cached rows survive a failing source in search (AC2, AC6)

- [x] `searchLive`: a failed section is filled from the local FTS index, rows
      marked `cached: true`, section still `available: false` with the honest
      reason. One upstream attempt per source per query.
- [x] Test: with USDA 429ing, `searchLive` returns a usda section whose cached
      row is present and selectable.

## 4. Provenance ordering + badges (AC4)

- [x] `apps/web/src/lib/rankLive.ts`: tier (`lab` → `label` → `recipe` →
      `user`), then source quality (USDA > FatSecret > OFF), then each source's
      own order; no cross-source dedupe; a failing source's cached rows kept.
- [x] `FoodSearchSheet` / `FoodRows`: one merged tier-ordered list, per-row
      source badge, cached marker; unavailable note retained.
- [x] `recipes.tsx` mapping sheet uses the same ranking.
- [x] Test: `rankLive.test.ts` covers tier order, source tie-break, no-dedupe
      collision, failing-source cached rows.

## 5. Explicit cross-source suggestion (AC4d, optional deliverable)

- [x] `service.cachedAlternatives` + `foods.cachedAlternatives` tRPC query:
      exact case-insensitive name+brand, another source only, max 3.
- [x] Search sheet and mapping sheet render the alternatives as tappable
      buttons after a failed select — no automatic substitution.
- [x] Test: exact name+brand alternative is found and the same source is
      excluded.

## 6. Barcode chain unchanged (AC5)

- [x] No change to the OFF→FatSecret chain; the P8 suite still proves the
      OFF-hit and OFF-miss cases, and the P11 suite checks one row per answering
      source with no duplicates.

## 7. Ops + docs

- [x] `.env.example`: USDA key tiers documented (DEMO_KEY 30/hr + 50/day;
      data.gov 1,000/hr).
- [x] `docs/deploy-isengard.md`: key-tier note and the cache-fallback behaviour.
- [x] `docs/sources-and-weighting.md`: the recorded weighting decision.

## Verification

- [x] `nx run-many --target=test --projects=@healthforge/shared,@healthforge/api,@healthforge/web --skip-nx-cache`
      — all green; API 19 files / 130 passed + 3 skipped; web 8 files / 26
      passed. (The repo-wide `pnpm test` also picks up the untracked
      `apps/light-phone` checkout, whose gradle target needs java; unrelated to
      this change and left untouched.)
- [x] `tsc --noEmit` on `apps/api` and `apps/web`
- [x] `pnpm lint` — biome clean (warnings only, no errors)
- [x] `pnpm spec:validate` — 13 passed, 0 failed (`--strict`)

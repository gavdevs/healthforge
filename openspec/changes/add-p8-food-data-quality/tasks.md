# Tasks: add-p8-food-data-quality

P8 — verified by execution against the board card's six acceptance criteria
(`t_86223aef`). AC2/AC4 were amended by the operator: the FatSecret lane is
verified with fixture/stub tests and a recorded live probe, never a live call in
CI, because the account's IP whitelist is an owner-side console action.

## 1. The fresh-install mapping gap (AC1)

- [x] `apps/web/src/routes/recipes.tsx`: the per-line search now runs
      `foods.searchLocal` ∪ `foods.searchLive` (debounced, ranked `lab` > `label`),
      and picking a live row calls `foods.select` (cache-on-select) before
      mapping the id — the diary's exact path. The prefill pass falls through to
      the live stack when local FTS is empty, holding the hit as an unpersisted
      `liveSuggestion` until the owner taps it; grams guesses and overrides are
      unchanged.
- [x] The sheet's copy and tags name the live sources; the "nothing local" dead
      end is replaced by the merged search.
- [x] Test: `apps/web/src/routes/-recipes.mapping.test.tsx` gains the fresh-install
      case — empty local store, a FatSecret-shaped live section, prefill present
      with its source tag, tap → `select({source:'fatsecret', sourceRef:'34121'})`
      → row mapped, grams guess intact (jsdom, mocked tRPC at the client module).

## 2. FatSecret adapter + wiring (AC2)

- [x] `apps/api/src/features/foodapi/fatsecret.ts`: OAuth 2.0 client-credentials
      token (cached per process, refreshed before expiry, one 401 retry), v1 food
      search (the only version Basic allows), `food.get` detail, GTIN-13 barcode
      lookup, per-serving → per-100 g rescaling, `food_description` preview
      parsing, canonical micro mapping, `{error:{code,message}}`-in-HTTP-200
      envelopes (14 scope, 21 IP whitelist, 101 unresolved), and the HTML
      "Platform Error" page sniffed before any JSON parse.
- [x] `index.ts` config: `FATSECRET_CLIENT_ID` (alias `FATSECRET_CLIENT_KEY`) +
      `FATSECRET_CLIENT_SECRET`, both empty = source absent; `foods.select`,
      `foods.searchLive` (only when `fatsecretEnabled`) and the tRPC/MCP source
      enums widened; request log source `fatsecret`.
- [x] Live probe recorded (not in CI): token endpoint 200; `/rest/foods/search/v1`
      200; v2+ → error 14 premier; barcode + `/rest/server.api` → error 21 from
      this box's egress. Written up in `docs/fatsecret.md`.
- [x] Tests: `apps/api/src/features/foodapi/fatsecret.test.ts` (14 cases, mock
      server over real sockets — token shape, request shapes, mapping, collapse,
      error gates, token caching) and `apps/api/src/food-data-quality.test.ts`
      (three tagged sections with keys; exactly two sections and zero FatSecret
      requests without keys).

## 3. Barcode lane (AC4)

- [x] `features/foods/service.ts`: the barcode branch is a chain — OFF first (P9 reversed the
      order on 2026-12-01: FatSecret first, OFF as the backup);
      FatSecret only when OFF is unavailable or has no product; a product OFF
      answers never triggers a FatSecret lookup. With keys unset the path is
      byte-identical to P7.
- [x] Tests: OFF-hit case (no FatSecret barcode request), OFF-miss fall-through
      (GTIN-13 padded request, selectable + cacheable result), keys-unset case
      (two sections, zero FatSecret traffic).

## 4. Diary search unchanged (AC3)

- [x] `FoodSearchSheet` now tags a third source and its heading says "the live
      sources"; nothing else in the diary path changed.
- [x] Full API + web suites green (32 files, 221 passed, 2 skipped — the two
      opt-in live suites).

## 5. OFF posture documented (AC5)

- [x] `docs/open-food-facts-2026-11-30.md`: the two-egress observation, the
      first-hand re-check (search 503 on us/world/legacy, front page 200,
      product endpoints 200), the "best-effort search" reading, and why the
      existing chain + graceful skip is correct. Explicitly not patched; no
      dumps, no mirrors.

## 6. Attribution + config (deliverable)

- [x] `apps/web/src/components/DataSourcesNote.tsx` rendered on the Data page:
      USDA FDC (courtesy), Open Food Facts (ODbL), fatsecret (attribution
      required on Basic) + "cached locally, diary never sent anywhere".
- [x] `.env.example` and `docs/deploy-isengard.md`: the three key slots, the
      IP-whitelist gate, the Premier-only barcode scope, and empty = disabled.

## 7. Gates

- [ ] `nx run-many --target=test` no-cache
- [ ] `biome check .`
- [ ] `tsc --noEmit` for api + web
- [ ] `openspec validate --all --strict`
- [ ] `kanban_request_review`

_(Boxes are ticked in the completion summary with the exact command output; this
file is the checklist the run works from.)_

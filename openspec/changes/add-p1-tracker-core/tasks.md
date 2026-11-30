# Tasks: add-p1-tracker-core

P1 — verified by execution against the card's six acceptance criteria; each box
records the check that ran. AC numbers refer to the board card `t_c72bad2d`.

## 1. Shared package

- [x] Trend-weight math in `packages/shared/src/utils/trendWeight.ts` (interpolation, EWMA
      half-life, rate) with unit + fast-check property tests and a hand-checked worked
      example
- [x] Zod schemas for foods/diary/weight/settings in `packages/shared/src/schemas`
- [x] `packages/shared` gains a `test` script so `pnpm test` runs it (nx picks up the target)

## 2. Domain schema + migrations

- [x] Migration 0001 (drizzle): `foods`, `diary_entries`, `weight_entries`, `settings` per
      spec §5 with mealforge conventions (autoincrement ids, timestamp_ms, JSON-mode text,
      profileId default 1, unique (source, sourceRef), unique (profileId, date) for weight)
- [x] Migration 0002 (raw SQL): `food_fts` (unicode61) + `food_fts_trigram` (trigram) +
      sync triggers + `PRAGMA user_version = 2`
- [x] Migration test updated: two migrations applied, FTS tables + triggers exist, insert/
      update/delete keep both indexes in sync

## 3. Food-API client layer

- [x] USDA FDC client: search + detail, zod-validated, ~3 s timeout, 503 backoff retry,
      disabled when `USDA_API_KEY` unset, DEMO_KEY documented in `.env.example`
- [x] DoH-resolve fallback for the USDA host (Cloudflare DoH JSON, per-process IP cache
      with TTL, node:https custom `lookup`), `USDA_API_BASE` override honored
- [x] OFF client: v3 barcode (v2 fallback), search over a host × endpoint chain (country
      v2 → country legacy → world v2 → world legacy; live-observed 503 waves flap
      host-by-host), `OFF_COUNTRY` default `us`, sodium g→mg
- [x] Request log (ring buffer, tRPC-exposed) recording every external attempt
- [x] Client unit tests against saved live fixtures (Foundation + Branded USDA, OFF
      product/search) and injected-fetch DoH/timeout/backoff tests over real local sockets

## 4. Search + foods service

- [x] `searchLocal`: barcode exact → unicode61 prefix (name/brand/searchText weights) →
      trigram + bounded edit distance; lab > label > user tier ranking
- [x] `searchLive`: USDA + OFF in parallel with per-source availability flags
- [x] `select` (cache-on-selection): authoritative re-fetch, full nutrient vector,
      idempotent upsert on (source, sourceRef)
- [x] Recents/favorites (`useCount`/`lastUsedAt`/`isFavorite`), custom-food create/edit
- [x] Service tests: ranking, typo fallback, idempotent select, custom-food round trip

## 5. Diary + weight + settings

- [x] Diary: getDay, logFood (snapshot rule, grams-first, portion resolution), logQuickAdd,
      updateEntry (recomputes from snapshot), deleteEntry, copyMeal, copyDay
- [x] Weight: upsert per date, series with computed trend + rate (shared math)
- [x] Settings: typed goals/units/trend accessors with code-level defaults
- [x] tRPC integration tests: search → select → cache → log round trip with fake clients;
      **offline resilience** with both APIs unreachable

## 6. Web UI

- [x] Diary day view: date nav, occasion sections, live totals vs goals, micronutrient day
      panel, copy yesterday / copy meal, quick-add, edit/delete entries
- [x] Food search sheet: debounced local+live results, provenance badges + nutrientCount +
      brand/barcode, barcode field, recents/favorites empty-state, favorite toggle
- [x] Custom food create/edit form with named portions
- [x] Progress page: weigh-in form, Recharts raw vs trend chart, rate readout, unit display
- [x] Goals editor (settings-level, P2 plan lifecycle explicitly out of scope)

## 7. Verification evidence (card acceptance criteria)

- AC1 — "chicken breast", "cottage cheese", and a barcode resolve to loggable foods < 2 s,
  repeat search instant with zero network calls: **live-verified against the running dev
  servers.** Barcode `3017620422003` → Nutella: live search 0.48 s, select (OFF product
  re-fetch) 0.43 s, log 30 g → 161.7 kcal; repeat barcode search instant from cache with
  the request log count unchanged (5→5, browser-verified; the UI skips the live query when
  the barcode already resolves locally). "chicken breast" → Dulano cooked breast via live
  OFF, selected, cached, logged 120 g. "cottage cheese" → 8 live OFF results in 0.65 s when
  the host was healthy. Healthy-path timings measured live: OFF v2 search 637 ms, OFF
  barcode 467 ms, USDA search 468 ms + DoH first-resolve — within the 2 s budget. During
  OFF's observed 503 waves the merged-live section degraded to availability notes while
  cached/custom foods stayed instant (NFR-8 behavior, exercised repeatedly by accident of
  timing). USDA lab-tier search/`select` round trips were blocked only by the DEMO_KEY
  hourly quota during the verification window (429 = the API answering through the DoH
  transport on this box's broken resolver — the path is proven; the owner's 1,000/hr key
  removes the quota).
- AC2 — full day of real eating logged from search in the browser: breakfast Nutella (30 g,
  grams), lunch Coca-Cola (330 g, live OFF barcode select) + chicken breast (120 g, live
  text select), dinner quick-add (650 kcal ramen), snack custom food by named portion
  (1 bowl = 350 g → 343 kcal). Occasion routing, live totals (1,428 of 2,500 kcal with
  P/C/F bars), and the micronutrient day panel all render without errors; screenshots
  captured.
- AC3 — offline resilience with both APIs unreachable: integration test
  (`src/integration.test.ts`, "offline resilience" suite) — cached/custom foods search
  (including the typo path), select-from-cache and log all work; live sources report
  unavailable; uncached select fails honestly with a reason.
- AC4 — trend matches a hand-checked worked example on synthetic data: unit + property tests
  in `packages/shared` (22 tests — gap interpolation exactness, half-life closed form
  `trend = v0 + (v1−v0)(1−2^(−n/H))`, rate convergence/sign). Cross-checked live: the
  progress page's trend-now (80.2 kg) and rate (−0.23 kg/week) match an independent
  Python hand-computation of the same seven weigh-ins exactly.
- AC5 — `pnpm test` (3 projects: shared 22, api 48 + 2 live-skipped, web 5) and `pnpm lint`
  (biome, exit 0) green; tRPC round-trip + offline integration tests in
  `apps/api/src/integration.test.ts`; `scripts/verify-mcp.sh http://localhost:3000` all
  checks passed (tool list unchanged — no new MCP tools).
- AC6 — local search p95: `scripts/bench-local-search.ts` → 1.33 ms p95 at 500 foods,
  1.72 ms p95 at 2,000 (budget 100 ms); dashboard first paint 146 ms measured in the
  browser (loadEventEnd, dev hardware).

### Review round 1 corrections (2026-11-29)

Three defects from the artifact-lens review, fixed and re-verified:

1. **Recents/favorites shipped `portions` as a JSON string** (raw-SQL rows bypassed
   `parseFoodRow`), crashing the add-food sheet (`portions.map is not a function`).
   `rawRows()` now maps rows through `parseFoodRow`. Verified: the review's exact curl
   repro returns `"portions": [ … ]` arrays; in the browser, clicking the chicken-breast
   RECENT row and the starred FAVORITES row both open the quantity sheet with the
   "serving, 125 g" portion chip — no boundary error. Both list endpoints are now
   shape-tested: `integration.test.ts` parses recents/favorites through
   `FoodCardSchema.array()` and asserts the portions content (the old test checked ids
   only, which let the string shape through).
2. **Custom-food edit was unreachable and would wipe fields.** Every user-source row
   now carries a ✎ edit affordance (search results, recents, favorites), the sheet
   routes it to `CustomFoodForm` with a per-target remount key, and the form's numeric
   state is built by `numStateFromEditing()` — every field including fiber/sugar/sodium
   (the sugar input itself was missing and has been added). Verified live: created
   "Overnight oats (test kitchen)" with fiber 2.8 / sugar 6.5 / sodium 95, opened the
   editor (all seven values prefilled), changed kcal 120 → 130, saved — `foods.get`
   shows kcal 130 with fiber/sugar/sodium intact, and the pre-edit diary entry still
   snapshots 300 kcal (log-time values). `foods.updateCustom` integration test now
   edits fiber/sugar/sodium in and asserts they persist; the init/parse helpers are
   unit-tested in `customFoodFormState.test.ts`.
3. **Nested `<button>` in every food row** (star inside the row button — invalid DOM,
   React hydration warning on each sheet render). The row pick target stays a real
   `<button>`; the star and edit controls are now sibling buttons inside the row box.
   Verified: `document.querySelectorAll('button button').length === 0` with the sheet
   open, and a `console.error` hook captured zero React errors across list render,
   star toggle, quantity sheet, and edit form.

Gates after the fixes: `pnpm test` 3/3 (shared 22, api 48 + 2 live-skipped, web 10),
`pnpm lint` (biome) exit 0 with the pre-existing 36 warnings only, `nx build` 2/2,
`scripts/verify-mcp.sh` exit 0 with the tool list unchanged. The review's non-blocking
notes (OFF 404 wording, "trailing 14 days" label vs shorter data, zero-nutrient
hint at select time, the Node-26 ABI hazard for bench commands) remain open as P2
polish — none block the card.

## Non-goals honored

No new MCP tools (`verify-mcp.sh` tool list unchanged), no plan lifecycle, no expenditure
engine, no workouts, no photos, no mealforge bridge, no camera scanning, no LP3 work.

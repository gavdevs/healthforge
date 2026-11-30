# Tasks: add-p1-tracker-core

P1 — verified by execution against the card's six acceptance criteria; each box records the
check that ran. AC numbers refer to the board card `t_c72bad2d`.

## 1. Shared package

- [ ] Trend-weight math in `packages/shared/src/utils/trendWeight.ts` (interpolation, EWMA
      half-life, rate) with unit + fast-check property tests and a hand-checked worked
      example
- [ ] Zod schemas for foods/diary/weight/settings in `packages/shared/src/schemas`
- [ ] `packages/shared` gains a `test` script so `pnpm test` runs it (nx picks up the target)

## 2. Domain schema + migrations

- [ ] Migration 0001 (drizzle): `foods`, `diary_entries`, `weight_entries`, `settings` per
      spec §5 with mealforge conventions (autoincrement ids, timestamp_ms, JSON-mode text,
      profileId default 1, unique (source, sourceRef), unique (profileId, date) for weight)
- [ ] Migration 0002 (raw SQL): `food_fts` (unicode61) + `food_fts_trigram` (trigram) +
      sync triggers + `PRAGMA user_version = 2`
- [ ] Migration test updated: two migrations applied, FTS tables + triggers exist, insert/
      update/delete keep both indexes in sync

## 3. Food-API client layer

- [ ] USDA FDC client: search + detail, zod-validated, ~3 s timeout, 503 backoff retry,
      disabled when `USDA_API_KEY` unset, DEMO_KEY documented in `.env.example`
- [ ] DoH-resolve fallback for the USDA host (Cloudflare DoH JSON, per-process IP cache
      with TTL, node:https custom `lookup`), `USDA_API_BASE` override honored
- [ ] OFF client: v3 barcode (v2 fallback), v2 search with legacy `cgi/search.pl` fallback
      (live-observed 503s on 2026-11-29), `OFF_COUNTRY` default `us`, sodium g→mg
- [ ] Request log (ring buffer, tRPC-exposed) recording every external attempt
- [ ] Client unit tests against saved live fixtures (Foundation + Branded USDA, OFF
      product/search) and injected-fetch DoH/timeout/backoff tests

## 4. Search + foods service

- [ ] `searchLocal`: barcode exact → unicode61 prefix (name/brand/searchText weights) →
      trigram + bounded edit distance; lab > label > user tier ranking
- [ ] `searchLive`: USDA + OFF in parallel with per-source availability flags
- [ ] `select` (cache-on-selection): authoritative re-fetch, full nutrient vector,
      idempotent upsert on (source, sourceRef)
- [ ] Recents/favorites (`useCount`/`lastUsedAt`/`isFavorite`), custom-food create/edit
- [ ] Service tests: ranking, typo fallback, idempotent select, custom-food round trip

## 5. Diary + weight + settings

- [ ] Diary: getDay, logFood (snapshot rule, grams-first, portion resolution), logQuickAdd,
      updateEntry (recomputes from snapshot), deleteEntry, copyMeal, copyDay
- [ ] Weight: upsert per date, series with computed trend + rate (shared math)
- [ ] Settings: typed goals/units/trend accessors with code-level defaults
- [ ] tRPC integration tests: search → select → cache → log round trip with fake clients;
      **offline resilience** with both APIs unreachable

## 6. Web UI

- [ ] Diary day view: date nav, occasion sections, live totals vs goals, micronutrient day
      panel, copy yesterday / copy meal, quick-add, edit/delete entries
- [ ] Food search sheet: debounced local+live results, provenance badges + nutrientCount +
      brand/barcode, barcode field, recents/favorites empty-state, favorite toggle
- [ ] Custom food create/edit form with named portions
- [ ] Progress page: weigh-in form, Recharts raw vs trend chart, rate readout, unit display
- [ ] Goals editor (settings-level, P2 plan lifecycle explicitly out of scope)

## 7. Verification evidence (card acceptance criteria)

- AC1 — "chicken breast", "cottage cheese", and a barcode resolve to loggable foods < 2 s,
  repeat search instant with zero network calls: live run via the dev server + tRPC +
  request log (evidence recorded in the completion summary)
- AC2 — full day of real eating logged from search in the browser: grams entry, occasion
  routing, live totals, micro panel without errors (browser-verified)
- AC3 — offline resilience with both APIs unreachable: integration test
  (`offline resilience` suite in apps/api)
- AC4 — trend matches a hand-checked worked example on synthetic data: unit + property
  tests in packages/shared
- AC5 — `pnpm test` + `pnpm lint` green; round-trip tRPC integration tests;
  `scripts/verify-mcp.sh` still passes
- AC6 — local search p95 < 100 ms (`scripts/bench-local-search.ts`, seeded cache);
  dashboard first paint < 1 s (dev-hardware browser measurement)

## Non-goals honored

No new MCP tools (`verify-mcp.sh` tool list unchanged), no plan lifecycle, no expenditure
engine, no workouts, no photos, no mealforge bridge, no camera scanning, no LP3 work.

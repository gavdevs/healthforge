# Proposal: add-p1-tracker-core

## Why

HealthForge P0 (commit range d831630..1dda5a5) ships the monorepo scaffold, the migration
machinery, and placeholder surfaces. The master spec's §9 defines P1 — _"the tracker stands
alone"_ — as USDA + OFF API clients with cache-on-selection + FTS5 local search + diary +
custom foods + weight logging with trend chart, done when _"a full day of real eating logs
correctly (new foods via live search, repeat foods from cache) and the trend line matches a
hand calculation on synthetic data."_ After this change the app is a usable personal tracker
with zero bot involvement; Coach's MCP surface stays P0's placeholder (`get_app_info`) until
P2.

## What Changes

- **Domain schema (migration 0001 + 0002):** `foods`, `diary_entries`, `weight_entries`,
  `settings` per master spec §5 (P1 subset; drizzle conventions per mealforge `schema.ts`),
  plus FTS5 search indexes (`food_fts` unicode61, `food_fts_trigram`) and sync triggers as raw
  SQL alongside the drizzle-managed tables (spec §4). `PRAGMA user_version = 2`.
- **Food-API client layer (spec §2.2):** USDA FDC search + detail (key from `USDA_API_KEY`,
  skipped when unset) and Open Food Facts search + barcode (no key, `OFF_COUNTRY` default
  `us`); zod-validated responses; per-source ~3 s timeouts, single 503/429 backoff retry;
  a DoH-resolve fallback for the USDA host (this box's OS resolver cannot resolve
  `api.nal.usda.gov` — proven 2026-11-29; Cloudflare DoH JSON resolves it and the API answers
  when connected by IP); every external call recorded in an in-process request log
  (NFR-3) exposed over tRPC for verification.
- **Cache-on-selection + cache-first search:** every selected food is written to `foods`
  with its full nutrient vector (USDA detail ~150 fields; OFF label nutriments — sodium in
  grams is converted to mg), `nutrientCount`, provenance (`lab`/`label`/`user`), then found
  instantly by local search forever. Query order is local FTS first, live USDA + OFF results
  merged after (client-debounced), so a down API never blocks logging cached/custom foods.
- **Food diary (FR-1):** day view with meal occasions (breakfast/lunch/dinner/snack),
  grams-by-default entry (named portions secondary), live kcal/macro totals vs a
  settings-level goal, micronutrient day panel, copy meal / copy day, quick-add
  (kcal + macros only), recents/favorites. Snapshot rule: entries capture name +
  per-100g nutrition at log time.
- **Custom foods (FR-3):** create/edit label-entry foods with named portions, searched
  alongside cached foods.
- **Weight + trend (FR-4 + §7 trend-weight only):** daily weigh-in (kg stored; lb display
  optional), interpolated EWMA trend (half-life 7 days default) computed in
  `packages/shared` so web/API/tests share one implementation, rate-of-change readout
  (kg/week, trailing 14 days), raw vs trend on one Recharts chart.
- **Web UI:** the Diary page becomes the real day view with an add-food sheet (search,
  barcode field, quick-add, custom-food creation), and the Progress page gains the weight
  section. Recipes/Plans stay placeholders (P5/P2).

## Impact

- **Specs:** adds `food-search`, `food-diary` (custom foods included), `weight-trend`
  deltas; the `foundation` capability is untouched (MCP surface and scaffold unchanged —
  `scripts/verify-mcp.sh` must keep passing).
- **Code:** `apps/api/src/features/*` (foods, foodapi, diary, weight, settings),
  `packages/shared/src/{schemas,utils}`, `apps/web/src/{routes,components}`. No changes to
  the tRPC/MCP mount wiring other than composing feature routers and the context gaining an
  injectable food-clients object (tests inject fakes).
- **Explicitly out of scope (P2+ non-goals):** new MCP tools, plan lifecycle, the
  expenditure engine and its guardrails, workouts, photos, the mealforge bridge, camera
  barcode scanning, the LP3 app, multi-user auth, and the micronutrient *coverage* (DV/DRI)
  view — P1 ships the micronutrient *day totals* panel only.

## Verification stance

`pnpm test` + `pnpm lint` green; tRPC integration tests cover the search → select → cache →
log round trip and the offline-resilience path (both APIs unreachable); trend-weight unit +
property tests match a hand-checked worked example; live-API integration tests are opt-in
(`RUN_LIVE_API_TESTS=1`) and skip gracefully otherwise.

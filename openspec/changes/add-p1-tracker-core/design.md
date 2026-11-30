# Design: add-p1-tracker-core

Locked master-spec decisions this design implements (do not re-litigate): API-first food data
with cache-on-selection (§2.2), the diary pattern with grams-first (§2.3), provenance tiers
with nutrient counts (§2.1/§2.6), trend-weight math only from §7 (expenditure engine and plan
lifecycle are P2), FTS5 as raw SQL beside drizzle (§4), and mealforge's drizzle conventions
for §5's tables.

## Data model (migration 0001 drizzle + 0002 raw SQL)

- `foods`: `source` (`usda`/`off`/`user`), `sourceRef` (fdcId / OFF id-or-barcode / null for
  user foods), `barcode?`, `name`, `brand?`, `provenance` (`lab`/`label`/`user`),
  `nutrientCount`, core per-100g real columns (`kcal`, `protein_g`, `carbs_g`, `fat_g`,
  `fiber_g`, `sugar_g`, `sodium_mg`), `micros` (JSON vector: canonical key →
  `{name, unit, value}`), `portions` (JSON `[{name, grams}]`), `searchText` (brand + barcode +
  category + alternate names), `verified`, `isFavorite`, `useCount`, `lastUsedAt`.
  Unique index on (`source`, `sourceRef`) makes cache-on-selection idempotent —
  re-selecting the same API food returns the cached row instead of re-fetching.
- `food_fts` (unicode61) + `food_fts_trigram` (trigram): standalone FTS5 tables over
  (name, brand, search_text) kept in sync by AFTER INSERT/UPDATE/DELETE triggers on `foods`.
  Standalone (not external-content) so trigger SQL stays plain INSERT/DELETE.
- `diary_entries`: `date` (local `YYYY-MM-DD`), `mealType`, `foodId?`, `quantityKind`
  (`grams`/`portion`/`quick`), `grams?`, `portionName?`, `snapshot` (JSON: name, brand,
  provenance, per-100g core, micros, nutrientCount — captured at log time), computed +
  stored entry totals (`kcal`, `protein_g`, … `sodium_mg`), `source` (`web`/`mcp`).
  The snapshot rule: entries never re-read the `foods` row, so later food-DB changes never
  rewrite history.
- `weight_entries`: `date`, `kg`, `notes?`, unique on (`profileId`, `date`) — one weigh-in
  per day, upsert on re-weigh. Raw only; trend is always computed, never stored.
- `settings`: key → JSON value; typed accessors for `goals`, `units`, `trend`
  (half-life default 7 d, rate window 14 d). Defaults live in code, not seed rows, so a fresh
  DB needs no seeding step.

All tables carry `profileId` defaulting to 1 (single-user v1, spec §5).

## Food-API client layer

- `usda/client.ts`: FDC search (`POST /fdc/v1/foods/search`) + detail
  (`GET /fdc/v1/food/{fdcId}`). Requests go through `usdaHttpsJson` (node:https with a custom
  `lookup`): the OS resolver is tried first; when it fails for the USDA host — the known
  2026-11-29 environment issue on this box — the client resolves via Cloudflare DoH JSON
  (proven reachable), caches the IP per-process (TTL 10 min), and connects by IP while TLS
  SNI/Host stay `api.nal.usda.gov`. `USDA_API_BASE` pins the base URL for manual overrides.
  Disabled entirely when `USDA_API_KEY` is unset (NFR-8; `DEMO_KEY` is documented in
  `.env.example` as the zero-signup dev key). Data types: Foundation / SR Legacy / Survey
  (FNDDS) are `lab` provenance; Branded / Market Acquisition are `label`. Energy resolves by
  nutrient id preference [1008, 2047, 2048] (Foundation foods often carry only the Atwater
  2047 entry).
- `off/client.ts`: barcode via `GET /api/v3/product/{barcode}.json` (v2 fallback); text
  search via `GET /api/v2/search` with a fallback to the legacy `cgi/search.pl` (observed
  2026-11-29: v2/v3 search answered 503 while the legacy endpoint answered 200 — the
  fallback chain is live-proven, not speculative). OFF `sodium_100g` is grams → stored as mg.
  `serving_quantity` becomes a `serving` portion when present.
- Both: ~3 s per-source timeout, one 503/43 backoff retry, zod schemas tolerant of missing
  fields (label data is sparse), and every attempt written to `requestLog.ts` — an in-process
  ring buffer (last 100) exposed via tRPC (`foods.externalLog`) so "zero network calls on a
  repeat search" is verifiable, not assumed (NFR-3).
- Live search returns per-source results with an availability flag; a source being down
  returns `{results: [], available: false}` and never throws into the UI.

## Search order (cache-first, FR-2 / NFR-8)

1. `foods.searchLocal(query)`: exact barcode match first, then FTS5 unicode61 prefix
   (`token*` per token, name/brand/search_text weighted 10/3/1), then — only when starved
   and the query is trigram-eligible — substring matching via the trigram table plus a
   bounded edit-distance filter for real typos ("chikcen" → "chicken breast"). Ranking is
   provenance tier first (lab > label > user), relevance within tier.
2. `foods.searchLive(query)`: USDA + OFF in parallel (barcodes route to OFF product
   lookup), debounced 350 ms client-side; live rows carry provenance + nutrientCount so the
   UI can badge them before selection.
3. Selection: `foods.select({source, sourceRef})` → server re-fetches the authoritative
   detail (USDA) / product (OFF), writes the full nutrient vector into `foods` (upsert on
   source+sourceRef), and returns the cached row. From then on the food is local.

## Diary

`diary.getDay(date)` returns goals + entries grouped by occasion + live totals + micro day
totals, all computed from stored entry values (never re-read foods). `diary.logFood` reads
the food row once, snapshots it, computes the entry totals, bumps recents
(`useCount`/`lastUsedAt`). `diary.copyMeal`/`copyDay` duplicate entries with their snapshots.
`diary.logQuickAdd` writes kcal+macros totals directly with no food link.

## Trend weight (packages/shared, spec §7 trend only)

Pure functions in `packages/shared/src/utils/trendWeight.ts`: `interpolateWeighIns` fills
missing days linearly between bracketing weigh-ins; `ewmaTrend` applies the exponential
moving average with `alpha = 1 − 2^(−1/halfLifeDays)`; `trendRateKgPerWeek` slopes the trend
over the trailing window (full-span fallback when data is shorter). Unit tests pin a
hand-checked worked example; fast-check property tests cover interpolation exactness at
endpoints, the half-life closed form `trend = v0 + (v1−v0)(1 − 2^(−n/H))`, and rate sign /
convergence on linear ramps. The API and any client use the same module (NFR-6 monorepo
sharing).

## Testing strategy

- Unit: FTS ranking + typo fallback (real better-sqlite3, triggers exercised), nutrient
  mappers against saved live fixtures (USDA Foundation/Branded, OFF product + search),
  DoH cache behavior with injected fetch, diary scaling/summation, trend math.
- Integration (tRPC over the real Hono app with in-memory DB): the full search → select →
  cache → log round trip with fake clients; **offline resilience** with both clients
  pointing at unreachable ports (cached/custom foods still search and log; live search
  degrades, never throws); migration test updated for two migrations + FTS tables.
- Live API integration: opt-in via `RUN_LIVE_API_TESTS=1`, and USDA tests additionally skip
  when the host is unresolvable and no key/base override is set (the graceful-skip
  requirement from the board comment).
- Perf: `scripts/bench-local-search.ts` seeds N foods and reports local-search p95;
  the <100 ms budget is evidence-recorded, not a CI flake source.

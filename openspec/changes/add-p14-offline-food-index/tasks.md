# Tasks: add-p14-offline-food-index

Fixture-driven; CI builds a tiny fixture artifact with the script itself and
makes no live calls and no USDA downloads. Gated on D-v2-1 —
**approved 2026-12-02**; the freshness pipeline is part of this change.

## 1. Build pipeline + manifest

- [x] `scripts/build-food-index.ts` (nx target `food-index:pack`, deliberately
      not `build` — CI's `nx run-many --target=build` must never need USDA
      downloads; relative paths resolve against the repo root, never the
      invoking cwd): reads pinned USDA
      Foundation/SR Legacy/FNDDS archive files from a configurable directory,
      and emits `food-index.sqlite.gz` (rows: fdcId, name, searchText,
      per-100g core + micros, portions `{name,grams}` + a trigram FTS5 table)
      and `usda-gtins.sqlite.gz` (GTIN, name, brand, kcal/serving, serving
      description — nothing else).
- [x] Committed `pack-manifest.json`: USDA dataset versions, row counts,
      sha256, byte size per artifact; the loader consumes the same file.
- [x] Build-script unit tests over a fixture dataset (a handful of rows per
      type), asserting the emitted schema, the kcal-only pack columns, and the
      manifest's digests match the files.

## 2. Loader + search layer

- [x] `features/foods/bundled-loader.ts`: read-only better-sqlite3 open,
      manifest sha256/size verification, one honest log line on
      absent/corrupt/stale, server runs without the layer.
- [x] `foodService.searchLocal` extended: cache/custom/recipe rows first
      (unchanged), bundled rows after, zero network while the artifact answers.
- [x] Identity collapse: same `source + sourceRef` bundled/live USDA row shown
      once, marked bundled; cross-source no-dedupe retained (P11).
- [x] Portions ride the P12 semantics verbatim — empty list stays an honest
      "no household portions — type grams".

## 3. Barcode pack rung

- [x] Barcode chain: cache → pack → FatSecret → OFF; pack answers only on a
      cache miss; "one best food" rule retained.
- [x] Pack row labeled "kcal only — no macro data"; quick-entry log path; no
      nutrient zeros synthesized; "fetch full macros" continues the live chain.
- [x] Pack rung skipped silently when the artifact is missing/unverified.

## 4. Web + MCP surfaces

- [x] `FoodSearchSheet`/`FoodRows`: "bundled — on-device" badge; scan and
      typed-barcode flows render the pack label + quick entry.
- [x] `lookup_barcode` (MCP) reflects the pack rung + labeling in its payload
      and description; refusal prose unchanged.

## 5. Freshness pipeline + docs + deploy

- [x] `.github/workflows/food-index.yml`: weekly cron, pnpm + Node 22 (mirror
      `ci.yml`), runs the build against current USDA downloads, publishes
      `food-index.sqlite.gz` + `usda-gtins.sqlite.gz` + rebuilt manifest as
      rolling release assets tagged `food-index`.
- [x] `scripts/update-packs.ts`: fetch current release assets, verify sha256 + byte size against the manifest, atomic swap into `./data/packs/`
      (write temp, rename); any failed digest aborts with previous packs intact.
- [x] Data page shows each artifact's build date + USDA dataset versions;
      verified-old serving, corrupt/missing degradation both covered by tests.
- [x] `docs/sources-and-weighting.md`: the offline layer section (USDA-bundled
      index as the offline/fast fallback; FatSecret still the live primary).
- [x] `.env.example`, deploy doc, `docker-compose.yml`: `./data/packs/` mount
      and the update-packs step (host — CI tests never download).

## 6. Gates

- [x] Whole-repo acceptance over the fixture artifact: the four proposal
      scenarios (airplane-mode search, tamper degradation, chain rung,
      kcal-only honesty) as tests.
- [x] `nx run-many --target=test` no-cache (shared/web/api green; light-phone's
      Gradle target needs a JVM this host's mise config does not pin — untouched
      by P14); `tsc --noEmit` api + web; `openspec validate --all --strict`
      (20/20). `biome check .` still reports three pre-existing format errors on
      files this change does not touch (`docs/v2-decisions-2026-12-02.md`,
      `add-p14…/proposal.md`, `add-p15…/proposal.md`) — all three identical at
      the base commit. `kanban_request_review` is an external board tool — not
      present in this repo; recorded in `hc-result.md`.

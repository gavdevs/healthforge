# Proposal: add-p14-offline-food-index

**Status: approved 2026-12-02 — D-v2-1** (`docs/v2-decisions-2026-12-02.md`),
amended the same day: the owner approved bundling AND directed the index be
kept current via a scheduled GitHub Actions rebuild (his words: "as it
continually updates I need it up to date"). The live API-first behavior is
unchanged — the bundle is the offline and first-keystroke layer, USDA stays
the API backup, FatSecret stays the live primary.

## Why

The app-landscape research (`docs/research/healthforge-app-research-2026-12-02.md`)
found the fast fitness apps are fast because the first keystroke never leaves
the device (openCalory: 130K-food FTS5 catalog, 20 MiB, ~7 ms median), not
because of debouncing. HealthForge's cache-first search already answers
anything ever eaten with zero network — the gap is food you have never logged
plus every offline moment, and that gap is paid for in round trips:
"chicken thigh, raw" today costs USDA DEMO_KEY budget (30/hr) on first search.

The owner's ranked sources made FatSecret the primary (`docs/sources-and-weighting.md`,
2026-12-01) — and FatSecret can never be bundled (keyed API, no
redistribution), while that same document already wrote the ending: "a future
bundled USDA index is the offline and fast path — the fallback that answers
when the network does not."

The research also surfaced one correction that shapes this design: the ~20 MiB
offline slice on the market's mind is **two different artifacts** — a
*searchable food catalog* (openCalory's, 130K dedup'd foods) and a *barcode
pack* (Chompass's: 461K US GTINs, name/brand/kcal-only, unsearchable). Fusing
them produces the muddle: a kcal-only GTIN pack silently answering a text
search as if it knew macros. This change builds both, named separately, with
their limits stated in the UI.

## What Changes

- **One build pipeline, two read-only artifacts.** `scripts/build-food-index.ts`
  (run via nx, pinned upstream dataset versions) compiles from **USDA FoodData
  Central downloads only** — public domain, the only large dataset we may
  bundle without obligations:
  - **`food-index.sqlite.gz`** — the search catalog: Foundation + SR Legacy +
    FNDDS generic foods (lab tier). Per row: fdcId, name, searchText
    (brand/aliases), full per-100g core + micros vector, and household
    `portions` with their gram weights (the P12 `{name, grams}` shape) — so
    "1 pork chop" answers offline from the same sourced data the live detail
    call returns. A trigram FTS5 table rides along in the same file.
  - **`usda-gtins.sqlite.gz`** — the barcode pack: Branded-dataset GTIN →
    name, brand, kcal per serving, serving description. Nothing else — and it
    is never queried by text search.
  - Both artifacts land under `./data/packs/` with a committed
    `packages/…/pack-manifest.json` (versions, row counts, sha256, byte size —
    the Chompass pattern). `data/` is git-ignored and stays out of the repo;
    the manifest is the commit's evidence.
- **Search order gains one layer.** Cached + custom + recipe rows (unchanged,
  always first), then the **bundled index** (rows returned as provenance `lab`,
  source `usda`, marked "bundled — on-device"), then the existing live merge.
    Live ranking law (`docs/sources-and-weighting.md`) is untouched: the
    bundled section presents within the usda rank position, and a live USDA row
    with the same fdcId collapses into the bundled row (same `source +
    sourceRef` identity; idempotent cache-on-selection stays). Cross-source
    rows never merge — the P11 no-dedupe rule holds.
- **Barcode pack as one rung in the existing chain.** The P11/P9 chain gains
  the pack after the local cache and before FatSecret:
  cache → `usda-gtins` pack → FatSecret → OFF. A pack answer is offered as an
  explicit, labeled row — **"kcal-only — no macro data"** — loggable as a
  quick entry; a "fetch full macros" affordance continues the live chain on
  demand. The pack never blocks the chain: file absent or unverified → the
  chain runs exactly as today.
- **Verification and honesty at load.** At boot the loader checks the
  manifest sha256/byte size for each artifact; a missing or corrupt file logs
  one honest line and the app runs without the layer (live search unchanged).
  A **verified-but-old artifact still serves** — age is freshness, not
  correctness; the Data page shows each artifact's build date and dataset
  versions so staleness is visible, never silent.
- **The index stays fresh (owner amendment, 2026-12-02).** A scheduled
  GitHub Actions workflow (`.github/workflows/food-index.yml`, weekly cron)
  re-runs the build pipeline against current USDA downloads and publishes the
  two artifacts + a rebuilt manifest as rolling release assets tagged
  `food-index`. `scripts/update-packs.ts` runs on the host at deploy (and
  on demand): it fetches the release assets, verifies sha256 against the
  release manifest, and atomically swaps them under `./data/packs/` with a
  `.next`-style rename. A fresh install and a nightly backup both get the
  current release. CI test jobs still never download USDA data — the
  workflow is the only place builds happen.
- Artifact queries answer in-process: better-sqlite3 opens each artifact
  read-only; no network is spent while an artifact answers.

## Out of scope

Bundling anything FatSecret-derived (Premier terms) or OFF-derived (ODbL —
request-time only, per the master spec §2.2 and the research's licensing
section); the LP3 client build (the artifacts are plain files any client can
read — LP3 packaging is its own card); composite portions on recipes (N8);
changing the FatSecret-first live ranking; USDA Branded rows inside the search
catalog (they are label-tier noise for search and the pack owns barcodes).

## Impact

- **Specs:** `food-search` gains the bundled-index requirements below.
- **Code:** `scripts/build-food-index.ts` + fixture-driven build-script tests;
  `apps/api/src/features/foods/{bundled-loader,service,router}.ts` (read-only
  artifact open, sha256 verify, search-layer + collapse logic), the barcode
  chain in `features/foods/service.ts`; tRPC shapes in
  `packages/shared/src/schemas/foods.ts`; web `FoodSearchSheet`/`FoodRows` +
  the scan/typed-barcode flow for the packaged badges and kcal-only row;
  `docs/sources-and-weighting.md` gains the offline layer; `.env.example` +
  deploy doc gain the artifact path.
- **Deploy:** `docker-compose.yml` mounts `./data/packs/`; `.github/workflows/food-index.yml`
  (scheduled) builds and publishes release assets; `scripts/update-packs.ts`
  pulls verified assets at deploy — **CI test runs do not download USDA datasets**;
  tests ship a tiny fixture artifact built by the script itself.

## Acceptance

Each delta scenario below is a test: fixture artifact + no network. The
worked example: airplane-mode fresh install, "chicken breast" → bundled rows
with portions and micros in <50 ms and zero API calls; a scanned GTIN whose
only source is the pack → "kcal-only" row + quick entry; sha256 mismatch →
app boots, live search untouched, pack silent; a verified artifact three
months old → still serves, its build date on the Data page.

# hc-result — add-p14-offline-food-index (P14 only)

**Outcome:** done (post-review). Implemented and committed on
`spec/v2-research-wave` (`080cb1f` + `fade432`), then every finding in
`hc-review.md` was fixed and re-verified in a follow-up commit. P15/P16/P17
untouched; no archive of any openspec dir; no push/PR/merge.

## Branch

`spec/v2-research-wave` — 1 commit: `feat(p14): offline USDA food index +
kcal-only GTIN pack`.

## What shipped

- **Build pipeline** `apps/api/src/features/foods/pack-build.ts` +
  `scripts/build-food-index.ts` (nx project `tools/food-index/project.json`,
  targets `build` / `update`). Compiles Foundation + SR Legacy + FNDDS into
  `food-index.sqlite.gz` (fdcId, name, searchText, per-100 g core + micros,
  sourced `{name, grams}` portions, unicode61 + trigram FTS5) and Branded GTINs
  into `usda-gtins.sqlite.gz` (gtin, name, brand, kcal/serving, serving
  description only). Emits `pack-manifest.json` (format/version, builtAt,
  dataset versions, per-artifact file/sha256/bytes/rows).
- **Committed fixture evidence** under
  `apps/api/src/features/foods/fixtures/usda-food-fixture/`: 4 USDA-shaped
  input JSONs plus the artifacts and manifest produced by that same script
  (4 catalog rows, 1 GTIN row). CI downloads nothing.
- **Loader** `bundled-loader.ts`: manifest parse → per-artifact byte-size +
  sha256 verify → gunzip into a private temp dir → read-only better-sqlite3.
  Absent/corrupt logs exactly one line and yields an empty layer; a verified
  artifact older than 90 days logs a "still serving" line and keeps serving.
  Missing manifest logs once per process.
- **Search**: `searchLocal` returns `bundled: LiveFood[]` after cache rows
  (deduped against cached USDA fdcIds); bundled rows carry `bundled: true` and
  the full `micros` vector. `searchLive` drops live USDA rows whose fdcId a
  bundled row already answers (identity collapse); web `rankLive` places
  bundled rows at the USDA rank position and applies the same collapse. No
  cross-source merge (P11 intact).
- **Cache-on-selection**: `selectFood` answers a bundled USDA fdcId offline
  through the ordinary idempotent upsert; `foodPortions` answers from the
  artifact (empty list stays "type grams", no call, `cached: true`).
- **Barcode chain**: `resolveBarcode` order is cache → pack → FatSecret → OFF;
  a pack hit returns `via: 'pack'`, `packOnly: true`, `pack: {barcode, name,
  brand, kcalPerServing, servingDescription}`, `food: null` (no synthesized
  zeros), and a "kcal only — no macro data" note. `skipPack: true` continues
  the live chain and caches the full row. Missing/unverified pack → rung
  skipped silently.
- **tRPC**: `foods.searchLocal` (+`bundled`), `select`, `portions`,
  `lookupBarcode({barcode, skipPack?})`, new `foods.packStatus`.
- **MCP**: `search_foods` returns `bundled`; `lookup_barcode` description
  names the pack rung, returns `via:"pack"` / `packOnly` / `pack`, and accepts
  `skipPack`; `log_food`'s quick path is unchanged and covers the pack entry.
- **Web**: `LiveFoodRow` "bundled — on-device" badge (never "cached"); new
  `PackFoodRow` ("kcal only — no macro data", quick entry, fetch full macros);
  `QuickAddForm` prefill from the pack; recipe mapping prefers bundled rows and
  uses the same collapse; Data page "Offline food layer" block (state, build
  date, rows, dataset versions, reason on degradation).
- **Freshness**: `.github/workflows/food-index.yml` — weekly cron + dispatch,
  Node 22/pnpm mirroring `ci.yml`, pinned FDC archive filenames, versions taken
  from the archives actually built, rolling `food-index` release with both
  artifacts + manifest. `scripts/update-packs.ts` (`pack-update.ts`) fetches
  manifest + assets, verifies sha256/bytes, writes `.next` temps, renames
  artifacts then manifest; any digest failure aborts with previous packs intact.
- **Docs/deploy**: `docs/sources-and-weighting.md` offline-layer section;
  `.env.example` `PACKS_DIR` / `PACK_MANIFEST_URL`; `docker-compose.yml`
  `./data` note (packs live at `./data/packs`); `docs/deploy-isengard.md`
  update-packs step; P14 `tasks.md` checked off with the gate notes.

## Review round 2 — every `hc-review.md` finding addressed

| #          | Finding                                                                                  | Fix                                                                                                                                                                                                                                                                                                                        | Proof                                                                                                                                                                                                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 CRITICAL | scheduled rebuild resolves paths inside `apps/api`; release deleted before recreated     | scripts anchor every relative path at the repo root (`new URL('..', import.meta.url)`); workflow passes `$GITHUB_WORKSPACE` absolutes and publishes with `gh release upload --clobber` (manifest last), never `release delete`; nx target renamed `pack`/`update` so `nx run-many --target=build` never builds an artifact | `cd apps/api && npx tsx ../../scripts/build-food-index.ts --input apps/api/src/... --out data/packs` → wrote repo-root `data/packs`, `apps/api/data/packs` absent; `nx run food-index:pack` with env set wrote repo-root `tmp-packs-test`; `nx run-many --target=build -p api web` green |
| 2 HIGH     | digest-verified wrong-schema artifact crashes boot                                       | artifact open + the four `prepare()` calls wrapped; on throw `db.close()`, one line, `state: 'corrupt'`; `search()`/`detail()`/`lookup()` catch late errors                                                                                                                                                                | 2 new tests: wrong-schema SQLite → `corrupt` + `reason` contains `unexpected schema` + one log line; non-SQLite gzip → `buildApp` does not throw                                                                                                                                         |
| 3 MEDIUM   | "still serving" logged for non-serving artifacts                                         | `staleLine` only for `state === 'serving'`                                                                                                                                                                                                                                                                                 | new test: absent artifacts + old manifest → 2 lines, no "still serving"                                                                                                                                                                                                                  |
| 4 MEDIUM   | absent file reported `corrupt`                                                           | absent branch reports `missing`                                                                                                                                                                                                                                                                                            | same test asserts `state === 'missing'` for both artifacts                                                                                                                                                                                                                               |
| 5 MEDIUM   | `searchLive` barcode branch skips cache/pack                                             | offline hops run **before any promise is created** and end the chain with `[]`; both chains share one `cachedBarcodeRows` helper (exact digits → canonical GTIN-13, so a 12-digit UPC-A scan finds an EAN-13 cached row); MCP `search_foods` returns a `barcodeHint` pointing at `lookup_barcode` for a pack code          | 3 tests: pack-answered code → `[]` and zero live calls; cached barcode → `[]` and zero live calls; UPC-A form of an EAN-13 cached row → `resolveBarcode` `via: 'cache'` and `searchLive` `[]`, zero calls                                                                                |
| 6 MEDIUM   | empty/degenerate catalog published and swapped in                                        | `buildFoodIndex` throws when a required dataset is unreadable or the catalog has 0 rows; `updatePacks` rejects a manifest claiming 0 rows                                                                                                                                                                                  | 2 new build tests + 1 update test (previous packs byte-identical after the refusal)                                                                                                                                                                                                      |
| 7 LOW      | committed work log broke `pnpm lint`; lint count wrong                                   | `hc-result.md`/`hc-review.md` formatted; `tasks.md` corrected to three pre-existing format errors                                                                                                                                                                                                                          | `biome check .` → 3 errors, all pre-existing at the base commit                                                                                                                                                                                                                          |
| 8 LOW      | bundled selection cached `searchText: brand`, losing aliases                             | `BundledFood`/`RawBundledRow` carry `searchText`; `selectFood` passes the artifact's own FTS text                                                                                                                                                                                                                          | `tsc` clean; `selectFood` test path exercised in the P14 suite                                                                                                                                                                                                                           |
| 9 LOW      | dead export `localManifest`, unused `BundledGtins.rows`, unparsed `PackBarcodeHitSchema` | removed the first two; GTIN hits now go through `PackBarcodeHitSchema.safeParse` at the artifact boundary (a malformed row is corruption, not an answer)                                                                                                                                                                   | `grep` shows no `localManifest`/`rows` member; loader tests green                                                                                                                                                                                                                        |
| 10 LOW     | bundled FTS query ran twice per keystroke                                                | per-loader memo keyed `${limit}\u0000${query}` (per instance: two loaders are two artifacts)                                                                                                                                                                                                                               | suite green                                                                                                                                                                                                                                                                              |
| 11 LOW     | coach instructions described the pre-P14 chain                                           | BARCODES paragraph names the pack rung and `skipPack`                                                                                                                                                                                                                                                                      | `coachInstructions({mealforge:true}).length === 1973` < the 2000-char test; `mcp.test.ts` + `recipes.test.ts` green                                                                                                                                                                      |

Non-blocking note (quick entry stores 0 g for macros the pack never carried) is
pre-existing diary schema and out of P14's scope — left for an owner decision.

## Review round 3 — findings 1-3 addressed (4 and 5 need no code)

Round 3 reviewed `9e64a08..9af7c36` and found three MEDIUM issues; findings 4
(`/tmp` sweep) and 5 (two cosmetic prose edits) were explicitly non-blocking.

| #        | Finding                                                                                                                                                                                                 | Fix                                                                                                                                                                                                                                                                                                                                       | Proof                                                                                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 MEDIUM | manifest `file` reaches `join()`/`renameSync()` unsanitized (path traversal)                                                                                                                            | `PackArtifactSchema.file` is now a bare-name regex (`^[A-Za-z0-9][A-Za-z0-9._-]*$`, ≤128 chars) — the digest system cannot defend against a hostile manifest, so the path field has to be constrained at the boundary; `updatePacks` additionally asserts every `resolve(dir, file)` stays inside `resolve(dir)` before the rename        | new test: a manifest naming `../../etc/passwd` fails `PackManifestSchema`; swap containment is the same one-line check on the real path                                                                                  |
| 2 MEDIUM | the 0-row guards ran _after_ both `.gz` writes, so a degenerate build clobbered a live packs dir and then threw — old manifest now names digests the files no longer have, next boot calls both corrupt | both row-count checks moved above any write to `outDir`; index/GTIN bytes are gzipped, then the guards run, then the two writes                                                                                                                                                                                                           | new test: build a good pack, then run a degenerate build into the _same_ dir → rejects, all three files byte-identical to before, and the surviving pack still verifies `serving` and answers a search                   |
| 3 MEDIUM | the weekly rebuild cannot parse today's Branded archive (1.5–2 GB vs Node's ~1 GiB max string; whole-file `readFileSync`+`JSON.parse` in both the workflow and the builder) [INFERENCE]                 | `readDataset` is now an async chunked streamer: 1 MiB reads, element-at-a-time parse, peak memory one row; accepts bare arrays and `{"BrandedFoods":…}` wrappers; accepts `.json.gz` (the workflow pipes the archive through `gzip -1` instead of `JSON.parse`-ing it); transactions wrap each dataset so a mid-stream failure rolls back | verified by hand on an 85 MB wrapped document → `400000 catalog rows, 1 GTIN rows`, exit 0; new test builds from four wrapped `.json.gz` files and asserts 4 catalog / 1 GTIN rows; fixture rebuild still byte-identical |

Also fixed in this round: `scripts/build-food-index.ts` awaits the now-async
builder; the previous round's claims are unchanged.

### Not changed, by design

- **Finding 4** (decompressed artifacts in `/tmp` after SIGKILL): reviewer
  marked it hygiene-only with no fix required. Left as-is.
- **Finding 5** (RECIPES prose, "live search" → "more foods"): both are the
  conscious calls they were flagged as; the RECIPES wording exists to keep the
  coach block under the 2,000-char test.
- **Non-blocking note** (quick entry writes 0 g for macros the pack never
  carried): pre-existing nullable-vs-zero diary schema, explicitly out of P14's
  scope. Recorded as an owner decision, not silently changed.

## Advisory follow-up — the streaming reader was replaced, not patched

Six model advisories landed on the round-3 streaming rewrite. Five were real
defects or real risks; acting on them meant deleting the hand-rolled scanner
instead of fixing it four times.

| Advisory                                                                                                                  | Verdict                                                      | Action                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging: worktree now carries another session's P15 files                                                                 | valid                                                        | staged explicit paths; `git stash list` empty, no conflict markers, one BARCODES line, `hc-review.md` untouched                                                                        |
| scanner had no "array closed" state (`]` at a chunk edge → depth −1 → false "truncated")                                  | **valid bug**                                                | scanner deleted (see below)                                                                                                                                                            |
| streaming reads foundation into the DB before branded, so a broken branded left partial sqlite in a live packs dir        | **valid bug**                                                | all four inputs resolved and existence-checked up front; intermediates built in a `mkdtemp` work dir; `outDir` is first touched after both row guards                                  |
| `i = start + 1` indexes `prefix` but consumes `text` — opener found in an earlier chunk misaligns and silently skips rows | **valid bug**                                                | scanner deleted                                                                                                                                                                        |
| preserve row/insert order through the rewrite                                                                             | valid, owed                                                  | fixture rebuild still byte-identical (all three files)                                                                                                                                 |
| test must split elements across the chunk boundary + escaped quotes + nesting                                             | valid, owed                                                  | NDJSON test carries a 2 MB row, escaped quotes, nested arrays, pinned first/middle/last rows and row count                                                                             |
| don't hand-roll an incremental parser; use `jq` NDJSON in the workflow                                                    | **accepted**, then **corrected** — see the memory note below | workflow pipes `unzip -p \| jq -n --stream …` to `<name>.jsonl`; `readDataset` reads NDJSON with `readline`; the old whole-document path survives only for fixtures, bounded at 256 MB |
| finding 2 also leaves sqlite debris in a live `outDir` before the guards                                                  | **valid bug**                                                | covered by the temp work dir above; new test asserts a live packs dir is byte-identical after a missing-`branded` abort                                                                |

Net effect: `pack-build.ts` has no JSON scanner. Production data arrives as
NDJSON from `jq --stream` and is read line by
line with `readline`; a malformed line fails the build rather than dropping a
row. Whole-document input is bounded and used only by fixtures.

Proof at production shape, by hand: a 45 MB wrapped document → NDJSON →
300,000 lines → builder wrote `300000 catalog rows, 1 GTIN rows`, exit 0. The
fixture rebuild remains byte-identical for `food-index.sqlite.gz`,
`usda-gtins.sqlite.gz`, and `pack-manifest.json`.

### Correction — `jq -c '.[]'` is NOT incremental (measured, not assumed)

The first version of this report claimed constant memory from `jq -c`. That is
false: plain `jq` builds the whole document before the filter runs. Measured
here with `os.wait4` maxRSS:

| Input  | `jq -c '.[]'` (whole tree) | `jq -n --stream` (`fromstream`) |
| ------ | -------------------------- | ------------------------------- |
| 21 MB  | 253 MB RSS                 | **12 MB**                       |
| 105 MB | 1255 MB RSS (~12x)         | **11 MB**                       |

So the production Branded leg would have needed roughly 24 GB on a 7 GB runner
— the exact OOM finding 3 named, merely moved from Node into jq. The workflow
now probes the wrapper depth from the first stream event
(`first(inputs) | .[0][0]` → 1 for a bare array, 2 for `{"BrandedFoods":…}`)
and re-reads through `fromstream($depth|truncate_stream(inputs))`. Verified on
a 21 MB fixture: 100,000 rows, byte-identical to the whole-tree output, at
11-12 MB RSS; and on 105 MB: 500,000 rows, exit 0. The production build itself
still has not been run against the real 2 GB archive — what is verified is the
mechanism and its memory profile at 5% of that size, not the archive.

## Checks run (after the last edit, on the committed tree)

| Command                                                                                                        | Result                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx vitest run` in `apps/api`                                                                                 | 21 files, **188 passed / 3 skipped** (incl. 31 in `offline-food-index.test.ts`)                                                                                                                                                                     |
| `npx vitest run` in `apps/web`                                                                                 | 11 files, **46 passed**                                                                                                                                                                                                                             |
| `npx vitest run` in `packages/shared`                                                                          | 9 files, **93 passed**                                                                                                                                                                                                                              |
| `npx nx run-many --target=test --skip-nx-cache`                                                                | shared/web/api green; **light-phone:test fails** — pre-existing/environmental (see below)                                                                                                                                                           |
| `npx tsc --noEmit` in `apps/api`                                                                               | clean                                                                                                                                                                                                                                               |
| `npx tsc --noEmit` in `apps/web`                                                                               | clean                                                                                                                                                                                                                                               |
| `npx nx run-many --target=build -p @healthforge/api @healthforge/web --skip-nx-cache`                          | both succeed                                                                                                                                                                                                                                        |
| `npx openspec validate --all --strict`                                                                         | **20 passed, 0 failed**                                                                                                                                                                                                                             |
| `npx biome check apps/api/src apps/web/src packages/shared/src scripts tools .github --diagnostic-level=error` | no errors (warnings only, incl. pre-existing `noNonNullAssertion` in untouched files)                                                                                                                                                               |
| `npx biome check . --diagnostic-level=error`                                                                   | **3 pre-existing format errors** on files P14 does not touch: `docs/v2-decisions-2026-12-02.md`, `openspec/changes/add-p14…/proposal.md`, `openspec/changes/add-p15…/proposal.md` (all three identical at the base commit, verified via `git show`) |
| `scripts/build-food-index.ts` run by hand against the fixture                                                  | 4 catalog rows / 1 GTIN row, manifest + both gz written                                                                                                                                                                                             |
| `npx nx show projects`                                                                                         | now also lists `food-index`; `nx run-many --target=test` selection unchanged (no test target on it)                                                                                                                                                 |
| workflow YAML parse (`python -c 'yaml.safe_load(...)'`)                                                        | ok                                                                                                                                                                                                                                                  |
| fixture artifact reproducibility (rebuild into a temp dir, compare sha256)                                     | `food-index.sqlite.gz`, `usda-gtins.sqlite.gz`, `pack-manifest.json` all byte-identical                                                                                                                                                             |

Notes on the two non-green items:

1. **`light-phone:test`** fails before any test runs: `mise ERROR No version is
   set for shim: java` under nx, and with a JDK forced on `PATH` Gradle then
   stops at `SDK location not found` (no `ANDROID_HOME`/`local.properties`).
   Environmental, untouched by P14, pre-existing on this host.
2. **`biome check .` format errors** are pre-existing and outside P14's files.
   I deliberately reverted a formatter run that touched
   `docs/v2-decisions-2026-12-02.md` and did not touch the P15 proposal.

## Files changed

Added: `.github/workflows/food-index.yml`,
`apps/api/src/features/foods/{bundled-loader,pack-build,pack-update}.ts`,
`apps/api/src/features/foods/fixtures/usda-food-fixture/{foundation,sr-legacy,fndds,branded}.json`

- `{food-index.sqlite.gz,usda-gtins.sqlite.gz,pack-manifest.json}`,
  `apps/api/src/offline-food-index.test.ts`,
  `packages/shared/src/schemas/packs.ts`, `scripts/{build-food-index,update-packs}.ts`,
  `tools/food-index/project.json`.

Modified: `apps/api/src/{app,trpcInit}.ts`, `apps/api/src/mcp/server.ts`,
`apps/api/src/features/foods/{router,service}.ts`, `apps/api/vitest.config.ts`
(`PACKS_DIR` forced to an absent dir so ambient packs can never leak into
tests), `packages/shared/src/schemas/{foods,index}.ts`,
`apps/web/src/components/{FoodRows,FoodSearchSheet,QuickAddForm,DataSourcesNote}.tsx`,
`apps/web/src/routes/{data,recipes}.tsx`, `apps/web/src/lib/rankLive.ts`,
their tests, `.env.example`, `docker-compose.yml`,
`docs/{sources-and-weighting,deploy-isengard}.md`,
`openspec/changes/add-p14-offline-food-index/tasks.md`.

## Owner decisions / caveats

- **`kanban_request_review` does not exist in this repo** (external board
  tool). Not run — recorded in `tasks.md` and here.
- The GTIN pack drops Branded rows whose serving has no gram basis
  (`servingSizeUnit` not g) or no energy value: a kcal/serving with no honest
  basis would be a fabricated number. Fixture includes both a kept and a
  dropped case (`9002` ml-only, `9003` no barcode).
- The workflow pins USDA archive filenames (`env:` block). Bumping them is a
  deliberate edit — the manifest's dataset versions come from the filenames
  actually downloaded, never from a scraped page.
- Packages are installed in this worktree under Node 22
  (`/usr/sbin/node` → v22.23.3); no better-sqlite3 rebuild was attempted under
  Node 26.

## Scope guardrails honoured

P15/P16/P17 not implemented, not archived. The `add-p8` / `add-p10` openspec
state from the other agent was not touched. No push, PR, or merge.

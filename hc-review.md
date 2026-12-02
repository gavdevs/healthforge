# hc-review — P14 offline food index (080cb1f, `spec/v2-research-wave`)

**Verdict: request-changes.** The core runtime design is sound and most scenarios
are genuinely covered by fixture-driven tests, but the freshness pipeline this
change ships is broken end-to-end, and the loader can crash the boot from an
artifact that passes digest verification — both contradict explicit
SHALL-requirements.

Reviewed: `git diff 9e64a08..080cb1f` against
`openspec/changes/add-p14-offline-food-index/{proposal,tasks,specs/food-search/spec}.md`,
repo conventions (Node 22 toolchain, CI never downloads USDA data, scope), and
the implementation itself. No `AGENTS.md`/`CLAUDE.md` exists in this repo; the
conventions applied are those named in the task and the workflows' own comments.

## Gate run by me (Node v22.23.3, `/usr/sbin/node`; better-sqlite3 not rebuilt)

| Command                                                                                      | Result                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                                                                                  | 4 tasks green, `light-phone:test` red — `mise ERROR No version is set for shim: java` (pre-existing host env, untouched files)                                                                                                |
| `npx vitest run` in `apps/api`                                                               | 21 files, 166 passed / 3 skipped                                                                                                                                                                                              |
| `npx vitest run` in `apps/web`                                                               | 11 files, 46 passed                                                                                                                                                                                                           |
| `npx vitest run` in `packages/shared`                                                        | 9 files, 93 passed                                                                                                                                                                                                            |
| `npx tsc --noEmit` (api, web)                                                                | clean                                                                                                                                                                                                                         |
| `npx openspec validate --all --strict`                                                       | 20 passed, 0 failed                                                                                                                                                                                                           |
| `npx biome check .` (= CI `pnpm lint`)                                                       | **4 errors**, not the 2 claimed: `docs/v2-decisions-2026-12-02.md`, `openspec/changes/add-p14…/proposal.md`, `openspec/changes/add-p15…/proposal.md` (pre-existing at 9e64a08) **plus `hc-result.md` (added by this branch)** |
| `npx nx run-many --target=build`                                                             | api + web build; `food-index:build` runs and exits 0 with **0 rows**; `light-phone:build` red (env)                                                                                                                           |
| Scope: `git diff --name-only 9e64a08..080cb1f \| grep -Ei 'add-p1[567]'`                     | none — P15/P16/P17 untouched                                                                                                                                                                                                  |
| Push/merge: branch not on `origin`, no merge commits, `origin/main` does not contain 080cb1f | confirmed no push, no merge                                                                                                                                                                                                   |

Ad-hoc checks I ran against the code (throwaway scripts, deleted afterwards):
manifest digests match both committed `.gz` files; rebuilding from the fixture
JSONs reproduces both artifacts byte-identically (`2026-12-01` and `2026-12-02`
`builtAt`); text search for the pack-only product ("granola bar", "sparkling
water") returns no bundled rows; a tampered digest yields exactly one log line
and an empty layer; **a digest-correct non-SQLite artifact throws out of
`buildApp`**; a schema-wrong SQLite artifact throws `no such table: foods_fts`;
an absent artifact with an old manifest is reported `corrupt` **and** logs
"still serving".

## Findings, most severe first

### 1. CRITICAL — the scheduled rebuild resolves its paths inside `apps/api`, so it builds nothing and cannot publish; it also deletes the release before creating it

`.github/workflows/food-index.yml:77-82` (build), `:90-94` (publish);
same defect in `tools/food-index/project.json:9,16`.

`run:` steps execute at the repo root, but `pnpm --dir apps/api exec …` changes
the process cwd to `apps/api` (verified: `pnpm --dir apps/api exec node -e
"console.log(process.cwd())"` → `…/apps/api`). The script therefore resolves
`--input data/usda-downloads` to `apps/api/data/usda-downloads` (absent; the
download step wrote `data/usda-downloads` at the repo root) and `--out data/packs`
to `apps/api/data/packs`. Reproduced verbatim:

```
build-food-index: no data/usda-downloads/foundation.json — treated as an empty dataset
… ×4
build-food-index: 0 catalog rows, 0 GTIN rows → ./data/packs
```

The publish step then references repo-root `data/packs/*`, which was never
written. Worse, `gh release delete food-index --yes --cleanup-tag || true` runs
_before_ `gh release create`, so each scheduled run destroys the rolling release
and then fails to recreate it [INFERENCE on `gh`'s missing-asset behavior; the
path mismatch is verified]. Every weekly run leaves hosts with a 404 manifest
until someone re-runs by hand. The same cwd bug makes `nx run food-index:build`
write to `apps/api/data/packs` while the loader reads `./data/packs` from the
server cwd — locally built packs are never served. `scripts/update-packs.ts`
run through the nx `update` target has the identical mismatch.

Smallest fix: drop `--dir apps/api` and invoke the scripts by their workspace
path (`pnpm exec tsx scripts/build-food-index.ts …` — tsx is a root-resolvable
dev dependency), or make the paths absolute (`$GITHUB_WORKSPACE/data/...`) and
have the nx targets `cd` to the workspace root explicitly. Move the
`gh release delete` after a successful `gh release create` under a new tag (or
publish with `gh release upload --clobber`) so a failed run cannot remove the
current release.

### 2. HIGH — a digest-verified artifact that is not the expected schema crashes the boot

`apps/api/src/features/foods/bundled-loader.ts:154-166` and `:284-288`.

`new Database(path, { readonly: true, fileMustExist: true })` is lazy; a
non-SQLite or wrong-schema file opens fine and fails later. The `prepare()`
calls at :284-288 sit outside every `try/catch`, so the failure escapes
`loadBundledPacks()` → `buildApp()` → `index.ts` never reaches `serve()`.
Reproduced (files with a manifest whose `bytes`/`sha256` match the artifact):

```
BOOT THREW: no such table: foods_fts       (valid SQLite, wrong schema)
THREW: file is not a database              (gzip of non-SQLite bytes)
```

The spec (`specs/food-search/spec.md:28-33`) says the layer "SHALL never crash
the boot", and the proposal's "missing or corrupt file logs one honest line and
the app runs" is the whole point of the verification. Digest verification
protects against tampering, not against a bad release: a build regression that
emits a renamed table or a truncated (yet digested) file takes the server down.

Smallest fix: wrap the four `prepare()` calls (and the artifact open) in one
`try/catch`; on throw, `db.close()`, log the single line, and return
`missingStatus(..., 'unexpected schema')`. Also wrap the prepared statements'
execution inside `search()`/`detail()` so a late error degrades to `[]`/`null`
instead of a tRPC 500.

### 3. MEDIUM — "still serving; age is freshness, not correctness" is logged for artifacts that are not serving

`bundled-loader.ts:276-280` (loop) with `staleLine` at `:181-188`.

`staleLine()` only looks at `manifest.builtAt`; it never checks the artifact's
state. With the artifacts absent/corrupt and an old manifest, the loader emits
four lines, two of them claiming the dead layer "still serving". Reproduced:

```
offline food layer: food-index.sqlite.gz is absent — the bundled foodIndex layer is off
offline food layer: usda-gtins.sqlite.gz is absent — the bundled gtins layer is off
offline food layer: bundled foodIndex was built 335 days ago (…) — still serving; age is freshness, not correctness
offline food layer: bundled gtins was built 335 days ago (…) — still serving; age is freshness, not correctness
```

That is dishonest operational output and contradicts "one honest log line".
Fix: `if (index.status.state === 'serving')` / same for `gtins` around the
`staleLine` call.

### 4. MEDIUM — an absent file is reported as `state: 'corrupt'`

`bundled-loader.ts:97` + `:123` (and the other `missingStatus` call sites at
`:133,140,148,160`).

`missingStatus()` sets `state: file === null ? 'missing' : 'corrupt'`, but
`openArtifact` passes `art.file` (non-null) for the absent-file branch.
Reproduced status: `{"state":"corrupt","reason":"file is absent",…}`. The Data
page (`apps/web/src/routes/data.tsx:210`) prints exactly that: a never-downloaded
pack reads "corrupt", which is the wrong story and will send the owner debugging
a digest that is fine.

Smallest fix: pass `null` as `file` in the absent-file branch (the manifest's
`art.file` can still be shown elsewhere), or derive `state` from the branch
instead of from `file === null`.

### 5. MEDIUM — `searchLive`'s barcode branch never consults the pack, so one barcode code path still runs the pre-P14 chain

`apps/api/src/features/foods/service.ts:752-773` (barcode branch of
`searchLive`), reached from MCP `search_foods` with a numeric query
(`apps/api/src/mcp/server.ts:462-463`).

`resolveBarcode` implements cache → pack → FatSecret → OFF correctly, and the
web sheet routes scanned/typed codes through it (`FoodSearchSheet.tsx:109-115`,
`liveEnabled` is false when a barcode parses). But `searchLive` keeps its own
P8 "section-shaped barcode view" and its chain is FatSecret → OFF only — no
cache hop, no pack hop. So `search_foods({query: "012345678905"})` cannot see a
product the pack holds, while `lookup_barcode` returns it. The acceptance focus
"barcode chain order cache→pack→FatSecret→OFF" holds for one of the two
existing chain implementations.

Fix: in the `barcode` branch consult `packs?.gtins?.lookup(trimmed)` first (and
`searchFoodRows` for the cache hop) and shape it as a pack row, or delete the
duplicate chain and build the section from `resolveBarcode({cache: false})`.
No test covers this path today.

### 6. MEDIUM — nothing refuses an empty or degenerate catalog before it replaces a good one

`apps/api/src/features/foods/pack-build.ts:75` (missing input → empty dataset,
build still succeeds) and `:305-306` (rows written to the manifest as-is);
`apps/api/src/features/foods/pack-update.ts:64-83` (swap gates on digest only).

Reproduced: `nx run food-index:build` with no input files exits 0 and writes
`pack-manifest.json` with `foodIndex.rows: 0`, `gtins.rows: 0`. `update-packs`
verifies digests and renames — so a broken weekly build (missing dataset, a
partial `readDataset`, a schema drift that drops all rows) is published and
swapped in, silently turning the offline layer into "always empty". Digest
verification proves integrity, not usefulness, and `staleLine` will call such a
pack fresh.

Smallest fix: throw from `buildFoodIndex` when `catalogRows.size === 0` or when
a required dataset file is absent (log-and-skip is fine for a _partial_ dataset,
not for all four), and have `updatePacks` reject a manifest with a zero-row
artifact ("refusing the swap: catalog has 0 rows").

### 7. LOW — `hc-result.md` is committed and breaks CI's lint step; `tasks.md` undercounts the lint errors

`hc-result.md` (added in fade432, on this branch), `tasks.md:71-73`.

`pnpm lint` is `biome check .`; it now reports 4 errors, one of them the
committed work log (`hc-result.md format`). The pre-existing-only claim in
`tasks.md` and `hc-result.md` ("two pre-existing format errors") is also wrong
on two counts: `openspec/changes/add-p14…/proposal.md` is a third pre-existing
failure. CI's `checks` job runs `pnpm lint`, so this branch is red on a file the
change itself added.

Fix: don't commit the work log (it is session narrative, not a repo artifact),
or run the formatter on it; correct the claim to "three pre-existing errors".

### 8. LOW — a bundled selection writes `searchText: brand` and loses the artifact's aliases

`service.ts:296` (`searchText: bundled.brand ?? ''`), while the artifact stores
`search_text` (common names, additional descriptions, brand) in
`pack-build.ts:116-121` and the loader never exposes it (`BundledFood` has no
`searchText`).

Caching a bundled food through the ordinary upsert therefore gives the cached
row a thinner FTS text than the live path (`draftToInsertValues` carries
`draft.searchText`). Alias-only queries ("diced", a common name) then keep
answering from the bundled lane instead of "your foods" — cosmetic, but the
row is the same identity and should not change what it matches by being picked.

Fix: add `searchText` to `RawBundledRow`/`BundledFood` (`SELECT *` already
returns the column) and pass `bundled.searchText` here.

### 9. LOW — dead code / unused exports added by the change

- `pack-update.ts:109-117` `localManifest()` — exported, no caller, no test.
- `packages/shared/src/schemas/packs.ts:73-80` `PackBarcodeHitSchema` — the
  loader's return value is never parsed/validated with it; the type is inferred
  from it only.
- `bundled-loader.ts:44-46` `BundledGtins.rows` — never read by any caller.

Remove, or use `PackBarcodeHitSchema.parse()` at the artifact boundary (which
would also catch a bad pack row early).

### 10. LOW — the bundled FTS query runs twice per keystroke

`service.ts:213-231` (`searchLocal` → `packs.search(query, limit)`) and
`service.ts:741-744` (`searchLive` → `packs.search(trimmed, 20)` for the
collapse set). The sheet calls both procedures for every keystroke, so the
~7 ms FTS5 query is paid twice plus the local `food_fts` query. Fix: have the
barcode branch/collapse reuse the rows the client already got from
`searchLocal`, or memoise `packs.search` per query.

### 11. LOW — the coach instructions still describe the pre-P14 barcode chain

`apps/api/src/mcp/server.ts:83` (`BARCODES: … (cache → FatSecret GTIN-13 → Open
Food Facts)`). The `lookup_barcode` tool description was updated
(`server.ts:495-499`), but the always-on instructions the model reads first
still omit the pack rung — the model may skip `lookup_barcode` for a code whose
only answer is the pack. Budget allows it: `COACH_INSTRUCTIONS.length` is 1611
vs the 2000-char test at `apps/api/src/mcp/mcp.test.ts:140`.

Fix: `cache → bundled USDA GTIN pack → FatSecret → OFF; a pack answer is
kcal-only — offer the quick entry, and continue for full macros`.

## Non-blocking note

**Quick entry stores 0 g for macros the pack never carried.** `QuickAddForm.tsx:101-108`
sends `Number(protein) || 0` (same for carbs/fat) and `diary.protein_g` is
`notNull().default(0)` (`apps/api/src/db/schema.ts:107`), so the "kcal only — no
macro data" entry lands in the diary indistinguishable from a genuinely
zero-protein food; `offline-food-index.test.ts:446-455` pins those zeros. The
pack payload itself is honest (no macro keys at all) and `PackFoodRow` says
"kcal only — no macro data", so the spec's "never zeros" requirement is met at
the answer; the diary model simply cannot express "unknown". Worth an explicit
owner decision (nullable diary macros) rather than a silent default, but it is
pre-existing schema and out of P14's stated scope.

## What checked out

- **sha256 + size verification**: compressed bytes hashed, size compared, one
  log line, layer empty on tamper (`bundled-loader.ts:111-162`; test
  `offline-food-index.test.ts:169-186`). No TOCTOU (hash is computed on the
  buffer that was read).
- **Graceful degradation for missing/corrupt/digest-mismatch**: no throw for
  those cases (only the schema case above), search/lookup/packStatus all return
  empty shapes.
- **Text search never returns pack rows**: separate artifact, single consumer
  (`service.ts:463`); Branded rows are filtered out of the catalog by
  `USDA_LAB_DATA_TYPES` (`pack-build.ts:212`). Verified with the fixture.
- **kcal-only honesty in the payload**: `PackBarcodeHit` has no macro fields;
  `food: null`, `packOnly: true`, explicit note (`service.ts:468-480`);
  `skipPack` continues the live chain and caches the full row (test at `:330-362`).
- **Same-identity collapse, no cross-source dedupe**: `searchLocal` filters
  cached fdcIds, `searchLive` drops live USDA rows by `sourceRef`,
  `rankLive` collapses at the USDA rank and never touches other sources
  (`rankLive.ts:43-63`; tests at `rankLive.test.ts:117-140`).
- **Portions ride P12 semantics**: artifact `{name, grams}`, `foodPortions`
  answers from the artifact with `cached: true`, empty stays empty
  (`service.ts:537-574`; test at `:212-288`).
- **Fixture artifacts are not USDA downloads**: tiny USDA-shaped JSONs drive the
  real builder; rebuilding reproduces both committed `.gz` files byte-for-byte
  and the manifest's digests match the files on disk. `ci.yml` is untouched —
  only the scheduled workflow touches USDA.

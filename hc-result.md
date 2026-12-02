# hc-result — add-p18-band-equipment

**Outcome: DONE** (review fixes applied; one environment note, resolved — see Checks)

**Branch:** `spec/v2-band-equipment`
**Commit:** `5fec0a9d93` — "P18 band equipment: force-curve stacks, Simpson volume, honest fences" (base, 17 paths) + the review-fix commit ("P18 review fixes: upgrade-path migration, re-save snapshot rule, export coverage", 16 paths) + the follow-up tightening commit ("P18 follow-ups: v2 export fence, honest band misses, docs shape wording", 6 paths) on top of it — `git log` for their shas. Not pushed; no PR; merge gate untouched.

## What was built

- **Migration 0008** (`equipment` table: label, kind, flattened band force-spec columns) + drizzle schema; `workout_logs.exercises` JSON set shape extended additively — pre-P18 logs parse as equipment-less sets (test-pinned).
- **`packages/shared/src/utils/bands.ts`** — pure math: `bandForceCurveAt` (linear between spec points, clamped), `stackForceCurve` (doubled = ×2 at every point), `bandSetVolume` (composite Simpson 1/3, 64 panels, joules), `bandMeanForce`, `forceRangeKgLabel`; `NEWTONS_PER_KG = 9.80665` is the one kg↔N conversion.
- **Schemas** (`packages/shared/src/schemas/workouts.ts`): `EquipmentKindSchema`, `BandSpecSchema` (refined: maxForce ≥ minForce, maxElongation > rest), `Create/UpdateEquipmentSchema`, `BandStackSchema` (`stack[] {equipmentId, doubled}` + required `romMm`); `LoggedSetSchema` gains optional `equipment`, `meanForceN`, `volumeJ` — `volumeJ` nonnegative (0-rep band sets store honest zero), `meanForceN` positive; log-level refine refuses a set carrying both a weight and a stack ("a set is one kind of load"). `WorkoutStatsView` gains `bandVolume` series.
- **Equipment feature** (`apps/api/src/features/equipment/{service,router}.ts`): CRUD via tRPC `equipment.{list,create,update,delete}`; list sorted bands-by-minForce-then-label; update refuses a band losing its spec and a non-band gaining one; `resolveStack` resolves a stack to specs at log time.
- **Workouts service**: `snapshotBandSets` computes `meanForceN`/`volumeJ` at log time and strips client-sent snapshot fields from weight sets; the replace path preserves unchanged sets' stored snapshots (re-save of an identical session never re-derives against a later spec edit — test-pinned); underspecified stacks store `null`, not zero; `workoutStats` fences band sets out of tonnage/e1RM/best-set entirely and emits the separate `bandVolume` series.
- **Export/import** (`packages/shared/src/schemas/data.ts`, `apps/api/src/features/data/service.ts`): envelope version 2; `equipment` rides in `tables` (convention-ordered before `workout_logs`; no FK). v1 envelopes (no `equipment` key) still import — the importer defaults the absent table to empty (round-trip + v1 tests).
- **Web** (`apps/web/src/routes/workouts.tsx`): session logger band-mode toggle with stack multi-select, per-band doubled toggle, ROM field, per-set-row live volume estimate (each row's own reps, not the session's largest); kg input hidden in band mode (nothing typed-then-discarded); band-volume line chart labeled "estimate — from band specs · band sets never enter the weight PRs above"; owner equipment list with add/remove (kg-printed inputs → newtons). `data.tsx` import preview tolerates a v1 envelope's missing `equipment` table.
- **Docs:** `docs/band-equipment.md` — the model in one page (linear basis, doubling, Simpson, snapshot rule incl. re-save semantics, fences, worked example).
- **tasks.md:** all 10 checkboxes checked; the gate line notes `kanban_request_review` runs on the factory host.

## Review fixes (this pass — every hc-review.md finding)

- **F1 (BLOCKER)** — 0008's journal `when` predated 0007's, so drizzle's migrator (`last applied < folderMillis`) silently skipped 0008 on every upgraded database. Re-dated to `1796018400000` (> 0007's `1796014800000`); added an upgrade-path test that builds 0000–0007 in a temp folder, migrates a file DB (asserts 8 rows, no `equipment`), then re-migrates with the shipped folder (9 rows, `equipment` present, `user_version` 8). `migrations.test.ts` 8/8.
- **F2 (HIGH)** — the replace path re-derived snapshots on every re-save, so a spec edit followed by a note fix rewrote logged volume. Added `sameSnapshotBasis`/`preserveSnapshots` (stack + ROM + reps (+kg) unchanged at the same exercise name/position → keep stored `meanForceN`/`volumeJ`). New test: identical re-post keeps volume byte-identical and one `workout_logs` row; a reps change re-derives. `band-equipment.test.ts` 9/9.
- **F3 (HIGH)** — export omitted the user's equipment entirely; the envelope schema also refused to ever grow. `EXPORT_VERSION` → 2, `equipment` added to `EXPORT_TABLES`, envelope accepts version 1|2 with `tables.equipment` optional; importer defaults the absent key to `[]`. Tests: band spec survives export→import byte-identical (id preserved — logged stacks resolve), and a v1-shaped envelope still imports. `data.test.ts` 4/4.
- **F4 (MEDIUM)** — `volumeJ` was `.positive()`, rejecting the honest 0 of a 0-rep band set (`bandSetVolume` returns 0 for reps ≤ 0). Now `.nonnegative()`; `meanForceN` stays positive. Test: 0-rep set stores `volumeJ` 0, real `meanForceN`, and re-parses through `LoggedSetSchema`.
- **F5 (MEDIUM)** — lint. Biome's formatter rewrite of `proposal.md` was accepted this time (last session's revert was exactly the red), and `tasks.md`'s gate checkbox no longer claims `kanban_request_review` ran here. `biome check .` exits 0 (83 warnings remain — all pre-existing baseline, e.g. `noNonNullAssertion` in untouched files; the earlier hc-result claim that the baseline had "1 error" was wrong — the reviewer's clean-baseline verification was correct).
- **F6 (MEDIUM)** — spec's property list claimed "volume scales linearly … with ROM", false for a rising curve. Amended to "volume scales linearly with reps, non-decreasing in ROM (quadratic for a rising curve)" — body kept under the 500-char requirement limit, so `openspec validate --all --strict` stays 17/17. Property tests unchanged (exact linearity already pinned only on a flat-force stack).
- **F7 (LOW)** — weight sets could carry client-sent `meanForceN`/`volumeJ` into storage. `snapshotBandSets` now strips both on the no-equipment branch. Test: a smuggled `volumeJ: 9999` comes back undefined.
- **F8 (LOW)** — the preview showed one "≈N J per filled set" number built from `Math.max` reps across all rows, mislabeled for any non-max row. Replaced with a per-set-row estimate computed from that row's own reps.
- **F9 (LOW)** — dead code deleted: `bandSpecById` (equipment service, exported, never called) and `emptyBandSpec` (web; an invalid `BandSpec` rendered "0–0 kg" had it ever fired). The call site now uses the type-narrowed real spec.
- **F10 (LOW)** — band-mode set rows rendered a kg input that `save()` hard-coded to 0, silently discarding typed values. The field is now hidden in band mode.

## Checks run (exact results — this pass, after the last edit)

- `pnpm exec nx run-many --target=test --projects=shared,api,web --skip-nx-cache`: **exit 0, 3 tasks succeeded.** Per-project vitest (same runner, no cache): **shared 10 files/108 passed; api 21 files/161 passed + 3 skipped (pre-existing skips); web 11 files/43 passed.** (+5 api tests over base: migration upgrade-path, re-save snapshot, export round-trip, 0-rep volume, weight-set strip.)
- `biome check .`: previously committed with **1 format error in hc-result.md itself** (biome rewrites `*v2*` → `_v2_`), so the earlier "exit 0" claim at that commit was false — round-2 F1. Fixed (`biome check --write hc-result.md`) and re-verified: **exit 0**; the remaining "83 warnings + 1 info" are pre-existing baseline hits in untouched files, none from this change.
- `tsc --noEmit -p apps/api`: **clean.** `tsc --noEmit -p apps/web`: **clean.** (`-p packages/shared` is not a valid gate — composite rootDir; the api/web projects type it transitively and are clean.)
- `openspec validate --all --strict`: **17 passed, 0 failed.**
- `apps/light-phone` `:app:testDebugUnitTest` (gradle, `temurin-17`, `sdk.dir=/home/gav/android-sdk` — local.properties, gitignored): **BUILD SUCCESSFUL** — 62 tasks, 18 executed + 40 from cache on first run, green. (The base commit's "environment gap" no longer applies: the SDK is present once `local.properties` exists; P18 touches no Kotlin code.)
- Round-2 re-run (after the 8 fixes): `nx run-many --target=test --skip-nx-cache` **exit 0, 5 tasks green** (light-phone:prep, light-phone:test — gradle BUILD SUCCESSFUL, shared, api, web); per-project vitest: **api 161 passed + 3 skipped, web 43 passed** (shared unchanged at 108); `biome check .` **exit 0**; `tsc` api + web **clean**; `openspec validate --all --strict` **17/17**; the migrations upgrade-path test re-run green after the journal edit (**8/8**).

All pnpm/nx/vitest/tsc/biome/openspec commands ran under system Node 22 (`mise exec node@22 -- …`); better-sqlite3 was never rebuilt under Node 26.

## Notes / deviations

- **"Volume ∝ ROM"** — exact linearity holds only on a flat-force stack (minForce = maxForce); a rising curve makes work quadratic in ROM. Property tests pin linearity on the flat stack plus monotonicity in ROM; the spec text now says exactly that (F6).
- `nx --no-cache` is ignored by this nx version; used `--skip-nx-cache` (output: "Cache: Skipped").
- `hc-review.md` is the reviewer's file at the worktree root; left uncommitted.

## Follow-up tightening (second review pass)

- **v2 envelopes must carry `equipment`** — a `.superRefine` refuses a _v2_ file missing the equipment table (corrupt export, not an old one); the v1 tolerance path stays. Tested.
- **Band mode can log an honest miss** — the web save path dropped 0-rep rows as "skipped", making F4's honest zero unreachable from the app. Typed 0-rep band sets now save; blank rows still skip; weight mode and the save-enable gate match.
- **proposal.md / tasks.md wording aligned** — both describe the shipped set shape (`equipment { romMm, stack[] }`, not `equipmentIds[]`) and the pinned ROM property (linear on a flat-force stack, non-decreasing otherwise), matching spec.md's F6 amendment.

## Second-round review (hf-p18-rev1) — all 8 findings addressed

- **R2-F1 (MEDIUM, false lint claim)** — the committed hc-result.md itself failed `biome check .` (biome rewrites `*v2*` → `_v2_`), so the "exit 0" claim at `ae398fb` was false. Formatted (`biome check --write`), the claim corrected above, and the gate re-verified: exit 0 (83 warnings + 1 info are pre-existing baseline hits in untouched files).
- **R2-F2 (MEDIUM, stale spec shape)** — spec.md's ADDED requirement now says `equipment { romMm, stack[] }` with per-band `equipmentId` + `doubled` entries, matching `BandStackSchema`; openspec 17/17 after the edit.
- **R2-F3 (LOW, unreachable spec correction)** — `EquipmentSection` now has an edit affordance: `edit` loads the band's spec into the form (kg-printed), `save correction` calls `equipment.update` (the snapshot rule's assumed correction path: logged volumes keep their snapshots, future sets use the new numbers), with cancel. `remove` gained a confirm naming the basis-blanking consequence for logged stacks.
- **R2-F4 (LOW, stale docs shape)** — docs/band-equipment.md now shows `equipment { romMm, stack[] }` with `{ equipmentId, doubled }` entries.
- **R2-F5 (LOW, silent weight-shaped saves)** — a band-mode draft with no stack or bad ROM is skipped whole on save instead of shipping kg-0 weight rows into the wrong leaderboard; weight mode unchanged.
- **R2-F6 (LOW, journal version)** — 0008's `"version": "7"` aligned to `"6"` like every sibling (migrator keys on tag/when only); the upgrade-path test re-run green (migrations 8/8) after the change.
- **R2-F7 (LOW, meanForceN never rendered)** — the collapsed session summary now renders each band set as `N reps (V J, mean X kgf — estimate, from band specs)` when a basis exists; kg-converted via `NEWTONS_PER_KG`.
- **R2-F8 (LOW, missing estimate label)** — the same summary line carries the "estimate, from band specs" qualifier the proposal requires wherever band volume appears.
## Decisions needed (owner)

- **The export version question (F3), decided:** version bumped to 2 with v1 still importable, rather than freezing v1. Rationale: an old owner backup must restore; a fresh export must carry the user's equipment (it is user-authored data, like diary rows). The v1 path is test-pinned.
- Push, `kanban_request_review`, and the merge gate remain factory-host actions; nothing here needs an owner decision.

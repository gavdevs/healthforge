# hc-result — add-p15-mcp-approval-contract (P15)

**Outcome:** done, review round addressed. Implemented, verified, and committed
on `spec/v2-research-wave`: `1470261` (feature), `ba36e79` + `dc11910`
(tasks tick + tidy + report), `e114259` (re-run note), then the review round:
`e8e0e0e` (findings 1-5 fixes) and `84e70e4` (hc-result update). No push, no
PR, no merge. No openspec dir archived. The sibling `v2-band-equipment`
worktree was not touched.

## What shipped

- **Contract table (`TOOL_CONTRACTS`, new file
  `packages/shared/src/schemas/mcp-contract.ts`, exported via
  `@healthforge/shared/schemas`):** one row per tool — effect class
  (read / write / destructive), confirmation demand (none / dry_run /
  confirm), retry behavior, refusal boundary. Base surface has 19 rows;
  the 2 mealforge bridge tools live in a separate `BRIDGE_TOOL_CONTRACTS`
  table so the bridge-off block stays the 19-tool surface (the
  every-tool-classified test asserts the union).
- **Instructions block is now a projection of the table**
  (`apps/api/src/mcp/server.ts`): the hand-written IDEMPOTENCY paragraph is
  gone; CONFIRM / DRY RUN / per-tool retry lines render from
  `contractParagraph()`, and the bridge RECIPES paragraph renders from
  `bridgeParagraph()`. Budget holds: base 1778 chars, bridge variant 1980
  chars (<2,000 unit-tested in both `mcp.test.ts` and `recipes.test.ts`).
  Refusal boundaries retained verbatim: never invent kcal, never log an
  unmentioned date, never edit history without confirmation, no medical
  advice, photos unreachable over MCP.
- **`confirm` on the destructive tools** — `complete_nutrition_plan` /
  `complete_workout_plan` declare a `confirm` boolean in their schema
  (`.describe()`-ed). Omission or `false` refuses with `isError` naming the
  effect ("archives the active plan/block; history preserved") and writes
  nothing. Same service calls underneath; tRPC equivalents untouched.
- **`dry_run` on the plan pushes** — `push_nutrition_plan` /
  `push_workout_plan` accept optional `dry_run: true`: the payload is
  validated through the exact same shared Zod schema as a real push, then the
  preview returns `{ dryRun: true, wouldArchive: {planId, name, weekStart |
  startDate} | null, incomingSummary: {…computed week dates, per-day resolved
  targets / dated session grid…}, nextSequence }` with zero writes. Real push
  behavior is unchanged. `assertExerciseIds` was exported from
  `workouts/service.ts` and is called in the dry-run path so an unknown
  exerciseId fails identically dry and wet.
- **`docs/mcp-write-contract.md`** — the written contract of record: effect
  classes, confirmation demands (with the handler-refusal note), refusal
  boundaries, the full 19-tool table + 2 bridge-tool table, and the dry-run
  payload shape.
- **`skills/health-coaching/SKILL.md`** — push sections now teach the
  dry-run → propose → owner "yes" → push loop and the `confirm: true`
  discipline for completions; logging guidance unchanged.
- **Tests** (`apps/api/src/mcp/mcp.test.ts`) — new `P15 approval contract`
  describe block: unconfirmed-completion refusals on both tools (incl.
  `confirm: false`) with plan tables untouched, confirmed completion path,
  nutrition dry-run → real push committing exactly the named plan,
  workout dry-run session grid, `wouldArchive: null` with no active plan,
  dry/wet payload parity (schema-level perDay-week violation AND unknown
  exerciseId). Existing Sunday-loop / workout-block tests updated to pass
  `confirm: true`. Contract-row classification test pins registered tools ==
  classified tools.

## Review round (hc-review.md P15, request-changes) — ADDRESSED

| #   | Severity | Finding                                                                                                                         | Fix applied                                                                                                                                                                                           |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | MEDIUM   | The nutrition dry-run test captured its baseline AFTER the dry run (a dry-run write would go unnoticed); only one table checked | Baseline `beforeNutrition`/`beforeWorkout` captured BEFORE the dry run; byte identity of BOTH tables asserted right after the dry run; final `!== beforeNutrition` assertion kept after the real push |
| 2   | LOW      | Bridge-off classification did not cover bridge-on (a future unclassified bridge tool would pass)                                | AC6 (recipes.test.ts) now asserts `tools/list` == union `[TOOL_CONTRACTS, BRIDGE_TOOL_CONTRACTS]` — an unclassified bridge tool fails the test                                                        |
| 3   | LOW      | `nextSequence` = MAX(id)+1 would under-predict if rows were ever deleted; doc stated an unenforced invariant                    | Both dry-runs now read `sqlite_sequence` (`MAX(seq)`, monotone AUTOINCREMENT high-water mark) + doc reworded ("prediction, not reservation")                                                          |
| 4   | LOW      | The doc was a hand-edited rendering, already drifted in 2 cells (log_weight, import_mealforge) with no parity test              | 2 drifted cells fixed + NEW `mcp-contract-doc.test.ts` (3 tests): parses the doc's markdown tables and compares them cell-by-cell to the shared rows — no drift possible anymore                      |
| 5   | LOW      | Delta spec pinned 20 tools (actually 19 base + 2 bridge)                                                                        | Delta spec: "19 base tools, +2 mealforge-bridge tools when the bridge is configured, pinned by test"                                                                                                  |
| 6   | INFO     | Lint baseline: `hc-result.md` added 1 markdown-format error                                                                     | Fixed: `biome format --write hc-result.md` (0 errors now) — remaining repo errors are pre-existing P14/prose files                                                                                    |

## Checks run (all with system Node 22, `PATH=/usr/sbin:/usr/bin:$PATH`)

| Check                                                  | Command                                                                             | Result                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API MCP+recipes tests                                  | `npx vitest run src/mcp/mcp.test.ts src/recipes.test.ts` (apps/api)                 | 34 passed                                                                                                                                                                                                                                                                   |
| Full test matrix, no cache                             | `pnpm exec nx run-many --target=test --exclude=light-phone --skip-nx-cache`         | 3 tasks succeeded — api 188 passed/3 skipped, web 46 passed, shared 93 passed                                                                                                                                                                                               |
| Typecheck api                                          | `npx tsc --noEmit` (apps/api)                                                       | clean (exit 0)                                                                                                                                                                                                                                                              |
| Typecheck web                                          | `npx tsc --noEmit` (apps/web)                                                       | clean (exit 0)                                                                                                                                                                                                                                                              |
| Lint (changed files)                                   | `npx biome check <9 P15 files>`                                                     | 0 errors; 7 warnings (6 `noNonNullAssertion` + 1 `noUnusedVariables` `MIGRATIONS` — all pre-existing at HEAD `942fc39`)                                                                                                                                                     |
| Lint (repo)                                            | `npx biome check .`                                                                 | 5 errors / 84 warnings — all in pre-existing P14/prose files; baseline at base commit is 5 errors, so no new errors introduced                                                                                                                                              |
| OpenSpec                                               | `npx openspec validate --all --strict`                                              | 20 passed, 0 failed                                                                                                                                                                                                                                                         |
| Post-commit re-run                                     | `nx run-many --target=test --exclude=light-phone --skip-nx-cache` (after `ba36e79`) | 3 tasks succeeded                                                                                                                                                                                                                                                           |
| **Literal `pnpm test` (all 4 projects, no exclusion)** | `pnpm test` (no cache)                                                              | **5 tasks: 5 succeeded** — shared 93, web 46, api 191 passed/3 skipped (22 files incl. new doc-parity), light-phone gradle `testDebugUnitTest` BUILD SUCCESSFUL                                                                                                             |
| light-phone note                                       | —                                                                                   | First `pnpm test` failed: `SDK location not found` (no `local.properties`/`ANDROID_HOME` in THIS worktree — the file is git-ignored). Fixed by copying `local.properties` (`sdk.dir=/home/gav/android-sdk`) from the main checkout. Host-env setup issue, not a code issue. |

## Notes for the owner

- **Concurrent P14 work in this worktree:** while I worked, P14 round-3
  fixes (`2e4b24d`, `942fc39`) landed from the parallel P14 reviewer session
  (terminal `hf-p14-rev2`), and `hc-review.md` still has uncommitted P14
  edits. I staged and committed only my seven P15 files;
  `hc-review.md` is left modified-uncommitted for the P14 session.
- **Design note (spec wording vs. shipped mechanism):** the delta spec says
  the completions SHALL "require `confirm: true`". A schema-required
  `confirm` makes the SDK throw a JSON-RPC `-32602` validation error before
  the handler — the client does not get an `isError` result the model can
  self-correct from, which the spec's own scenario demands. I therefore
  declare `confirm` optional-with-`.describe()` in the schema and enforce the
  demand in the handler, which returns `isError` naming the effect and writes
  nothing. `docs/mcp-write-contract.md` documents this explicitly. Flagging
  in case the owner wants a strict-schema interpretation instead.
- The instructions block is 1,778 chars (base) / 1,980 chars (bridge) against
  the 2,000 budget — ~20 chars of headroom on the bridge variant. If a future
  phase adds tools, the projection may need tightening first.

## Files changed (commit `1470261`)

- `packages/shared/src/schemas/mcp-contract.ts` (new)
- `packages/shared/src/schemas/index.ts` (export)
- `apps/api/src/mcp/server.ts`
- `apps/api/src/mcp/mcp.test.ts`
- `apps/api/src/features/workouts/service.ts` (export `assertExerciseIds`)
- `docs/mcp-write-contract.md` (new)
- `skills/health-coaching/SKILL.md`

## Owner decisions needed

None blocking. The one judgment call (handler-side `confirm` refusal vs.
schema-required) is documented above and in the contract doc; reversing it is
a two-line change if the owner prefers strict-schema semantics.

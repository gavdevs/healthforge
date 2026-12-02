# hc-result — add-p15-mcp-approval-contract (P15)

**Outcome:** done + review round traité. Implémenté, vérifié, et commité sur
`spec/v2-research-wave` : `1470261` (feat), `dc11910` (report), `ba36e79`
(tasks tick + tidy), `e114259` (re-run note), puis la review round :
`<commit fixes>` (findings 1-5 du review) et `<commit doc>` (hc-result). No
push, no PR, no merge. No openspec dir archived. The sibling
`v2-band-equipment` worktree was not touched.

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

## Review round (hc-review.md P15, request-changes) — TRAITÉ

| #   | Sévérité | Finding                                                                                                                            | Fix appliqué                                                                                                                                                                                   |
| --- | -------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | MEDIUM   | Le test nutrition dry-run capturait sa baseline APRÈS le dry run (un write du dry run passait inaperçu) ; une seule table vérifiée | Baseline `beforeNutrition`/`beforeWorkout` capturée AVANT le dry run ; identité byte des DEUX tables assertée juste après le dry run ; le `!== beforeNutrition` final reste après le vrai push |
| 2   | LOW      | La classification bridge-off ne couvrait pas le bridge-on (un futur outil bridge non classifié passait)                            | AC6 (recipes.test.ts) asserte `tools/list` == union `[TOOL_CONTRACTS, BRIDGE_TOOL_CONTRACTS]` — un outil bridge non classifié échoue                                                           |
| 3   | LOW      | `nextSequence` = MAX(id)+1 : sous-prédirait si des rows étaient supprimées ; doc énonçait un invariant non garanti                 | Lecture de `sqlite_sequence` (`MAX(seq)`, high-water mark AUTOINCREMENT monotone) dans les 2 dry-runs + doc précisé (« prévision, pas réservation »)                                           |
| 4   | LOW      | La doc était un rendu manuel déjà dérivé en 2 cellules (log_weight, import_mealforge) sans test de parité                          | 2 cellules corrigées + NOUVEAU `mcp-contract-doc.test.ts` (3 tests) : parse les tables markdown du doc et compare cellule à cellule aux rows partagés — plus aucune dérive possible            |
| 5   | LOW      | Delta spec pin 20 outils (19 réels + 2 bridge)                                                                                     | Delta spec : « 19 base tools, +2 mealforge-bridge tools when the bridge is configured, pinned by test »                                                                                        |
| 6   | INFO     | Baseline lint : `hc-result.md` ajoutait 1 erreur markdown-format                                                                   | Corrigé : `biome format --write hc-result.md` (0 erreur désormais) — le reste des erreurs repo est P14/prose pré-existante                                                                     |

## Checks run (all with system Node 22, `PATH=/usr/sbin:/usr/bin:$PATH`)

| Check                      | Command                                                                             | Result                                                                                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API MCP+recipes tests      | `npx vitest run src/mcp/mcp.test.ts src/recipes.test.ts` (apps/api)                 | 34 passed                                                                                                                                                                           |
| Full test matrix, no cache | `pnpm exec nx run-many --target=test --exclude=light-phone --skip-nx-cache`         | 3 tasks succeeded — api 188 passed/3 skipped, web 46 passed, shared 93 passed                                                                                                       |
| Typecheck api              | `npx tsc --noEmit` (apps/api)                                                       | clean (exit 0)                                                                                                                                                                      |
| Typecheck web              | `npx tsc --noEmit` (apps/web)                                                       | clean (exit 0)                                                                                                                                                                      |
| Lint (changed files)       | `npx biome check <7 P15 files>`                                                     | 0 errors; 7 warnings (6 `noNonNullAssertion` + 1 `noUnusedVariables` `MIGRATIONS` — all pre-existing at HEAD `9af7c36`/`942fc39`)                                                   |
| Lint (repo)                | `npx biome check .`                                                                 | 5 errors / 85 warnings — all 5 errors and warnings in pre-existing files (fts.ts, services, foodapi tests, hc-review.md); baseline at HEAD is 5 errors, so no new errors introduced |
| OpenSpec                   | `npx openspec validate --all --strict`                                              | 20 passed, 0 failed                                                                                                                                                                 |
| Post-commit re-run         | `nx run-many --target=test --exclude=light-phone --skip-nx-cache` (after `ba36e79`) | 3 tasks succeeded                                                                                                                                                                   |

`light-phone` excluded per instruction (pre-existing host `mise java` env
breakage, untouched files).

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

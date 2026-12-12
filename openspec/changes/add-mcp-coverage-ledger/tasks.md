# Tasks — add-mcp-coverage-ledger

Implementation card. Synthetic fixtures only: no write to the owner's live server, no deployment.
Node 22: `PATH="/usr/sbin:/usr/bin:$PATH"`.

Dependency: lands after the food, diary and nutrient tools are on the surface, because this change
owns the final tool count, the contract table and the modularisation. If any of those merged first,
rebase and re-count — the ledger test is the source of truth, never a hardcoded number in this brief.

## 1. Ledger and parity test

- [ ] 1.1 `apps/api/src/mcp/coverage.ts`: one row per `appRouter` procedure —
      `{ procedure, kind: 'tool' | 'unexposed' | 'device-only', tool?, reason? }`. Include the
      `nutritionRouter` profile note: a procedure missing from the nutrition profile is still
      classified, and the row says so.
- [ ] 1.2 Test: enumerate `appRouter` (`_def.procedures` keys are acceptable — assert the count is
      > 80 so a broken enumeration fails loudly), assert every procedure has exactly one row, every
      row names a live procedure, every `tool` row names a registered tool, and every `unexposed` row
      carries a non-empty reason.
- [ ] 1.3 Print the coverage summary (wrapped / unexposed / total) in the test output.

## 2. Modularisation

- [ ] 2.1 Split `apps/api/src/mcp/server.ts` into `mcp/tools/<domain>.ts` exporting
      `register<Domain>Tools(server, deps)`; `server.ts` keeps the transport, the `initialize`
      instructions and one ordered registration list. No tool behaviour change in this step — the
      existing tests must pass before any new tool is added.
- [ ] 2.2 Shared helpers (`toolCall`, `DateKey`, confirmation helpers) move to `mcp/tools/shared.ts`.

## 3. The remaining domains

- [ ] 3.1 Trackers: `trackers_water` (`op`: `day` | `history` | `log` | `delete` | `set_goal`) and
      `trackers_fast` (`op`: `open` | `start` | `end` | `update` | `delete` | `list`). Delete ops take
      `confirm`.
- [ ] 3.2 Settings: `settings_get` (`view`: `goals` | `units` | `trend` | `engine`) and
      `settings_set` (`view` + payload) — units/goals/trend writable, engine config read-only or
      excluded with a reason if it is internal maths.
- [ ] 3.3 Plans and weekly: `get_plans` already exists for nutrition; add the workout-side history
      read and `weekly_time_off` (`op`: `list` | `create` | `delete`).
- [ ] 3.4 Recipes: `list_recipes`, `get_recipe`, `map_recipe_ingredient`, `set_recipe_cooked_weight`.
- [ ] 3.5 Coverage and equipment: `get_nutrition_coverage` (`view`: `day` | `week`),
      `equipment` (`op`: `list` | `create` | `update` | `delete`).
- [ ] 3.6 Progress: `get_progress_metrics`, `set_progress_metric`, `delete_progress_metric`,
      `get_progress_entries`. Photo procedures stay unexposed with the reason "binary image payload;
      not a nutrition action".
- [ ] 3.7 `data.import` stays confirm-gated with `dry_run` preview, or unexposed with a reason if the
      payload cannot be safely previewed; `data.export` exposed as a read.

## 4. One table, three outputs

- [ ] 4.1 The contract table becomes a typed module (`mcp/contract.ts`) whose rows supply
      `docs/mcp-write-contract.md` (generated section or asserted-equal test), the `initialize`
      instructions lines, and the surface test.
- [ ] 4.2 `initialize` block stays under 2,000 characters; the budget test passes.
- [ ] 4.3 `scripts/verify-mcp.sh` drives every tool's read path against a scratch instance and
      reports the covered/uncovered counts.

## 5. Tests

- [ ] 5.1 Ledger: add a throwaway router procedure ⇒ test fails naming it; delete the ledger row of a
      live tool ⇒ test fails naming the tool (prove both by reverting).
- [ ] 5.2 Settings round trip over MCP: set weight unit to lb ⇒ `get_units` reports lb and the web
      settings page shows lb after reload on a scratch instance.
- [ ] 5.3 Water delete requires `confirm`; unconfirmed writes nothing.
- [ ] 5.4 Fast update changes the end time and the day total reflects it.
- [ ] 5.5 Recipe cooked weight round trip; equipment create/list/delete round trip.
- [ ] 5.6 No tool input or output carries a photo byte payload (assert against the ledger's unexposed
      rows).

## 6. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc -p apps/api --noEmit
npx -y @fission-ai/openspec@latest validate add-mcp-coverage-ledger --strict
bash scripts/verify-mcp.sh   # scratch instance only
```

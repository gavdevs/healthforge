# Tasks: add-p5-mealforge-bridge

P5 — verified by execution against the board card's six acceptance criteria; each box records
the check that ran. AC numbers refer to the card `t_c2a37b59`.

## 1. OpenSpec housekeeping

- [ ] Archive `add-p4-progress-photos` (spec promotion: progress-photos created, 7 requirements)
- [ ] Create the `add-p5-mealforge-bridge` change (proposal, design, mealforge-bridge delta)
      — `openspec validate --all --strict` green

## 2. Shared schemas + client-side parser (packages/shared)

- [ ] `schemas/recipes.ts`: mealforge wire shapes (summary, detail, ingredient line), mirror
      views, map-save input, cooked-weight input, log input; `FoodProvenanceSchema` gains
      `recipe`; `FoodSourceSchema` gains `recipe`; schema tests for the refusals
- [ ] `utils/quantityParse.ts`: mass-unit parser (lb/oz/g/kg/clove, null when unparseable —
      no invented densities); unit tests including "2 lbs" → 907 g

## 3. Schema + migration (apps/api)

- [ ] Migration 0006: `recipes` mirror (unique profile + mealforgeRecipeId, cookedWeightGrams?,
      matchState, syncedAt, foodId link) + `recipe_ingredient_map` (line text, sortOrder,
      foodId?, grams?); `PRAGMA user_version = 6`
- [ ] Migration test: 7 migrations, marker 6, both tables, unique constraints proven

## 4. mealforge client (apps/api)

- [ ] `features/mealforge/client.ts`: read-only tRPC-over-HTTP GET (raw-JSON input — verified
      live wire shape), 5 s timeout, zod-validated envelope, null detail → not-found, one
      clear unreachable message; injected like foodApi (env default, stub in tests)

## 5. Recipes service + tRPC router (apps/api)

- [ ] Import/re-sync: fetch detail → upsert mirror + line reconciliation (unchanged text keeps
      its mapping, new lines unmapped, vanished lines deleted, matchState recomputed, cooked
      weight preserved)
- [ ] Map-save: per-row foodId+grams (both-or-neither), compute totals → per-100g raw /
      per-cooked-gram / per-portion, upsert the `recipe`-provenance food (sourceRef
      `mealforge:<id>`, per basis gram, portions basis/servings, micros summed), FTS-tier
      below lab by the existing ELSE bucket
- [ ] setCookedWeight: basis flip recomputes the food row
- [ ] `logRecipe`: mirror → recipe food → diary insert through the snapshot path; portions →
      grams against the basis; unmapped refuses
- [ ] tRPC `recipes` router (bridge, chefList, import, list, get, map, setCookedWeight)
      registered; context carries the mealforge client

## 6. MCP surface (apps/api)

- [ ] `import_mealforge_recipe` + `log_mealforge_recipe`, registered only when the bridge is
      configured — unset keeps the 16-tool surface byte-identical
- [ ] Instructions block: bridge variant teaches import re-syncs on retry / log double-logs;
      both variants stay under the 2,000-char budget; version 0.5.0, phase "P5 bridge"
- [ ] mcp.test.ts: base 16-tool pin untouched; bridge suite (18 tools, both names, retry
      semantics, refusals) against a stubbed client — zero network

## 7. The web Recipes page (apps/web)

- [ ] Bridge-config-aware: unconfigured explains MEALFORGE_URL; configured lists chef recipes
      with import/re-sync
- [ ] Mirror list with match-state badges; the mapping screen: per-line food search prefilled
      with the top local hit (client-side), grams prefilled by the mass parser, overridable,
      save → computed views; cooked-weight entry
- [ ] Mapped recipes reachable through the existing food search + quantity sheet (no new log
      UI — the recipe is a food)

## 8. Fences + gates

- [ ] `scripts/verify-mcp.sh`: the fence widens honestly — 16 without the bridge, 18 with both
      bridge tools, never 17, photo fence intact either way
- [ ] Zero auto-matching code in the diff (no alias tables, no confidence engines); no
      photo/plan/engine changes
- [ ] `nx test + build` no-cache green, `pnpm lint` clean of new errors, `openspec
      validate --all --strict` green, tree clean, no stray servers

## 9. Live acceptance evidence

- [ ] AC1 — import a real chef recipe from the configured dev target, needs-mapping, every
      ingredient line present
- [ ] AC2 — mapping flow scripted at tRPC level + driven in the browser; save values match a
      hand-check
- [ ] AC3 — 412 g of a mapped 4-serving recipe to dinner over MCP; instructions state the
      retry semantics honestly
- [ ] AC4 — the accuracy test executable and green: bridge vs manual food-by-food < 20 kcal
- [ ] AC5 — edited-recipe re-sync: logged entries unchanged, only changed lines re-map
- [ ] AC6 — fences + gates recorded

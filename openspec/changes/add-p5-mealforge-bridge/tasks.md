# Tasks: add-p5-mealforge-bridge

P5 — verified by execution against the board card's six acceptance criteria; each box records
the check that ran. AC numbers refer to the card `t_c2a37b59`.

## 1. OpenSpec housekeeping

- [x] Archive `add-p4-progress-photos` (spec promotion: progress-photos created, 7 requirements —
      its Purpose written in full after the archive) — `openspec archive` moved it to
      `changes/archive/2026-11-29-add-p4-progress-photos/`
- [x] Create the `add-p5-mealforge-bridge` change (proposal, design, mealforge-bridge delta with
      9 requirements) — `openspec validate --all --strict` green: 10 passed / 0 failed

## 2. Shared schemas + client-side parser (packages/shared)

- [x] `schemas/recipes.ts`: mealforge wire shapes (verified live against
      `https://meals.loosewire.dev` — raw-JSON GET input, no transformer), mirror/map/nutrition
      views, the map-save both-or-neither rule, cooked weight, chat-log grams/ports xor;
      `FoodProvenanceSchema` + `FoodSourceSchema` gain `recipe`; 7 schema-refusal tests — shared
      suite 76 passed (was 69)
- [x] `utils/quantityParse.ts`: mass-unit parser (lb/oz/g/kg/clove — "2 lbs" → 907.18, "1 can" →
      null, no invented densities); unit tests cover the card's worked example, plural/case
      folding, food-dependent refusals, implausible quantities

## 3. Schema + migration (apps/api)

- [x] Migration 0006: `recipes` mirror (unique profile+mealforgeRecipeId, cookedWeightGrams?,
      matchState, syncedAt, foodId link) + `recipe_ingredient_map` (line text, mealforge
      quantity/unit verbatim, owner foodId+grams); `PRAGMA user_version = 6`
- [x] Migration test: 7 migrations, marker 6, both tables named, the mirror unique proven at the
      raw-SQL level (duplicate mealforge id throws, a second recipe is fine)

## 4. mealforge client (apps/api)

- [x] `features/mealforge/client.ts`: read-only tRPC-over-HTTP GET, 5 s timeout, zod-validated
      envelope, null detail → not-found, one clear unreachable message, error-envelope messages
      surfaced; injected like foodApi (env default via `MEALFORGE_URL`, null when unset, stubbed
      in tests — the suite never touches the network)

## 5. Recipes service + tRPC router (apps/api)

- [x] Import/re-sync: fetch detail → upsert mirror + exact-text line reconciliation (unchanged
      text keeps food+grams, new lines unmapped, vanished lines deleted, matchState recomputed,
      cooked weight preserved, title/servings follow Chef) — proven by recipes.test.ts AC5
- [x] Map-save: per-row foodId+grams both-or-neither, computed per-100g raw / per-cooked-gram /
      per-portion, `recipe`-provenance food upsert (sourceRef `mealforge:<id>`, per basis gram,
      portion basis/servings, micros summed, FTS ELSE tier below lab by construction) — hand-check
      green in tests and live
- [x] setCookedWeight: basis flip recomputes the food row; null clears — tested
- [x] `logRecipe`: mirror → recipe food → diary insert through log_food's snapshot path; portions
      resolve against the stored portion; unmapped refuses with the web pointer — tested over MCP
- [x] tRPC `recipes` router (bridge, chefList, import, list, get, map, setCookedWeight)
      registered; context carries the mealforge client; the disabled bridge refuses with 412

## 6. MCP surface (apps/api)

- [x] `import_mealforge_recipe` + `log_mealforge_recipe`, registered only when the bridge is
      configured — unset keeps the 16-tool surface byte-identical (proven live on both boots)
- [x] Instructions block: bridge variant teaches import-retries-re-sync / log double-logs /
      never guess a mapping — 1,914 chars, budget test covers both variants; version 0.5.0,
      phase "P5 bridge"
- [x] mcp.test.ts: base 16-tool pin untouched and passing; the bridge suite (recipes.test.ts:
      18 tools, both names, photo fence on the widened surface, retry semantics, refusals) runs
      against a stubbed client — zero network

## 7. The web Recipes page (apps/web)

- [x] Bridge-config-aware: unconfigured explains MEALFORGE_URL (verified live in the browser on
      the unset boot — "The recipe bridge is off", no chef list, no mirror list); configured
      lists chef recipes with import/re-sync
- [x] The mapping screen: per-line food search prefilled with the top local hit (client-side,
      tagged SUGGESTED, overridable — overriding clears the tag), grams prefilled by the mass
      parser, save → computed panel (per-100g / per-cooked-gram / per-portion, partial-mapping
      warning); cooked-weight entry with clear
- [x] Mapped recipes reachable through the existing food search + quantity sheet (the recipe
      food carries a "1 portion" portion) — no new log UI by design

## 8. Fences + gates

- [x] `scripts/verify-mcp.sh`: the fence widened honestly — 16 without the bridge, 18 with both
      bridge tools, never 17, photo fence intact either way; live runs exit 0 on both
      configurations (43 checks with the bridge, including a live import of mealforge recipe 1)
- [x] Zero auto-matching code in the diff — the fence-sweep grep hits only negations in
      comments/spec prose; no photo/plan/engine files touched (diffstat audited)
- [x] `nx test + build` no-cache green (shared 76, api 88 + 2 live-skipped, web 14; build clean);
      `pnpm lint` exit 0 at the pre-existing 70 warnings with zero from the new files; openspec
      10/10 strict; tree clean; ports free after teardown

## 9. Live acceptance evidence

- [x] AC1 — `scripts/p5-bridge-check.ts` against `MEALFORGE_URL=https://meals.loosewire.dev`
      (dev target, read-only GETs): the real Winter Chili (mealforge #58, 5 servings, 18 lines)
      lands needs-mapping with every line; the parser prefill asserts "1.5 lb" → 680.39 g and
      "2 can" → honestly empty
- [x] AC2 — scripted at tRPC level (the check script's hand-check: whole 4803.37 kcal, per-100g
      raw 146.25, per-cooked-gram 165.63, per-portion 960.67 at 5 servings) and driven in the
      browser on the second real recipe (Creamy Garlic Pork Chops, #60, 12 lines): prefills
      present (garlic → food + 12 g; "1 lb green beans" → 453.59 g guess; cups/cans honestly
      empty), grams overridden 12 → 16, a suggested food replaced via live search, cooked pot
      1500 g entered, save → MAPPED + panel (4074 / 272 / 1019) matching an independent
      arithmetic hand-check (4074.24 / 271.62 / 1018.56); screenshots preserved
- [x] AC3 — 412 g of the chili to dinner over MCP: 682.41 kcal from the snapshot, basis cooked,
      note rendered; initialize carries the 1,914-char bridge instructions naming both tools'
      retry semantics ("NOT retry-safe" for the log, re-sync-safe import)
- [x] AC4 — the accuracy test executable and green twice: in-suite (stub) and live — bridge
      682.41 kcal vs manual food-by-food 682.41 kcal, drift 0.00 < 20
- [x] AC5 — edited-recipe re-sync proven in-suite by the stub (Chef edits: beef line untouched
      keeps its 680.39 g mapping, onion row gone, reworded beans + new cumin line unmapped, only
      changed lines re-map, cooked weight 2900 survives, the logged entry byte-identical) and
      live by the no-op re-sync (mapping + history hold on the real recipe)
- [x] AC6 — fences + gates recorded: 18 tools with both names when configured, 16 without, never
      photos (verify-mcp.sh both boots); no photo/plan/engine changes; gates green no-cache

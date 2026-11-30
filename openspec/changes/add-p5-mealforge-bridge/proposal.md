# Proposal: add-p5-mealforge-bridge

## Why

Master spec §9 defines P5 — _the mealforge bridge_ — and §3.2 FR-11: mealforge stays the recipe
base, unchanged; HealthForge adds the nutrition layer on its side of the mirror. Chef recipes carry
`servings` but no nutrition (mealforge `schema.ts`), so the bridge imports a recipe, **the owner
maps each ingredient line to a real food + grams once**, and from then on the recipe is a
`recipe`-provenance food that logs by weighed grams or portions — with Coach able to log it from
chat via `log_mealforge_recipe`. §8 fixes the stance: manual mapping, no fuzzy-matching engine, no
confidence thresholds, no alias tables. Done when _"a typical 4-serving recipe logs within 20 kcal
of a manual ingredient-by-ingredient log."_

## What Changes

- **Config gate (FR-11):** `MEALFORGE_URL` enables the bridge end to end — both MCP tools
  registered, the web Recipes section live, the coach instructions carrying the bridge semantics.
  Unset hides the bridge **entirely**: the 16-tool P4 surface is byte-identical, the web section
  explains the bridge is unconfigured, nothing recipe-shaped answers.
- **Import (read-only):** a server-side mealforge client (tRPC over HTTP GET — raw-JSON input,
  `recipes.list` + `recipes.byId`, zod-validated envelope, 5 s timeout) mirrors a chef recipe into
  `recipes` (unique `mealforgeRecipeId`; title, servings, `matchState needs-mapping`, `syncedAt`)
  - `recipe_ingredient_map` (one row per ingredient line). `import_mealforge_recipe` (MCP) and the
    web "Chef recipes" list both create the mirror; re-import re-syncs it.
- **The mapping screen (the heart):** one row per ingredient line — a food search pre-filled with
  the top local FTS hit and a grams field pre-guessed from the recipe quantity where parseable
  ("2 lbs" → 907 g). Prefills are **client-side convenience only**; every row is overridable, and
  save persists the owner's food + grams per line. Save → per-100g, per-cooked-gram, and
  per-portion nutrition computed from the mapped foods and stored as the recipe's
  `recipe`-provenance food (tier below `lab`, spec §2.1). **No auto-matching engine, no alias
  tables, no confidence thresholds anywhere in the server diff.**
- **Cooked weight (optional, once):** weigh the finished pot, enter it — the recipe's food becomes
  per-cooked-gram (basis flips from raw ingredient sum to the cooked weight; portions follow).
  Without it, logging falls back to per-portion/servings.
- **Logging:** `log_mealforge_recipe` (MCP) logs grams or portions of a mapped recipe to a meal
  occasion through the same snapshot path as `log_food`; NOT retry-safe — a repeat double-logs.
- **Re-sync:** re-import after Chef edits a recipe updates the mirror; previously logged entries
  are untouched (snapshot rule); only changed ingredient lines return to needs-mapping; the
  owner's cooked weight survives.
- **Instructions block:** the bridge variant teaches retry semantics honestly
  (`import_mealforge_recipe` retries re-sync; `log_mealforge_recipe` double-logs) in the
  established voice.

## Impact

- **Specs:** adds the `mealforge-bridge` capability (config gate, mirror + re-sync, manual
  mapping, computed nutrition, cooked weight, chat logging, snapshot protection, the 20-kcal
  accuracy claim). No deltas to existing specs — `mcp-coach-surface` gains tools only through the
  config-gated bridge, deliberately not edited as a spec.
- **Code:** migration 0006 (`recipes`, `recipe_ingredient_map`, `user_version` 6);
  `packages/shared` recipes schemas + the client-side grams parser; apps/api
  `features/mealforge/` (client) + `features/recipes/` (service + tRPC router) + the two MCP
  tools; apps/web the Recipes page (chef list + mirror + mapping screen);
  `scripts/verify-mcp.sh` fence widened to 16-or-18 (never a partial bridge).
- **Out of scope (P6+ non-goals):** fasting/water trackers, camera/barcode scanning, the LP3 app,
  auto-pilot, recipe authoring in HealthForge (mealforge owns that), any write back to mealforge,
  GitHub publishing.

## Verification stance

Import runs against a **real reachable mealforge** (dev target: `https://meals.loosewire.dev`
read-only GETs) and lands a real chef recipe `needs-mapping` with every ingredient line present.
The mapping flow is scripted at the tRPC level and driven in the browser — prefills present and
overridable, save values matching a hand-check of the mapped foods. `log_mealforge_recipe` logs
412 g of a mapped 4-serving recipe to dinner over MCP with snapshot values. **FR-11's accuracy
claim ships as an executable test**: the same mapped recipe logged via the bridge vs manually
food-by-food (same foods, same grams) differ by < 20 kcal. Snapshot protection is proven by an
edited-recipe re-sync. Fences: `tools/list` gains exactly the two bridge tools when configured
(never 17), zero photo/plan/engine changes, gates green, openspec strict.

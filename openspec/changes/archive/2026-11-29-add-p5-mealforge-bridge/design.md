# Design: add-p5-mealforge-bridge

## Context

FR-11 (master spec §3.2) + the §8 flow (import → map once → optional cooked weight → log by
scale → re-sync). mealforge is the source of truth for recipe route/response shapes: its tRPC
routers serve `recipes.list` + `recipes.byId` over HTTP GET with raw-JSON input and no
transformer (verified live against `https://meals.loosewire.dev` — the wire shapes this client
codes against). mealforge recipes carry `servings` but no nutrition; the nutrition layer is
HealthForge's, added on our side of the mirror. The P1–P4 patterns are the templates: drizzle
tables + unique/partial conventions, services as the one implementation behind tRPC and MCP,
FTS-tier search, the snapshot rule at log time.

## Goals / Non-Goals

- **Goals:** a read-only mirror of chef recipes; the one-time manual mapping screen; nutrition
  computed per-100g / per-cooked-gram / per-portion from the mapped foods; a `recipe`-provenance
  food in local search (ranked below `lab`); grams/portion chat logging; re-sync with snapshot
  protection; the two config-gated MCP tools; the 20-kcal accuracy claim as an executable test.
- **Non-Goals:** any write to mealforge (the bridge is read-only), recipe authoring in
  HealthForge, auto-matching of any kind (fuzzy engines, alias tables, confidence scores — §8:
  the owner owns the mapping), fasting/water (P6), camera/barcode scanning, the LP3 app,
  auto-pilot, engine changes, photo changes, plan changes.

## Decisions

1. **The config gate owns the whole surface.** `MEALFORGE_URL` set → both MCP tools registered,
   the coach instructions carry the bridge retry semantics, the web Recipes section goes live.
   Unset → none of it: `tools/list` stays exactly the 16-tool P4 surface (byte-identical, pinned
   by the existing tests), the instructions block stays the P4 text, the web section explains the
   bridge is unconfigured. A disabled bridge must not leave half-shaped traces — the fence
   assertion becomes "16 without the bridge, 18 with, never 17, never photos."
2. **The mirror, not a copy of mealforge.** `recipes` keeps `mealforgeRecipeId` (unique per
   profile), `title`, `servings`, optional `cookedWeightGrams`, `matchState` (`needs-mapping` |
   `mapped`), `syncedAt`, and the computed food link. `recipe_ingredient_map` keeps one row per
   ingredient line: the rendered line text (mealforge's grocery shape: name + quantity + unit),
   its sort order, and the owner's `foodId` + `grams` once mapped. Import stores the lines;
   mapping fills them in. Nothing from mealforge beyond the recipe read is fetched.
3. **Re-sync reconciles by line text, mapping survives.** Re-import fetches the detail, updates
   title/servings/syncedAt, then line-by-line: an existing map row whose normalized text is
   unchanged keeps its food+grams; new lines get fresh unmapped rows; vanished lines' rows are
   deleted. `matchState` recomputes — `mapped` only when every row carries food + grams. The
   owner's `cookedWeightGrams` survives (it is his scale measurement, not Chef's data). Diary
   history is untouched by construction (snapshot rule) — re-sync never writes to
   `diary_entries`.
4. **One nutrition basis, chosen by the cooked weight.** Mapped rows sum to totals
   (`scalePer100g` per mapped food, `sumTotals`) and to a raw-gram total. The food row's per-100g
   is per **basis gram**, where basis = `cookedWeightGrams` when the owner weighed the pot, else
   the raw ingredient sum — the number the kitchen scale actually measures. Portions are
   `basis / servings` ("1 portion"). The three display views (per-100g raw, per-cooked-gram,
   per-portion) are recomputed at read time from the live map rows, so they never drift from the
   mapped foods; the stored food row carries the basis-gram per-100g that logging consumes.
   Micros sum the mapped foods' vectors scaled to the basis.
5. **The recipe food is a plain `foods` row.** `source: 'recipe'`, `sourceRef:
   'mealforge:<id>'` — the existing `(source, sourceRef)` unique index makes re-mapping an
   idempotent upsert, and the FTS triggers (migration 0002) index it automatically. Provenance
   tier: `recipe` ranks in the existing `ELSE` bucket (below `lab` and `label`, with `user`) —
   spec §2.1's "ranked below lab" holds with zero new ranking code. It logs through the ordinary
   diary path, so the web needs no new log UI — mapped recipes simply appear in food search.
6. **Prefills are client-side, by construction.** The mapping screen runs the _existing_ local
   search per line (`foods.searchLocal` — the same route the search sheet uses) and shows the
   top hit; the grams guess comes from a pure mass-unit parser (lb/oz/g/kg/clove — no invented
   densities for cups or cans; unparseable lines leave the field empty for the owner). Nothing
   auto-matches, nothing auto-saves: the owner confirms row by row, and the server persists only
   what he saved. The parser lives in `packages/shared` where it is unit-tested, but it is
   display-layer math, never a stored guess.
7. **Chat logging rides the snapshot rails.** `log_mealforge_recipe(recipeId, grams|portions,
   mealType)` resolves the mealforge id → mirror → recipe food row, converts portions to grams
   against the basis, and inserts through the same diary path as `log_food` (snapshot captured,
   `bumpUsage`, NOT retry-safe — a repeat double-logs, stated in the instructions). Unmapped
   recipes refuse with "map it in the web app first" — the same human-in-the-loop boundary as
   import.
8. **The mealforge client is shaped like the food-API clients.** Injected into `buildApp` /
   `createMcpServer` (env-configured by default, stubbed in tests — no network in the suite),
   5 s timeout, zod-validated response envelope, `data: null` on `recipes.byId` translated to
   NOT_FOUND, network/parse failures surfaced as one clear "mealforge unreachable" message.
   Read-only GETs only.

## Risks / Trade-offs

- **Line-text reconciliation is exact-text, not fuzzy** — a cosmetic Chef rewording ("ground
  beef 80/20" → "ground beef") returns that line to needs-mapping. Accepted: §8 rejects fuzzy
  matching outright, and a one-line re-map is minutes of one-time work.
- **Per-cooked-gram assumes nutrition survives cooking** (water loss concentrates the same kcal
  into fewer grams — the model §8 chose). The raw-basis fallback stays available by not entering
  a cooked weight.
- **Tool surface is config-dependent (16 vs 18)** — deliberate, per FR-11's "hides it entirely";
  the fence pins both states and forbids the in-between.

# The nutrition surface for the agents (Chef + Coach)

How the household's two bots get real nutrition data, and the one fence that
keeps it honest.

Decision (owner, 2026-12-01): **HealthForge's own MCP is the agents' single
nutrition surface.** FatSecret's native MCP server was evaluated and rejected —
it authenticates per human seat (invitation email, a seat password the holder
sets, an interactive OAuth sign-in), is read-only with no recipe search, and
would put a second, unaudited read path in front of the household's bots. It
stays available for the owner's own chat client; it is not how Chef or Coach
read food data.

Nothing about the wiring changed: both profiles point at the same endpoint they
already used (`LIBRECHAT_HEALTHFORGE_MCP_URL` → `https://<healthforge-host>/mcp`,
streamable HTTP). No new credentials, no OAuth, no second provider key.

## The fence

> **Agents read FatSecret — and USDA, and Open Food Facts — through HealthForge.
> They never write anywhere except HealthForge's own MCP tools.**

Consequences, all enforced by construction rather than by trust:

- FatSecret, USDA and OFF are server-side sources behind `apps/api`; their keys
  live in the stack `.env` and never reach a bot.
- A bot cannot fetch a food from a provider and log it somewhere else: the only
  way to make a food loggable is HealthForge's own cache-on-selection, which
  freezes the per-100 g vector into `foods` at the moment it is picked.
- Because the diary stores that snapshot, **the snapshot rule cannot be
  bypassed** — a later change at the provider does not rewrite an entry already
  logged, and no bot can hand-write a nutrient vector into history except through
  `log_food`'s explicit quick entry (which the instructions require the user to
  have stated).
- No auto-matching: a name match is a suggestion the owner taps, never a
  substitution. Agents must not invent a mapping or a food.

## The tools Chef and Coach use

All tool names below are the real MCP surface; `scripts/verify-mcp.sh` exercises
them live (38 tools without the mealforge bridge, 40 with it).

### `search_foods` — the single nutrition surface for names

```jsonc
// request
{ "query": "canned diced tomatoes", "live": true }
```

Returns `local` (cached rows, instant, loggable by `foodId`) and, unless
`live: false`, `live`: one section per source in the order **`fatsecret`, `usda`,
`off`** (FatSecret is the first source of truth; USDA and OFF are backups). Each
section carries `source`, `available`, `unavailableReason`, and `results[]`.
Every row carries `source`, `sourceRef`, `name`, `brand`, `barcode`,
`provenance` (`lab` = lab-analysed, `label` = package label), `nutrientCount`,
`per100g` and `portions`, and a `cached` flag on live rows.

Rows come back in that same order — source rank first (`fatsecret`, then
`usda`, then `off`), then rows that carry nutrition before empty ones, then the
provider's own relevance order. `provenance` is a badge, not the sort: a
FatSecret `label` row legitimately outranks a USDA `lab` generic.

Since FatSecret Premier went live (2026-12-01) its rows carry per-100 g values in
the search response itself (v3 search returns servings), so the first source is
also a rich one — it is no longer the weak leg it was on a Basic key.

### `lookup_barcode` — one product, one answer

```jsonc
// request
{ "barcode": "5449000000996" } // 8–14 digits; UPC-A and EAN-13 both work
```

Resolution order: local cache (`foods.barcode`, zero network) → **FatSecret**
(GTIN-13; a 12-digit UPC-A is padded; the response carries the food's servings)
→ Open Food Facts only when FatSecret has no answer. No third source. FatSecret
is the first source of truth (owner decision 2026-12-01).

Found:

```jsonc
{
  "found": true,
  "barcode": "5449000000996",
  "gtin13": "5449000000996",
  "via": "fatsecret", // "cache" | "fatsecret" | "off"
  "attempts": [{ "source": "fatsecret", "available": true, "reason": null }],
  "food": {
    /* exactly get_food's payload: id, per100g, portions, micros, … */
  }
}
```

`food` is the same shape `get_food` answers, so anything that logs by `foodId`
takes it directly. A hit is cached at lookup time — the barcode is the product's
identity — so the second scan of the same box answers `via: "cache"` with no
network at all.

Not found — an answer, not an error:

```jsonc
{
  "found": false,
  "barcode": "0009999999999",
  "gtin13": "0009999999999",
  "attempts": [
    { "source": "fatsecret", "available": true, "reason": null },
    { "source": "off", "available": true, "reason": null }
  ],
  "note": "no product for that barcode in FatSecret or Open Food Facts — add it as a custom food from its label, or log a quick entry with the numbers you know"
}
```

`attempts[].available: false` means a source could not answer (outage, rate
limit, missing scope) and the reason says which — that is not the same as "no
source knows this product", and the bot should relay the difference.

### `get_food` — full detail for a cached row

`{ "id": 41 }` → the row's `per100g`, named `portions` (label + gram truth), and
`micros` (canonical keys such as `potassium`, `calcium`, `iron`, `vitamin-c`,
`saturated-fat`).

### `create_food` — record a food from its label

Takes the per-100 g values the owner reads off a package or vendor page (never
invented): `name`, optional `brand`, `per100g`, optional named `portions`, and
optional `micros` (canonical keys such as `potassium` or `vitamin-b6`, each
`{ name, unit, value }`; units are stored verbatim). A food with no micros
stores an empty vector. `provenance: 'label'` is a vendor-published panel and
requires its `sourceUrl`. With a `clientRef` (a vendor slug) a retry updates the
same row and returns the same `foodId`; without one a repeat creates a second
food. `create_custom_food` remains as the original name/alias of this tool.

`update_food`, `list_foods` (recents, favorites, or a text query),
`set_food_favorite` and `get_food_portions` cover the rest of the library.

### `log_food` — the only way food enters the diary

One of exactly three forms, with an explicit quantity (grams or a portion name —
never guessed): `foodId` from a search/get_food; `source` + `sourceRef` from a
live search result (cached first, then logged); or a quick entry with the numbers
the user actually stated. **Not retry-safe** — a repeat double-logs.

### Context tools

`get_day_status`, `get_active_nutrition_plan`, `get_weekly_summary`,
`get_next_best_action`, `get_weight_trend` — targets, adherence, trends and
nudges. Read-only. `get_weekly_summary` returns "insufficient data" rather than a
made-up expenditure number; that is a real answer, not a failure.

## Units and provenance the agents must respect

- **Per-100 g is canonical.** Every row's `per100g` is a per-100 g vector; a
  portion's `grams` is the truth and its name is display only. Never rescale a
  portion into a per-100 g number by hand — ask for grams.
- **`provenance` is a badge, not a preference:** `lab` (USDA FDC generic) >
  `label` (FatSecret, OFF) > `user` (the owner's own entry) says how much to
  trust a number. It is **not** the display order — the list is ranked by source
  (FatSecret first, then USDA, then OFF), with rows that carry nutrition above
  empty ones. Show the badge rather than silently reordering.
- **Micros carry units.** Sodium is mg everywhere; a missing value is `null` or
  absent, never zero. `nutrientCount` says how complete a row is — a 4-field
  label row must not be presented as a complete one.
- **Two rows for the same product are legitimate.** Sources are never merged or
  deduped; Chefs picking an ingredient should take the row the owner picks.

## Failure modes the bots should voice

| Situation                                             | What the tool returns                                         | What the bot says                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A source is rate-limited or down                      | section `available: false` + reason; cached rows still listed | name the source and the limit; cached foods still work                   |
| Barcode unknown to every source                       | `found: false` + note + attempts                              | offer a custom food (web) or a quick entry with the label's numbers      |
| Barcode matches a product no source has nutrition for | `found: false`, note names the product                        | a custom food from the label — an empty product is not a loggable answer |
| FatSecret keys unset on the instance                  | no `fatsecret` section at all; `lookup_barcode` starts at OFF | do not promise FatSecret data                                            |
| Only `ml`-based servings at the source                | `per100g` empty, `nutrientCount: 0`                           | ask for grams or use a portion; never invent a density                   |

## What is deliberately not on this surface

- **Writing anywhere but HealthForge.** No diary, plan or food writes to
  FatSecret/USDA/OFF — they are read-only sources, and there is no
  provider-facing tool here.
- **Photos.** Progress photos have no MCP surface at all.
- **Deleting or merging foods.** Creating is `create_food` and editing is
  `update_food`; a food with diary history is never deleted or merged. The MCP
  surface can also log a quick entry for a one-off meal.
- **Provider-native MCP or OAuth seats.** Rejected on 2026-12-01; see
  `docs/fatsecret.md`.

## Verifying it

`bash scripts/verify-mcp.sh <base-url>` exercises the surface end to end,
including `lookup_barcode` twice against the same code: the first call must
answer a real product with per-100 g values, portions, source and provenance; the
second must answer `via: "cache"`. Where the instance has no FatSecret keys, the
same script accepts an honest `found: false` with the custom-food note, and the
`attempts` array still has to name every rung it tried. It writes to the diary —
point it at a scratch instance.

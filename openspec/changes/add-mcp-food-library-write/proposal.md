# add-mcp-food-library-write

Status: draft — owner directive 2026-12-11: _"anything he can do in the app, agents must be able to do
via MCP — and more"_, plus the concrete failure: a small-chain restaurant meal exists in none of the
three live databases, so seven dinner rows went in as quick entries with `foodId: null`.

## Why

Measured against main (`a9acc94`) and the live endpoint on 2026-12-11: `foods.*` over tRPC already
carries `createCustom`, `updateCustom`, `get`, `recents`, `favorites`, `setFavorite`, `portions`,
`searchLocal` and `lookupBarcode` — `foods.recents` answers 200 with real rows. None of the write
half is on the MCP surface: the 21 live tools offer `search_foods`, `get_food` and `lookup_barcode`
only. So the agent can _find_ a food and never _create_ one, which is why a Pūlehu chicken plate can
only enter the diary as an anonymous quick add.

The gap is not "build a foods API". It is: expose the existing one, and give a custom food the three
things the app's own row already has but the write path throws away — a full nutrient vector, a
provenance tier with a source URL, and a stable reference so the same vendor food is created once and
linked forever.

## What Changes

- **MCP tools**: `create_food`, `update_food`, `list_foods`, `set_food_favorite`, `get_food_portions`
  — each wrapping the same service functions the tRPC routes call.
- **A stable reference on custom foods**: optional `clientRef` (vendor slug, e.g.
  `mobettahs:pulehu-chicken-4oz`) stored as `sourceRef` on the `user` row, so
  `create_food` is retry-safe — same ref updates in place and returns the same `foodId`.
- **Provenance and citation**: `create_food` accepts `provenance` (`user` | `label`; a vendor-published
  panel is `label`) and `sourceUrl`, stored verbatim. `label` provenance without a `sourceUrl` is
  refused.
- **Full vector on write**: per-100g core values (from `add-custom-food-micros`), optional micro
  vector, named portions, and — for label rows — the serving basis the panel printed.
- **Read parity**: `list_foods` covers recents, favorites and a text query with one parameter, and
  returns the same rows the web library shows.

## Out of scope

- Polyols as a first-class per-100g column (they ride the micro vector here; `add-nutrient-presence`
  promotes them).
- Deleting foods, merging duplicates, or rewriting history. A food with diary entries stays.
- Recipe-to-food mapping (`recipes.*`, exposed by `add-mcp-coverage-ledger`).
- Label OCR, barcode assignment on create, or image input.

## Impact

- `packages/shared/src/schemas/foods.ts`: `clientRef`, `provenance`, `sourceUrl` on the custom-food
  input; `sourceUrl` on `FoodCardSchema`.
- `apps/api`: `foods` gains `source_url` (one additive migration); `features/foods/service.ts`
  create/update path; `mcp/server.ts` five tools; `docs/mcp-write-contract.md` rows.
- `apps/web`: the custom-food form shows the citation it stored (read-only line, no new form fields
  beyond an optional source URL).
- Depends on `add-custom-food-micros` (implemented on `factory/custom-micros`, `bc0bfc3`, awaiting the
  owner merge). This change does not redefine the micro vector.

## Acceptance worked example

Coach creates `mobettahs:pulehu-chicken-4oz` — 4 oz portion, 150 kcal, 26 g protein, 0 g carbs, 6 g
fat, sodium 380 mg, provenance `label`, source URL the vendor page. It calls `create_food`, gets
`foodId: 412`, and calls it a second time by mistake: the same `412` comes back, still one row. It
logs the 4 oz portion to dinner; `get_diary_day` returns a `grams`-kind entry whose `foodId` is 412
and whose detail panel shows the vendor citation. Re-logging tomorrow reuses `412`.

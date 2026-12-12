# Tasks — add-mcp-food-library-write

Implementation card. Synthetic fixtures only: no write to the owner's live server, no deployment.
Node 22: `PATH="/usr/sbin:/usr/bin:$PATH"`.

Depends on `add-custom-food-micros` (`factory/custom-micros`, `bc0bfc3`): the micro vector on
`CustomFoodInputSchema` is assumed present. Do not re-implement it.

## 1. Schema and storage

- [x] 1.1 `CustomFoodInputSchema`: optional `clientRef` (1–64 chars, `[a-z0-9:._-]`), optional
      `provenance` (`user` | `label`, default `user`), optional `sourceUrl` (http/https, ≤500); refine
      `label` ⇒ `sourceUrl` required. Same fields on `UpdateCustomFoodSchema` with `clientRef` immutable.
- [x] 1.2 Additive migration: `foods.source_url` (nullable text) plus
      `uniqueIndex('foods_user_ref_unique')` on `(source, source_ref)` already covered by
      `foods_source_ref_unique` — prove the existing index is enough instead of adding a second one.
- [x] 1.3 `FoodCardSchema` gains `sourceUrl`; `rowToCard` and the detail read return it.

## 2. Service

- [x] 2.1 `createCustom`: when `clientRef` is present, upsert by `(source:'user', sourceRef)` in the
      existing transaction and return the row (created: false on update). No ref = insert as today.
- [x] 2.2 `updateCustom`: keep `clientRef`/`sourceRef` unchanged even when the payload omits it;
      re-validate the label⇒sourceUrl rule on the merged row.
- [x] 2.3 `nutrientCount` counts core + micros as `add-custom-food-micros` already does; a label row
      without a source URL is refused before any write.

## 3. MCP surface

- [x] 3.1 `create_food`, `update_food`, `list_foods` (`view`: `recent` | `favorite` | `query`),
      `set_food_favorite`, `get_food_portions` in `apps/api/src/mcp/server.ts`, each delegating to the
      service functions the tRPC routes use. Descriptions state units, that per-100g is the storage
      basis, and that a retry with the same `clientRef` is safe.
- [x] 3.2 `docs/mcp-write-contract.md` rows for all five; `initialize` block updated inside its
      2,000-char budget; measured tool count 20 → 25 base, 22 → 27 with the bridge (custom-micros'
      `create_custom_food` stays as an alias, so the five new tools are the whole delta).
- [x] 3.3 `scripts/verify-mcp.sh` surface check extended to the new tools.

## 4. Web

- [x] 4.1 The custom-food form passes an optional source URL and reads back the stored provenance and
      citation on the food detail; no other form change.

## 5. Tests

- [x] 5.1 Repeated `clientRef` create → one row, same id, second payload wins.
- [x] 5.2 `label` without `sourceUrl` refused on create and on update; `user` unaffected.
- [x] 5.3 Round trip: create over MCP with micros + portion → `get_food` → `log_food` portion → the
      logged entry carries that `foodId` with `quantityKind: "portion"` (verified through the returned
      entry and `diary/service.getDay` — the surface has no `get_diary_day` tool).
- [x] 5.4 `list_foods` recents/favorite/query return the same rows as `foods.recents` /
      `favorites` / `searchLocal` for the same seed.

## 6. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc -p apps/api --noEmit
npx -y @fission-ai/openspec@latest validate add-mcp-food-library-write --strict
bash scripts/verify-mcp.sh   # against a scratch instance, not the live server
```

Verified 2026-12-12 on `factory/mcp-food-write`: tests 133 shared / 69 web / 274 api (3 skipped),
biome 0 errors, both `tsc --noEmit` projects clean, openspec strict valid, and `verify-mcp.sh` exit 0
/ 84 checks against a scratch instance on port 8091 with a throwaway database (the barcode section of
that script makes its usual read-only Open Food Facts call; no test suite touches the network). The
Android project was excluded from the test run (`--exclude=light-phone`) — no Android code changed.

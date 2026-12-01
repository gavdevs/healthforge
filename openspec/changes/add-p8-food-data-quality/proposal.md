# Proposal: add-p8-food-data-quality

## Why

Two things the owner hit on his first real day of production use:

1. **The fresh-install mapping gap (his bug report).** The recipe-mapping sheet searched **local
   FTS only** (P5's "prefill the top local hit"). On a fresh install the local store is empty, so
   every mapping row came up bare — while the diary's own search, which merges live APIs, could
   find the same food. Mapping a first recipe required caching every ingredient from the diary
   first, which is not a workflow the owner asked for.
2. **"As best food data as we can get."** Two live sources were a deliberate v1 choice; adding a
   third (FatSecret, free Basic tier: 5,000 calls/day, US dataset, 2.3M+ foods) raises the odds
   that a given ingredient resolves to real label data without changing the app's cache-first
   shape.

Plus one posture to write down: **Open Food Facts' search is globally degraded** (documented in
`docs/open-food-facts-2026-11-30.md`). The existing host × endpoint chain and graceful skip are
correct, and nobody should re-chase the 503s later.

## What Changes

- **The mapping sheet uses the merged stack.** Its per-line search and its prefill pass call
  `foods.searchLocal` _and_ `foods.searchLive`, ranked `lab` > `label` (spec §2.1), with
  cache-on-select: picking a live row writes the food to `foods` through the same `foods.select`
  path the diary uses, then maps it by id. A live prefill is held as an unpersisted suggestion
  until the owner taps it — prefills stay overridable and nothing is written without a choice.
- **FatSecret becomes the third source**, behind `FATSECRET_CLIENT_ID` /
  `FATSECRET_CLIENT_SECRET`. Empty keys mean the source does not exist: `searchLive` returns
  exactly the two sections it returned before, and the barcode lane is OFF-only. With keys,
  `searchLive` returns three tagged sections and the barcode lane becomes a chain, OFF first.
  _(Superseded by P9 on 2026-12-01: the owner made FatSecret the first source of truth, so the
  sections come back `fatsecret → usda → off` and the barcode chain is FatSecret → OFF.)_
- **Attribution** for FatSecret's Basic tier, USDA's courtesy credit, and OFF's ODbL note, as one
  "Data sources" block on the web Data page.
- **Config/docs**: `.env.example` and the Isengard deploy doc document the three key slots and the
  two FatSecret gates (IP whitelist; barcode is Premier-scoped).
- **Tests**: fixture/stub-driven adapter tests (CI never calls FatSecret), a three-source merge +
  barcode-chain suite, and the mapping-sheet flow extended to cover live prefill and
  live-result selection.

Not in this change: OFF data dumps or nightly sync (parked with the LP3 offline-subset phase), any
Nutritionix/Edamam work (no self-serve free tier), auto-matching (the manual-mapping fence stands),
hosted databases, and FatSecret's MCP surface (Premier-only; a separate later card).

## Impact

- **Specs:** the `food-search` capability gains the mapping-sheet merge, the optional third
  source, the barcode chain and the attribution requirement.
- **Code:** `packages/shared` food schemas (`fatsecret` as a live/food source);
  `apps/api/src/features/foodapi/fatsecret.ts` (new adapter) + `index.ts` wiring + request-log
  source; `features/foods/service.ts` (select + merge + barcode chain) and the tRPC/MCP source
  enums; `apps/web` mapping sheet, food search sheet tags, and the Data page note.
- **Data:** no schema change — FatSecret rows are ordinary `foods` rows with `source =
  'fatsecret'`, label provenance, cached by selection.

## Verification stance

The card's ACs are recorded in `tasks.md`. Two are evidenced with a local stub server because the
live FatSecret lane needs the account's IP whitelist (the token exchange itself was verified live
from the dev box: HTTP 200 token, then `error 21: Invalid IP address detected`). CI never makes a
live FatSecret call.

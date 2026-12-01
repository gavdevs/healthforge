# Proposal: add-p9-barcode-scanning

## Why

FatSecret **Premier Free was granted on 2026-12-01** and verified live from the
dev box. Two owner decisions follow from it and are not re-litigated here:

1. **Barcode scanning is the headline feature.** The owner's words: "the mcp
   isn't even the biggest thing for me. I want barcode scanning."
2. **The agents' nutrition surface is HealthForge's own MCP** (option B), not
   FatSecret's native MCP: that server authenticates per human seat (invitation
   email, seat password, interactive OAuth sign-in) and is read-only with no
   recipe search — wrong for two server-side bots, and it cannot be wired without
   handling the owner's passwords.

P8 shipped the FatSecret _search/detail_ leg on a Basic key, where two things were
dead: the barcode rung (Premier-scoped) and the richer search versions. The
adapter also still asked for `scope: 'basic'`, so the app's own barcode leg kept
failing open even after the account was upgraded.

## What Changes

- **The token scope becomes `premier barcode`**, so the barcode rung and the
  Premier dataset are actually requested. A Basic-only key still gets a `basic`
  token, so search/detail keep working and a missing barcode scope stays an
  honest unavailable reason.
- **Search moves to v3 by default.** Live-probed: v2/v3 return `servings`, v1
  returns only `food_description`. On a 4-query × 5-row sample, 0 of 20 v1 rows
  carried a per-100 g value (all serving-basis descriptions, never rescaled) and
  18 of 20 v3 rows carried a gram/oz serving that maps. So a search row now has
  real per-100 g values, named portions and micros, and the P12 "+ portions"
  expand costs no detail call. `food.get` stays authoritative on selection: the
  search payload is the search-page serving subset and can be `ml`-only, where no
  gram basis exists. v1 remains reachable via `FATSECRET_SEARCH_PATH`.
- **Barcode resolution returns one best food, not a list.** One procedure
  (`resolveBarcode`): local cache (`foods.barcode`, zero network) → Open Food
  Facts (full nutrients) → FatSecret GTIN-13 (UPC-A padded). A hit is cached
  immediately (the code is the identity), so the next scan is offline-instant. A
  miss is an answer carrying a note that offers a custom food — never an error,
  never a third source.
- **Web: a scan affordance beside the typed field.** The button exists only where
  `BarcodeDetector` and a camera API are both present (capability detection, not
  user-agent sniffing); Safari/Firefox get the typed field and nothing dead. A
  decoded code is written into the search field, so a scan and a typed barcode
  are one code path in the sheet and one procedure on the server.
- **MCP: `lookup_barcode`**, returning the resolved product in `get_food`'s
  shape (id, per-100 g, portions, micros, source, provenance) plus `via` and the
  `attempts` rungs. `search_foods` remains the single name-search surface; both
  are documented, with the standing fence, in
  `docs/nutrition-surface-for-agents.md`.

Not in this change: LP3 camera work (P13, gated on this), FatSecret native MCP
seats or OAuth, label-photo OCR, a second food database, auto-matching, or any
change to the snapshot rule.

## Impact

- **Specs:** `food-search` gains one-product barcode resolution and the scan
  affordance; `mcp-coach-surface` gains `lookup_barcode` and the fence.
- **Code:** `apps/api/src/features/foodapi/fatsecret.ts` (scope, v3 default),
  `features/foods/service.ts` (`resolveBarcode`), `features/foods/router.ts`
  (`foods.lookupBarcode` replacing the cache-only `foods.barcode` stub),
  `mcp/server.ts` (`lookup_barcode` + instructions line),
  `apps/web/src/lib/barcodeScan.ts`, `components/BarcodeScanSheet.tsx`,
  `components/FoodSearchSheet.tsx`.
- **Data:** no schema change. A barcode-resolved product is an ordinary `foods`
  row with its GTIN-13 in `barcode`; the column's index already existed.
- **Ops:** no new credentials, no new env var, no deploy change. The same
  `FATSECRET_CLIENT_ID`/`_SECRET` now buy the barcode lane.

## Verification stance

CI never calls FatSecret (the lane is IP-whitelisted per account). The scope
change, the v1-vs-v3 decision and the barcode chain are pinned with fixtures and
stub servers; the Premier behaviour was probed live from the dev box and recorded
in `docs/fatsecret.md`, and `scripts/verify-mcp.sh` asserts `lookup_barcode` on a
running instance (real product first, cache hop second).

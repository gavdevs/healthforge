# Tasks: add-p9-barcode-scanning

P9 — verified by execution against the board card's acceptance criteria
(`t_2e8ad397`). FatSecret is never called from CI (the lane is IP-whitelisted per
account); the Premier behaviour is pinned with fixtures and recorded from a live
probe.

## 1. Server — the FatSecret leg works now (AC1, AC2)

- [x] `apps/api/src/features/foodapi/fatsecret.ts`: token body now asks for
      `scope: 'premier barcode'` (a Basic key still gets a `basic` token, so
      search/detail keep working and a missing barcode scope stays honest).
- [x] `DEFAULT_SEARCH_PATH` moves to `/rest/foods/search/v3`; the stale
      "Basic-only" comment is replaced by the decision and its evidence
      (0/20 v1 rows carried a per-100 g value, 18/20 v3 rows did). `food.get`
      stays the authority on selection — v3's search payload is the search-page
      serving subset and can be `ml`-only.
- [x] Test: `fatsecret.test.ts` asserts the token body is
      `scope=premier+barcode` and not `scope=basic`; a v3-default test pins the
      path, params and a mapped per-100 g row; a v1-override test keeps
      `FATSECRET_SEARCH_PATH` honest; `fatsecret-search-ml.json` pins the
      ml-only gap.
- [x] `features/foods/service.ts`: `resolveBarcode` — cache (`foods.barcode`,
      zero network) → OFF → FatSecret GTIN-13 (UPC-A padded). One best food,
      cached on hit; a miss returns `found: false` + the note that offers a
      custom food; `cache: false` keeps `searchLive`'s section view read-only.
- [x] `features/foods/router.ts`: `foods.lookupBarcode` replaces the cache-only
      `foods.barcode` stub (nothing else called it).
- [x] `resolveBarcode` answers only from a rung that carries nutrition: a product
      with an empty nutrient block (a non-food barcode — the live probe hit
      `Duschgel - Iris`) is skipped, the chain continues, and with no nutrition
      anywhere the answer is `found: false` with a note that names the product and
      offers a custom food (`off-product-empty.json` + two tests).
- [x] Tests: `food-data-quality.test.ts` covers OFF-first (and no FatSecret rung),
      GTIN-13 fall-through, the all-rungs-miss note, and the no-keys chain;
      `mcp.test.ts` covers the MCP tool against a stubbed FoodApi.

## 2. Web — scan beside the typed field (AC3, AC4)

- [x] `apps/web/src/lib/barcodeScan.ts`: `barcodeScanSupport` (capability
      detection: `BarcodeDetector` + `mediaDevices.getUserMedia`) and
      `startBarcodeScan` (camera stream, supported formats, decode loop, stop on
      first retail code, honest errors).
- [x] `apps/web/src/components/BarcodeScanSheet.tsx`: the camera pane behind the
      button; releases the stream on unmount or cancel.
- [x] `FoodSearchSheet.tsx`: the scan button renders **only** where
      `barcodeScanSupport().supported`; otherwise the reason is stated and the
      typed field is the fallback. A decoded code is written into the search
      field (`acceptScanned`), so scan and typed barcode both land on
      `foods.lookupBarcode` — one branch, one procedure, and a barcode is never
      fanned out to the three-source list. Not-found renders the custom-food
      offer instead of an error.
- [x] Tests: `lib/barcodeScan.test.ts` (support detection, decode→stop→single
      report, decoder failure, the 8–14 digit rule);
      `components/FoodSearchSheet.barcode.test.tsx` (no button without the API +
      reason shown, button + camera pane with it, scan and typed produce the same
      lookup call, honest miss with the custom-food affordance).

## 3. MCP — the agents' nutrition surface (AC5, AC6)

- [x] `mcp/server.ts`: `lookup_barcode(barcode)` returns `get_food`'s payload
      under `food` plus `via` and `attempts`; a miss is `found: false` + note, not
      an error. The instructions block gains one BARCODES line and stays under
      the 2,000-char budget in both variants (1998 with the bridge).
- [x] `docs/nutrition-surface-for-agents.md`: which tools Chef and Coach use,
      what each returns, the unit/provenance rules, failure modes, and the
      standing fence (read the sources only through HealthForge MCP; write only
      through HealthForge's own MCP tools).
- [x] `scripts/verify-mcp.sh`: tool list gains `lookup_barcode`, the fence counts
      move to 19/21, and a live section looks the same barcode up twice (real
      product with per-100 g + portions + provenance, then `via: cache`), with an
      honest-miss branch for an instance without FatSecret keys.
- [x] OpenSpec: this change (`food-search`, `mcp-coach-surface` deltas).

## 4. Docs / evidence

- [x] `docs/fatsecret.md`: the Premier probe, the scope fix, the v3 decision and
      the barcode procedure; the native-MCP paragraph now records the owner's
      option-B decision.
- [x] `docs/sources-and-weighting.md`: the barcode exception is now "one best
      food", cache-first, OFF → FatSecret GTIN-13.
- [x] `.env.example`: the scope note, the Premier gate wording, and
      `FATSECRET_SEARCH_PATH` (v3 default, v1 for a Basic-only key).
- [x] `docs/evidence/p9/`: the browser run against a scratch instance — the sheet
      with and without a decoder, the camera pane, a decoded code, the typed
      fallback and a first-time FatSecret answer — plus the README that states
      which part was injected (`BarcodeDetector` is absent on Linux desktop
      Chrome) and why.
- [x] Gates: `nx run-many test --skip-nx-cache`, `biome check .`,
      `tsc --noEmit` (api + web), `openspec validate --all --strict`.

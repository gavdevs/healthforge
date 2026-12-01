# Tasks: add-p12-us-units-household-portions

P12 — verified against the board card's six acceptance criteria (`t_c288f7eb`).
Fixture-driven; CI makes no live calls.

## 1. Shared conversion + label module (AC6)

- [x] `packages/shared/src/utils/units.ts`: exact constants (G_PER_LB,
      G_PER_OZ, ML_PER_CUP/TBSP/TSP/FL_OZ, CM_PER_IN), grams↔lb/oz, kg↔lb,
      ml↔fl oz/cup/tbsp/tsp, cm↔in, plus one formatter per readout
      (`formatWeightGrams`, `formatWeightKg`, `formatRateKgPerWeek`,
      `formatWaterMl`, `formatVolumeMl`, `formatLengthCm`, `formatPortionLabel`).
- [x] `parseQuantityToGrams` now imports the same mass constants — one source
      of truth for lb/oz/kg/g.
- [x] `units.test.ts`: exact constants, round-trips, kitchen ratios, and the
      label examples from the card ("3.5 lb (1,588 g)", "5.3 oz (151 g)",
      "1 chop (5.3 oz · 151 g)", "84.5 fl oz (2,500 ml)", "38 in (96.5 cm)").

## 2. Units preference (AC1, AC2)

- [x] `UnitsDisplaySchema` (`us` | `metric`, default `us`) in shared settings.
- [x] `settings.service`: the `units` row carries `display` (default `us`) and
      keeps the legacy `weight` override; `getWeightUnit` derives from display
      when no override; setters keep the pair consistent.
- [x] `settings.getUnitsDisplay` / `settings.setUnitsDisplay` tRPC procedures.
- [x] Web: `useUnitsDisplay()` (react-query, defaults `us`); Progress page's
      kg/lb toggle becomes the persisted US/metric toggle.
- [x] All readouts honour it: weight trend/latest/rate, body metrics + compare
      deltas, diary entry quantities, water card + goal, portion labels, recipe
      cooked weight + basis, quantity-sheet preview.
- [x] Inputs unchanged: grams field, cooked-weight grams, water goal ml, tape
      cm. The weigh-in field still takes the display unit and converts at submit.
- [x] Tests: preference round-trip through tRPC; survives a database reopen;
      a logged 100 g entry is identical under both preferences.

## 3. Household portions (AC3, AC4, AC5)

- [x] `foods.portions` (service `foodPortions`): cache-first; an uncached row
      reuses the select path for exactly one detail call, then caches. Empty
      array = the source offers none.
- [x] `FoodRows`: "+ portions" on live rows (lazy `foods.portions` query) and
      on cached rows (already-loaded portions); chips render
      `formatPortionLabel`; empty/error answers are stated honestly.
- [x] `FoodSearchSheet`: a picked chip preselects the portion
      (`initialPortionName`) and caches the food, so logging costs no network.
- [x] `QuantitySheet`: portion chips in the display unit, a picked portion's
      footer shows name + US weight + exact grams; grams input stays primary.
- [x] Mapping sheet: a mapped line lists its food's portions (local
      `foods.get`, zero network) and a picked portion writes its grams into the
      line; `mapped as "1 chop"` is shown; the line's own grams input remains.
- [x] Tests: lazy one-fetch + cached zero-fetch; portion logs name + grams;
      no-portion food returns []; the "Garlic Pork Chops" line maps 2 × 151 g
      and the recipe's totals/per-100g/per-portion follow the grams.
- [x] Web display test: the quantity sheet labels `1 chop (5.3 oz · 151 g)` in
      US and `1 chop (151 g)` in metric, with the grams input untouched.

## 4. Docs / spec

- [x] This change's `proposal.md`, `tasks.md`, and spec deltas for
      `food-search` (portions) and `food-diary` (display units).

## Verification

- [x] `npx vitest run` per package — shared 9 files / 93 passed; api 20 files /
      136 passed + 3 skipped; web 9 files / 28 passed
- [x] `tsc --noEmit` on `apps/api` and `apps/web` — clean
- [x] `pnpm lint` — biome exit 0 (warnings only, none new)
- [x] `pnpm spec:validate` — 14 passed, 0 failed (`--strict`)

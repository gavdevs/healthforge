# Proposal: add-p12-us-units-household-portions

## Why

The owner's report (2026-12-01), verbatim intent:

> "Everything is in metric. I'm in the US. I don't use metric except for when
> weighing things. I do like to use grams."
> "If I'm choosing a pork chop … I should have the option to choose a single
> pork chop rather than a weight (because sometimes I may not know)."

Two gaps, one theme — the app speaks metric at the owner and only offers grams:

1. **Every readout is metric.** Body weight, the trend rate, tape metrics,
   water, cooked pot weights and portion labels all render kg / cm / ml / g.
   There is no units preference, and the one `units` setting row (a kg/lb
   override for the weigh-in field) does not reach anything else.
2. **Household portions are buried.** USDA detail records already carry
   `foodPortions` ("1 chop", 151 g), and the adapters already map them, but a
   portion can only be chosen _after_ a food is selected — and the label is a
   bare `name (grams g)`. The owner wants to pick "1 chop" in the search list
   itself, and to see it in US units.

The input model does not change: **grams stay the input** (the scale), and the
database stays metric. This change is display + one lazy fetch.

## What Changes

- **A display-units preference.** The `units` setting row gains
  `display: 'us' | 'metric'` (default `us`), exposed as
  `settings.getUnitsDisplay` / `settings.setUnitsDisplay` and toggled on the
  Progress page (where the units controls already lived). The stored weight
  unit derives from it (`us` → lb, `metric` → kg) so the two cannot disagree.
- **One shared conversion module** — `packages/shared/src/utils/units.ts`:
  exact constants (lb = 453.59237 g, oz = 28.349523125 g, US cup/tbsp/tsp/fl oz,
  cm↔in), the conversions, and every label formatter
  (`formatWeightGrams`, `formatWeightKg`, `formatRateKgPerWeek`,
  `formatWaterMl`, `formatVolumeMl`, `formatLengthCm`, `formatPortionLabel`).
  No screen does its own arithmetic.
- **Every mass/volume/tape readout honours it**: weight trend + latest + rate,
  body metrics and their compare deltas, the diary's entry quantities, the
  water card and goal, portion labels, the recipe cooked pot weight and its
  `basis:` line, and the quantity sheet's preview. Grams/ml/cm stay visible as
  the secondary number where the scale reading matters ("3.5 lb (1,588 g)").
- **Inputs are never converted.** The grams field, the cooked-weight field, the
  water goal (ml) and the tape fields keep their canonical units; the weigh-in
  field keeps taking the display unit and converting at submit (as it did).
- **Search-time portions.** A new `foods.portions` query returns one live
  food's portions, cache-first. An uncached row costs exactly one detail call
  (then it is cached like a selection), so `searchLive`'s payload is unchanged
  and USDA's DEMO_KEY budget is not spent on every search. Search rows grow a
  "+ portions" affordance; picking a chip preselects the portion in the
  quantity sheet.
- **Portions in the mapping sheet.** Each ingredient line with a mapped food
  lists that food's portions as chips ("1 chop (5.3 oz · 151 g)"); picking one
  writes the portion's grams into the line. Only grams are persisted — the
  portion name is the display of where the grams came from.
- **Honest empty answer.** A food with no household portion returns `[]`; the
  UI says "no household portions for this food — type grams". No portion size
  is ever guessed.

## Out of scope

Changing the grams-first input model; converting anything at rest; portion
auto-guessing or synthesized "typical" weights; new food sources; any API
change beyond the additive `foods.portions` query and the settings procedures.

## Impact

- **Code:** `packages/shared/src/utils/units.ts` (+ tests),
  `packages/shared/src/schemas/{settings,foods}.ts`,
  `apps/api/src/features/settings/{service,router}.ts`,
  `apps/api/src/features/foods/{service,router}.ts`,
  `apps/web/src/lib/units.ts` + `trackers.ts`,
  `apps/web/src/routes/{diary,progress,recipes}.tsx`,
  `apps/web/src/components/{FoodRows,FoodSearchSheet,QuantitySheet,TrackerCards}.tsx`.
- **Data:** no schema change. The `units` settings row gains a `display` field;
  a pre-P12 `{weight}` row still parses (weight wins, display derives).
- **Tests:** conversion + label unit tests in `packages/shared`; a quantity-sheet
  display test in web; an API acceptance suite (preference persistence, grams
  unchanged by display, lazy/cached portion fetch, the "Garlic Pork Chops"
  worked example, and the honest empty answer) over fixtures — no live calls.

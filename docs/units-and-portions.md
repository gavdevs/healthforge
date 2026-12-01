# Units and household portions (P12)

## The rule: grams in, US units out

The owner weighs food in grams and reads the app in US customary. So:

- **Storage is metric, always.** Food grams, water ml, body kg, tape cm and
  cooked pot weights are stored exactly as measured. The display preference
  never rewrites a row.
- **Inputs are canonical.** The grams field takes grams, the cooked-weight field
  takes grams, the water goal takes ml, tape takes cm. Only the weigh-in field
  takes the display unit (lb when `us`) and converts at submit — as it always
  has.
- **Readouts honour `units.display`** (`us` | `metric`, default `us`, stored in
  the `settings` table under the `units` key). US shows lb (one decimal) or oz
  under a pound, with the exact grams secondary — `3.5 lb (1,588 g)`,
  `5.3 oz (151 g)`. Volumes pick cup → tbsp → tsp (fl oz for water), tape shows
  inches with cm secondary. `metric` restores kg/g/ml/cm.
- **One implementation.** `packages/shared/src/utils/units.ts` owns the exact
  constants (pound = 453.59237 g, ounce = 28.349523125 g, US cup/tbsp/tsp/fl oz,
  inch = 2.54 cm), every conversion, and every label formatter. Screens call it;
  they do not do arithmetic.

Switching the preference is immediate (react-query invalidation) and persistent
(the settings row survives a restart). The stored weight unit is derived from
the preference (`us` → lb, `metric` → kg), so the two cannot disagree; a
pre-P12 `{weight}` settings row still parses, and its explicit value wins.

## Household portions

USDA detail records carry `foodPortions` ("1 chop", 151 g), and FatSecret/OFF
carry serving equivalents. Those were already mapped into `Portion[]`, but only
reachable after selecting a food.

- **`foods.portions`** answers one food at a time, cache first. An uncached row
  costs exactly one source detail call; the draft is then cached like a
  selection, so the pick, every later expand, and the eventual log are free.
  USDA's free `DEMO_KEY` tier is 30 requests/hour, so `searchLive`'s payload is
  deliberately unchanged — portions are fetched only for a row the owner opens.
- **Search-time choice.** Live rows and cached rows show a "+ portions"
  affordance; a chip ("1 chop (5.3 oz · 151 g)") preselects that portion in the
  quantity sheet. The grams input stays primary — portions are the shortcut for
  "I don't know the weight".
- **Mapping sheet.** A mapped ingredient line lists its food's portions from
  the local cache and a chip writes the portion's grams into the line. Only the
  grams are persisted; `mapped as "1 chop"` is the display of where they came
  from.
- **Honesty.** A food with no household portion answers `[]` and the UI says
  "no household portions for this food — type grams". No portion size is ever
  guessed, and a label like "3 oz" is the source's own wording, never a
  synthesized one.

Water stays canonical in ml; the water goal input is ml and the display adds
fl oz beside it when `us`.

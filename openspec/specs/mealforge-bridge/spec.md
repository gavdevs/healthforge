# mealforge-bridge Specification

## Purpose

The nutrition layer over mealforge's recipe base: chef recipes mirror in read-only (needs-mapping, every ingredient line), the owner maps each line to a real food + grams once in the web UI — no auto-matching engine — and the recipe becomes a loggable `recipe`-provenance food, per-100g / per-cooked-gram / per-portion, with re-syncs preserving his mapping and logged history (the snapshot rule). Config-gated end to end by `MEALFORGE_URL`, with the two chat tools (`import_mealforge_recipe`, `log_mealforge_recipe`) hidden entirely when it is unset.

## Requirements

### Requirement: The bridge is config-gated end to end

The recipe bridge SHALL be enabled when `MEALFORGE_URL` is set, and hidden entirely when it is
unset: no bridge MCP tools in `tools/list`, no bridge surface in the web Recipes section, and no
bridge semantics in the coach instructions block.

#### Scenario: unset hides the bridge entirely

- **WHEN** the server runs without `MEALFORGE_URL`
- **THEN** `tools/list` answers exactly the 16-tool base surface with neither bridge tool
  present, and the web Recipes section reports the bridge as unconfigured

#### Scenario: set registers both tools

- **WHEN** the server runs with `MEALFORGE_URL` set to a reachable mealforge
- **THEN** `tools/list` answers exactly 18 tools including `import_mealforge_recipe` and
  `log_mealforge_recipe`, and the web Recipes section lists chef recipes for import

### Requirement: Import mirrors a chef recipe read-only

Importing a mealforge recipe SHALL fetch it server-side over read-only HTTP GET and store the
mirror: the recipe row (mealforge id, title, servings, match state `needs-mapping`, synced-at)
plus one map row per ingredient line carrying the line's text. Re-importing the same mealforge
recipe id SHALL update the existing mirror, never duplicate it; an unknown id SHALL answer a
clear not-found error.

#### Scenario: a real chef recipe lands needs-mapping with every line

- **WHEN** a mapped-ready mealforge instance is configured and a real recipe is imported
- **THEN** the mirror holds the recipe with `matchState = needs-mapping` and one map row for
  every ingredient line the recipe carries, in mealforge's order

#### Scenario: import is retry-safe

- **WHEN** the same recipe is imported twice
- **THEN** exactly one mirror row exists for that mealforge id and the second import re-syncs
  it in place

### Requirement: The owner owns the mapping

The mapping screen SHALL present one row per ingredient line, pre-filled client-side with the
top local search hit for the line and a grams guess parsed from the recipe quantity where a
mass unit parses. Every prefill SHALL be overridable — a per-line food search and a grams field.
The server SHALL persist only owner-confirmed rows, and the codebase SHALL contain no
auto-matching engine, no alias tables, and no confidence thresholds.

#### Scenario: prefills are convenience, not commitments

- **WHEN** the mapping screen opens for a recipe whose lines match cached foods
- **THEN** each row shows a suggested food and a parsed grams guess, and replacing either with a
  different food or grams before saving stores the owner's values, not the suggestion

#### Scenario: unparseable quantities leave the grams to the owner

- **WHEN** a line's quantity has no mass unit ("1 can", "to taste")
- **THEN** the grams field stays empty and the row saves only what the owner types

### Requirement: Nutrition computes from the mapped foods

Saving a mapping SHALL compute the recipe's nutrition from the mapped foods' per-100g values
and grams, and SHALL expose the three logging views: per-100g on the raw basis, per-cooked-gram
when a cooked weight is entered, and per-portion against servings.

#### Scenario: saved values match a hand-check

- **WHEN** every line of a recipe is mapped and saved
- **THEN** the computed per-100g, per-cooked-gram, and per-portion values equal a hand-check of
  the mapped foods' per-100g values scaled by their grams

### Requirement: The stored food is recipe-provenance, ranked below lab

A completed mapping SHALL store the recipe as a `recipe`-provenance food whose per-100g is per
basis gram (cooked weight when present, else the raw sum) with portions of `basis / servings`,
and micronutrients summed from the mapped foods. The recipe SHALL then appear in local food
search ranked below `lab` data, loggable like any cached food.

#### Scenario: mapped recipes surface in food search

- **WHEN** food search runs after a recipe completes mapping
- **THEN** the recipe appears as a `recipe`-provenance result ranked in the tier below `lab`,
  loggable like any cached food

### Requirement: Cooked weight is optional and once

Entering a cooked weight SHALL flip the recipe's logging basis to per-cooked-gram — the
stored food's per-100g and portion grams recompute against the cooked weight — and SHALL
survive re-syncs, since it is the owner's measurement, not mealforge's data. Without a cooked
weight, logging SHALL fall back to per-portion/servings on the raw basis.

#### Scenario: the pot is weighed once

- **WHEN** the owner enters the finished pot's weight for a mapped recipe
- **THEN** the recipe's food recomputes per cooked gram, its portion becomes cooked weight
  divided by servings, and a later re-sync keeps the value

### Requirement: Chat logs a mapped recipe by grams or portions

`log_mealforge_recipe` SHALL log grams or portions of a **mapped** recipe to a meal occasion,
computing values from the recipe food's log-time snapshot exactly as `log_food` does, and
SHALL refuse an unmapped recipe with a pointer to the web mapping screen. It is NOT retry-safe:
a repeated call double-logs, and the coach instructions SHALL say so.

#### Scenario: 412 grams of a mapped 4-serving recipe to dinner

- **WHEN** Coach calls `log_mealforge_recipe` with 412 grams of a mapped 4-serving recipe for
  dinner
- **THEN** a dinner entry exists whose kcal and macros come from the snapshot at log time

#### Scenario: unmapped recipes refuse

- **WHEN** the tool is called for a recipe still `needs-mapping`
- **THEN** the call answers an error telling the owner to map the recipe in the web app first,
  and no diary entry is created

### Requirement: Re-sync protects history and the owner's work

Re-importing after Chef edits a recipe SHALL update the mirror's title, servings, and lines
while leaving previously logged diary entries untouched (the snapshot rule). Map rows whose
line text is unchanged SHALL keep their food and grams; only changed lines SHALL return to
needs-mapping; the cooked weight SHALL survive.

#### Scenario: Chef edits, history holds

- **WHEN** a recipe with logged diary entries is edited in mealforge and re-synced
- **THEN** the previously logged entries are byte-identical, unchanged lines keep their
  mappings, and changed lines alone are unmapped again

### Requirement: The 20-kcal accuracy claim is executable

FR-11's accuracy acceptance — a mapped recipe logged via the bridge versus logged manually
food-by-food with the same foods and grams — SHALL hold as an automated test asserting the two
totals differ by fewer than 20 kcal.

#### Scenario: bridge versus manual on the same recipe

- **WHEN** the same mapped recipe is logged once via `log_mealforge_recipe` and once as
  ingredient-by-ingredient `log_food` calls with proportionally identical foods and grams
- **THEN** the two diary totals differ by less than 20 kcal

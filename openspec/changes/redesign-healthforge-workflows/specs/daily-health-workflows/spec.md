# Daily health workflows

## Purpose

Connect the owner's day, captured evidence, weekly review and approved plans without adding alternate sources of truth across clients.

## ADDED Requirements

### Requirement: Today leads to the next action

Today SHALL show the server-local day, nutrition against targets, and the next relevant log or training action. Dated diary history and existing web destination links SHALL remain resolvable. LP3 SHALL keep Today, Log, Body and Plan, with a scheduled session reachable from Today and Plan.

#### Scenario: A training day and a rest day

- **WHEN** the owner opens Today on a training day, then a day without scheduled training inside the block
- **THEN** the first offers the dated prescription and the second says rest with the next dated session if known; neither invents a workout or hides food logging

#### Scenario: Narrow navigation and direct links

- **WHEN** the owner opens any existing web route at 390 CSS px or on desktop
- **THEN** the destination loads with the primary action and route context reachable without horizontal page scrolling; Back returns to the originating day or list selection

### Requirement: Capture reports recorded facts

Both clients SHALL keep weighed food and weighed recipe servings in grams, preserving the chosen meal and dated snapshot. Search, barcode, recents and supported recipe paths SHALL converge on a quantity-confirmation step; a result, serving guess or mapped ingredient SHALL NOT become a log merely by browsing.

#### Scenario: Recipe and food amount remain grams

- **WHEN** the owner logs 180 g of a mapped recipe and 150 g of a cached food, then switches display units or resyncs the recipe
- **THEN** each receipt and history amount remains in grams and the logged nutrient snapshots remain unchanged

#### Scenario: Unavailable source or unconfirmed write

- **WHEN** a barcode is unresolved, the recipe bridge is disabled, or a food/water save has an unknown result
- **THEN** the client offers lookup recovery or hides the unavailable bridge as appropriate; it checks recorded data rather than silently retrying non-idempotent writes

### Requirement: Weekly review keeps evidence separate from decisions

Check-in and the LP3 Plan review summary SHALL link to the period, relevant logs and active plans. Review SHALL label suggestions, coverage gaps and time-off exclusions separately from actuals. Nutrition suggestions SHALL continue to use the existing engine and approval workflow, independent of workout performance.

#### Scenario: An under-logged period

- **WHEN** the engine returns insufficient data for a week with a partial workout and a nutrition time-off window
- **THEN** review shows missing diary evidence, exclusion and partial workout without inventing a calorie adjustment, activating a plan or treating missing values as zero

### Requirement: One preference governs body and training displays

Both clients SHALL reuse the server's units preference. Imperial SHALL render and accept body and free-weight loads in lb, weight rates in lb per period, and estimated band force in lbf with no user-visible kg or kgf equivalents. Metric SHALL remain selectable. Canonical API, MCP, storage, raw machine export and calculations SHALL remain unchanged by toggling preference.

#### Scenario: Bidirectional form and history parity

- **WHEN** the owner enters 220.462262 lb on web and views the corresponding 100 kg canonical measurement in Metric on LP3, then enters 100 kg on LP3 and switches to Imperial on web
- **THEN** canonical mass matches within 0.000001 kg in both directions, Imperial displays approximately 220.46 lb at two decimals, and opening or toggling a form or chart does not write either record

#### Scenario: Every displayed representation obeys the mode

- **WHEN** the same Imperial fixture is exercised on both clients through forms, labels, error text, history, chart axes and tooltips, accessibility names, prescriptions and review/data summaries
- **THEN** no user-facing body or training reference emits kg or kgf, band force is labeled as an estimate, grams and nutrient units are unchanged, and raw export/import preserves canonical values

#### Scenario: Coach relays evidence in the selected mode

- **WHEN** Coach presents a workout or weigh-in summary to the owner from canonical tool data and Imperial is selected
- **THEN** the user-facing summary uses lb and estimated lbf; the underlying tool payload still carries its canonical values and units

### Requirement: Device boundaries preserve access

Web SHALL remain the editing destination for recipe mapping/resync, photo comparison, equipment management and backup/restore. LP3 SHALL expose supported logging, summaries and a named web handoff for web-only tasks; it SHALL NOT imply that raw exports or private photos are available to Coach.

#### Scenario: Administrative task begins on LP3

- **WHEN** the owner wants to remap a recipe or inspect a photo from the LP3 recipe or Body view
- **THEN** the view names the corresponding web destination while keeping mapped recipe logging or weight history locally usable; Coach receives no photo bytes or URLs

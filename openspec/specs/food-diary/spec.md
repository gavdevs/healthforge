# food-diary Specification

## Purpose

The record of what was actually eaten: a day view with meal occasions, grams-first logging with the snapshot rule (entries keep the nutrition they were logged against), quick-add for restaurant meals, copy meal/day, and live totals against the day's targets.

## Requirements

### Requirement: Day view with meal occasions

The diary SHALL present a day view divided into breakfast, lunch, dinner, and snack
occasions, each listing its entries with food name, quantity, and per-entry kcal/macros.
The day view SHALL show live kcal and macro totals for the whole day and per occasion.

#### Scenario: a full day logs correctly

- **WHEN** a user logs breakfast, lunch, dinner, and snacks from search with grams
  quantities
- **THEN** entries land in their occasions, totals update live, and no render errors occur

### Requirement: Grams-first quantities with portions secondary

Food entries SHALL default to a grams quantity (the user weighs everything). Named
portions stored on the food (e.g. "1 cup" / "serving") SHALL be selectable, resolving to
their gram weight. Editing an entry's quantity SHALL recompute from the log-time snapshot,
not the current foods row.

#### Scenario: portion resolution

- **WHEN** an entry is logged by portion name
- **THEN** the resolved gram weight is stored with the entry and the day totals use it

### Requirement: Snapshot rule

Each diary entry SHALL capture the food's name, brand, provenance, per-100g core
nutrients, micronutrient vector, and nutrientCount at log time in a snapshot stored on the
entry, and SHALL compute and store the entry's kcal/macros from that snapshot. Later
changes to the `foods` table SHALL NOT rewrite existing entries.

#### Scenario: edit a cached food after logging

- **WHEN** a food row is edited after entries were logged against it
- **THEN** those entries keep their logged-time values

### Requirement: Micronutrient day panel

The diary SHALL aggregate each day's micronutrients from entry snapshots into a day panel
showing per-nutrient totals with units.

#### Scenario: day micros after a lab-tier log

- **WHEN** a day includes an entry logged from a lab-provenance food with a full vector
- **THEN** the panel reports that food's micronutrient contributions in the entry's units

### Requirement: Diary conveniences

The diary SHALL provide: quick-add entries (kcal + macros only, no food), copy-meal and
copy-day (snapshots preserved), recents and favorites surfaced in the food search sheet,
and a settings-level daily goal (kcal + protein/carbs/fat) shown against live totals.

#### Scenario: quick add a restaurant meal

- **WHEN** a user quick-adds 800 kcal with 40 g protein and no food
- **THEN** an entry appears in the chosen occasion and the day totals include it

#### Scenario: copy yesterday

- **WHEN** a user copies a previous day into the current day
- **THEN** all entries duplicate with their log-time snapshots into the target date

### Requirement: Custom foods

The user SHALL be able to create and edit label-entry foods (name, brand optional,
per-100g values, named portions) that live in the same `foods` table with `user`
provenance, are searchable locally, and log like any other food.

#### Scenario: restaurant meal saved once

- **WHEN** a user saves a custom food and later searches for it
- **THEN** it is found by local search instantly and logs with its saved values

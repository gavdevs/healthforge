# workout-tracking — fine muscle taxonomy delta

## ADDED Requirements

### Requirement: Fine muscle tags roll up to six families

The app SHALL store 14 canonical fine tags (chest, back, front/side/rear-delts,
biceps, triceps, forearms, core, glutes, quads, hamstrings, calves, adductors)
and SHALL expose six families (chest, back, shoulders, arms, core, legs). Every
fine tag SHALL belong to exactly one family. The volume report SHALL keep the
fine table with each entry's family and SHALL add a family table computed as the
fine table's sum by `rollUpFamilies` — never a second hand-rolled loop.

#### Scenario: family totals equal the sum of their fine rows

- **WHEN** an exercise lists quads, glutes and hamstrings and one set contributes
  500 kg to each fine tag
- **THEN** the `legs` family entry reports 1,500 kg, and every family total in
  the report equals the sum of its fine rows

#### Scenario: an unmatched free log stays visible

- **WHEN** a logged exercise name resolves to no library row
- **THEN** its tonnage appears in the `other` bucket with its own honest family
  marker, outside the six-family roll-up, rather than being silently dropped

### Requirement: The legacy nine collapse once, with even shares

Migration 0012 SHALL rewrite the three shipped rows carrying the coarse
`shoulders` tag into front/side/rear delt heads, recording a per-tag share of
`1/3` in `exercises.muscle_group_shares`, and SHALL leave every other row's
shares `NULL` (every tag counts 1.0). The read path SHALL apply the stored share
to volume and set count and SHALL never re-derive it. No row may carry a coarse
`shoulders` tag after the migration.

#### Scenario: a bench set keeps its shoulders total

- **WHEN** a pre-migration bench set contributes 2,400 kg under the coarse
  `shoulders` tag
- **THEN** after migrating, front/side/rear delts each show 800 kg and the
  `shoulders` family shows 2,400 kg — unchanged from history

#### Scenario: no coarse tag survives

- **WHEN** the migration completes on a database at 0011
- **THEN** no `exercises.muscle_groups` array anywhere contains `shoulders`

### Requirement: The seeded exercise library carries per-movement setup

The library SHALL seed one row per `base_movement` from the captured 58 Harambe
cards — 51 movements — with `name` equal to `base_movement`, `setup` copied
verbatim (`singled`, `doubled`, or `NULL` when the card publishes none), the
card's fine tags, and the sorted union of its equipment tokens. Import
violations SHALL fail loudly rather than guess. A read surface SHALL list the
library and filter it by fine tag/family and setup.

#### Scenario: setup is never derived

- **WHEN** the library is seeded from the cards
- **THEN** Bench Press is `doubled`, Front Squat and Good Morning are `singled`,
  and Push-ups is `NULL` because its card publishes no setup

#### Scenario: multi-card movements agree

- **WHEN** one movement is sold with several equipment variants
- **THEN** the cards must agree on setup and muscle tags and the row carries the
  sorted union of their equipment tokens, or the import throws

### Requirement: The owner's equipment inventory is seeded honestly

The equipment table SHALL seed the owner's five 38 in bands (Orange, Yellow,
White, Light Green, Heavy Green) with published length/width/thickness and the
published singled lbf rating, and the three platforms (CyberPlate, original
Plate, T Plate) with a 1,000 lb working load plus routing and handling. Every
seeded band SHALL leave `min_force_n`, `max_force_n`, `rest_length_mm` and
`max_elongation_mm` `NULL`. Platforms SHALL store no dimensions.

#### Scenario: a rating is not a force curve

- **WHEN** the inventory is seeded
- **THEN** each band row carries `rated_lbf_min/max` but no force spec, the
  picker labels it "force spec missing", and a set using it stores
  `volumeJ: null` rather than zero

#### Scenario: the plates publish no dimensions

- **WHEN** the three platform rows are read
- **THEN** their dimension columns are `NULL`, while working load, routing and
  handling are populated from the manuals

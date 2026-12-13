# Exercise library and the fine muscle taxonomy

How HealthForge names muscles, keeps the owner's history comparable, and
seeds the Harambe System movement library. Vocabulary, migration and import
all read from one typed module, `packages/shared/src/utils/muscleTaxonomy.ts`.

## Fourteen fine tags, six families

| Family      | Fine tags                                    |
| ----------- | -------------------------------------------- |
| `chest`     | chest                                        |
| `back`      | back                                         |
| `shoulders` | front-delts, side-delts, rear-delts          |
| `arms`      | biceps, triceps, forearms                    |
| `core`      | core                                         |
| `legs`      | glutes, quads, hamstrings, calves, adductors |

Every fine tag belongs to exactly one family; the family is computed, never
stored twice. A volume report keeps the fine table and adds a family roll-up
that is the fine table's own sum (`rollUpFamilies`). Fine tags that the legacy
vocabulary never had — `forearms`, `calves`, `adductors` — are deliberately
`null` in the legacy map rather than force-fitted into a neighbour.

## The legacy nine and the one-time collapse

The starter library shipped with nine coarse tags: `chest`, `back`,
`shoulders`, `quads`, `hamstrings`, `glutes`, `biceps`, `triceps`, `core`.
Eight map 1:1 to a fine tag. `shoulders` expands to all three delt heads.

A coarse tag cannot be split truthfully, so migration 0012 applies the map
**once** and records a share per tag in `exercises.muscle_group_shares` (a JSON
array parallel to `muscle_groups`; `NULL` means every tag counts `1.0`, as it
does for every new row). A collapsed coarse tag gives each member
`1 / |expansion|` — `1/3` for the delts. Weights live with the data and are
never re-derived at read time.

The point is that history stays comparable at the family level. A bench set
worth 2,400 kg of `shoulders` tonnage becomes:

| Tag         | Share |   Volume |
| ----------- | ----: | -------: |
| chest       |     1 | 2,400 kg |
| triceps     |     1 | 2,400 kg |
| front-delts |   1/3 |   800 kg |
| side-delts  |   1/3 |   800 kg |
| rear-delts  |   1/3 |   800 kg |

Family `shoulders` = 800 + 800 + 800 = **2,400 kg**, exactly the old coarse
number. Exactly three shipped rows ever carried `shoulders` — `Barbell Bench
Press`, `Overhead Press`, `Dumbbell Lateral Raise`; after the migration no row
carries it anywhere.

## The seeded library

Source: `docs/research/harambe-catalogue/exercises.json` captured from the
public storefront at commit `d04a4e5`. The capture holds **58 demonstration
cards**; they collapse onto **51 movements**, one `exercises` row per
`base_movement`. Six movements are sold with more than one equipment variant
(Bent Over Row, Calf Raises, Front Raises, RDL, Shrugs, Tricep Extensions); the
cards must agree on setup and muscle tags, and their equipment tokens are
unioned and sorted.

- `setup` is the card's own `singled` / `doubled` value, or `NULL` where the
  card publishes none (`Push-ups`, `Copenhagen Adductor` — both
  bodyweight-only). It is **never derived**. The vendor's "doubled below the
  waist, singled above" line is a teaching heuristic contradicted by its own
  cards (Bench Press is doubled; Front Squat and Good Morning are singled).
- `muscle_groups` are the card's fine tags. The vendor's 13 raw strings map
  explicitly; an unmapped string throws with the card id.
- One card, `Standing Band Adduction`, ships an empty vendor list and flags
  its `adductors` tag as derived from the vendor's own muscle text. That is
  the only accepted disagreement, and the flag is kept as a comment in the
  import module.

`scripts/import-harambe-exercises.ts --check` prints every violation and exits
1; `--emit-sql` prints the 51-row INSERT that migration 0012 mirrors. A drift
test migrates an in-memory database and proves the SQL equals the import
output.

## Equipment inventory

Migration 0012 seeds the owner's five 38 in bands (Black and Blue Kong are not
his) and three platform rows: the two plates he owns (the original
pre-CyberPlate Plate and the T Plate) plus the CyberPlate the store sells
today. Bands carry the published dimensions and the **published singled
rating**; the force-spec columns (`min_force_n`, `max_force_n`,
`rest_length_mm`, `max_elongation_mm`) stay `NULL` on every seeded band.

| Label                  | L × W × T (in) | Layers | Rated lbf (singled) |
| ---------------------- | -------------- | -----: | ------------------: |
| Orange 38 in band      | 38 × 1/4 × 1/8 |     12 |                5–10 |
| Yellow 38 in band      | 38 × 1/4 × 1/4 |     25 |               10–20 |
| White 38 in band       | 38 × 1/2 × 1/4 |     25 |               20–40 |
| Light Green 38 in band | 38 × 1 × 1/4   |     25 |               40–80 |
| Heavy Green 38 in band | 38 × 2 × 1/4   |     25 |              80–160 |

Platforms carry no dimensions (none are published): CyberPlate, the original
pre-CyberPlate Plate, and the T Plate, each with a 1,000 lb working load and
the manufacturer's routing/handling notes.

## Fences

- **No vendor media.** The 58 demo MP4s and thumbnails are the vendor's
  copyrighted assets; the library stores names, muscles, setup and equipment
  only. No media columns, no media files.
- **No force spec from a published rating.** A rating is not a curve point.
  A seeded band has no force spec until the owner measures or enters one, so
  band volume stays unavailable (`volumeJ: null`, never `0 J`) until then.
- **`setup` is per-movement authority.** Copy it; never compute it from an
  exercise category.
- **No invented plate dimensions.** If the source publishes none, store none.

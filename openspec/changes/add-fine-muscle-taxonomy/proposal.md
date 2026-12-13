# Proposal: add-fine-muscle-taxonomy

Status: draft — owner card `t_a90b41c1`, following the Harambe catalogue capture at
`d04a4e5`.

## Why

The workout volume report stops at nine coarse muscle tags, so a curl is
"biceps or nothing" and a shoulder session cannot distinguish a press from a
lateral raise. The captured Harambe catalogue already names 14 fine tags and
groups them into six families, and it ships a 58-card movement library with a
per-movement `setup` value and equipment tokens. Keeping the coarse vocabulary
would throw that resolution away; replacing it without a migration would make
the owner's logged history incomparable overnight.

Two published numbers also deserve an honest home: the 38 in bands' dimensions
and singled lbf rating, and the plate working loads. Neither is a force curve.
Seeding them as equipment rows gives the picker real labels without pretending
the app can compute band volume before the owner measures a spec.

## What Changes

- **A shared fine taxonomy.** `packages/shared/src/utils/muscleTaxonomy.ts` owns
  14 canonical tags, six families, the legacy-nine map, and the roll-up helper.
  Every fine tag has exactly one family; `forearms`, `calves` and `adductors`
  are `null` in the legacy map rather than force-fitted.
- **An even-share collapse, materialized once.** Migration 0012 rewrites the
  three shipped rows that carried coarse `shoulders` to `front/side/rear-delts`
  with shares `1/3` each, stored in `exercises.muscle_group_shares`. A bench set
  keeps its old shoulders total (2,400 kg becomes 800 + 800 + 800); later rows
  keep `NULL` shares, meaning every tag counts 1.0. Weights are never re-derived
  at read time.
- **Stats gain a family table.** `volumeByMuscleGroup` becomes fine tags, each
  carrying its family; `volumeByFamily` is `rollUpFamilies` of that table, not a
  second hand-rolled loop. The read path applies the stored shares to volume and
  set count. Band sets stay outside the weight math (P18 fence).
- **The 51-movement library.** Migration 0012 inserts one row per
  `base_movement` from the captured 58 cards, with `setup` copied verbatim (or
  `NULL` where the card publishes none), the fine tags, and the sorted union of
  equipment tokens. A pure import module and a drift test keep the migration and
  the source JSON identical.
- **The owner's equipment inventory.** Five 38 in bands and three platforms,
  with published dimensions/rating and plate load/routing/handling. Every seeded
  band leaves the force-spec columns `NULL`; a rating is not a curve point.
- **Surfaces.** A read-only `exercises.list` tRPC procedure, a `list_exercises`
  MCP tool, and a collapsible Exercise library plus richer Equipment rows on the
  Workouts page. A spec-less band shows "force spec missing"; the server stores
  `volumeJ: null`, never a fake zero.

## Out of scope

- No vendor media. The demo videos and thumbnails are not copied, linked from
  the app, or given columns.
- No force curve for a seeded band. The owner still measures/enters it; the
  published lbf range is stored only as `rated_lbf_min/max`.
- No new `drizzle-kit generate` output — migration 0012 is hand-written SQL with
  a journal entry.
- No LP3/Kotlin change, no exercise editing UI, no progression engine, no
  movement-level media.
- No split of a coarse tag beyond the documented `shoulders` expansion.

## Impact

- `packages/shared`: taxonomy module, schemas (`MuscleTagSchema`,
  `MuscleFamilySchema`, `SetupSchema`, `ExerciseView`, `ListExercisesInput`,
  equipment columns, `volumeByFamily`).
- `apps/api`: schema columns, migration 0012, migrations tests, import module +
  drift test, stats read path, exercises service/router, MCP tool, equipment
  inventory + service columns.
- `apps/web`: family volume chart, Exercise library section, Equipment
  dimensions/rating/platform rows, honest spec-less preview.
- Docs: new `docs/exercise-library.md`; `docs/band-equipment.md` updated; MCP
  write-contract table gains `list_exercises`.

## Worked example

The owner logs a bench session of 4×10 at 60 kg (2,400 kg tonnage). The bench
row lists `chest`, `triceps`, `front-delts`, `side-delts`, `rear-delts` with
shares `1, 1, 1/3, 1/3, 1/3`. The fine report shows chest 2,400, triceps 2,400,
and each delt 800; the family report shows shoulders 2,400 — exactly the number
the pre-migration coarse report showed. A later Back Squat row lists quads,
glutes and hamstrings with `NULL` shares, so one 5×100 set puts 500 kg into each
fine tag and 1,500 kg into the `legs` family.

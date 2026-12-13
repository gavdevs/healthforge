# Tasks — add-fine-muscle-taxonomy

## 1. Shared vocabulary

- [ ] `packages/shared/src/utils/muscleTaxonomy.ts`: 14 fine tags, 6 families,
      `FAMILY_OF_FINE`, `FINE_TAGS_BY_FAMILY`, both legacy directions, guards,
      `familyOfTag`, `expandLegacyTag`, `legacyTagWeight`, `rollUpFamilies`
- [ ] Unit tests: partition, three legacy nulls, shoulders → 3 delts,
      `legacyTagWeight('shoulders') === 1/3`, unknown tag throws, family totals
      equal their fine rows
- [ ] Re-export from `packages/shared/src/utils/index.ts`

## 2. Schemas and read models

- [ ] `MuscleTagSchema`, `MuscleFamilySchema`, `SetupSchema`
- [ ] `EquipmentKindSchema` gains `platform`; equipment view/input carry the nine
      nullable published columns
- [ ] `VolumeByMuscleGroup.family`, `VolumeByFamily`, `WorkoutStatsView.volumeByFamily`
- [ ] `ExerciseView` and `ListExercisesInput`

## 3. Database

- [ ] `exercises.setup` and `exercises.muscle_group_shares`; equipment columns in
      `db/schema.ts`
- [ ] Hand-written `0012_muscle_taxonomy_library.sql` + journal entry, ending
      `PRAGMA user_version = 12`
- [ ] Collapse exactly the three coarse `shoulders` rows with 1/3 shares; no
      `shoulders` tag remains
- [ ] Insert the 51 movements with `setup` verbatim and `NULL` shares
- [ ] Insert the 5 bands + 3 platforms, every band force-spec column `NULL`
- [ ] Migration tests: counts, head `user_version` 12, 65 exercises, 8 equipment
      rows, and an 0011→0012 upgrade test with a populated bench/OHP/lateral log

## 4. Import and inventory

- [ ] `features/workouts/exercise-import.ts`: explicit vendor→fine map, card
      collapse, every loud failure from the card
- [ ] `scripts/import-harambe-exercises.ts`: `--check` prints every violation and
      exits 1; `--emit-sql` prints the 51-row INSERT
- [ ] `features/equipment/inventory.ts`: typed eight-row inventory
- [ ] `exercise-import.test.ts`: 58→51, fabricated tag/setup failures, setup
      verbatim, and a migration drift guard against the import + inventory

## 5. Stats

- [ ] `muscleGroupsOf` returns `{tag, weight}`; length mismatch throws
- [ ] Volume and set count apply the stored share; band sets stay out
- [ ] Fine table with family + `rollUpFamilies` family table
- [ ] Update workouts/band tests with the bench 2,400 → delts 800 arithmetic;
      add a fine-only Back Squat legs test
- [ ] Update `scripts/seed-synthetic-workouts.ts` printed family expectations

## 6. Surfaces

- [ ] `exercises.list` tRPC query; mounted as `exercises` in `appRouter` only
- [ ] MCP `list_exercises` tool + contract row + write-contract doc row
- [ ] `verify-mcp.sh`: 26/28 tools and one `list_exercises` assertion
- [ ] Web: collapsible Exercise library with family chips; Equipment dimensions,
      published rating, platform load/routing/handling; spec-less preview says
      "force spec missing"; family volume chart

## 7. Docs

- [ ] New `docs/exercise-library.md` (taxonomy, collapse arithmetic, provenance,
      inventory, fences)
- [ ] Update `docs/band-equipment.md` for the new columns, seeded inventory and
      the rating-is-not-a-curve fence

## 8. Gates

- [ ] `pnpm exec nx run-many --target=test --all --skip-nx-cache --exclude=light-phone`
- [ ] `pnpm exec biome check .`
- [ ] `node scripts/check-web-corners.mjs`
- [ ] `pnpm exec tsc -p apps/api --noEmit`
- [ ] `pnpm exec tsc -p apps/web --noEmit`
- [ ] `pnpm exec openspec validate --all --strict`

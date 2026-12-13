// Validate the captured Harambe exercise cards and emit the migration's
// seeded INSERT, from the same pure mapping the API test pins:
//
//   pnpm --dir apps/api exec tsx ../../scripts/import-harambe-exercises.ts --check
//   pnpm --dir apps/api exec tsx ../../scripts/import-harambe-exercises.ts --emit-sql
//
// The default input is docs/research/harambe-catalogue/exercises.json; pass a
// path as the other argument to use another capture. `--check` prints every
// violation and exits 1; `--emit-sql` prints the 51-row INSERT statement that
// migration 0012 mirrors. Re-running is safe: nothing is written.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  HARAMBE_CARD_COUNT,
  type ImportedMovement,
  importExercises,
  validateExerciseCards,
} from '../apps/api/src/features/workouts/exercise-import';

const args = process.argv.slice(2);
const check = args.includes('--check');
const emitSql = args.includes('--emit-sql');
const path =
  args.find((arg) => !arg.startsWith('--')) ??
  fileURLToPath(new URL('../docs/research/harambe-catalogue/exercises.json', import.meta.url));

if (check === emitSql) {
  console.error('usage: import-harambe-exercises.ts (--check | --emit-sql) [path]');
  process.exit(2);
}

let raw: unknown;
try {
  raw = JSON.parse(readFileSync(path, 'utf8'));
} catch (error) {
  console.error(`cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (check) {
  const violations = validateExerciseCards(raw);
  if (violations.length > 0) {
    console.error(`${path}: ${violations.length} violation(s)`);
    for (const violation of violations) console.error(`  - ${violation}`);
    process.exit(1);
  }
  console.log(`${path}: ${HARAMBE_CARD_COUNT} cards → 51 movements, clean`);
  process.exit(0);
}

let movements: ImportedMovement[];
try {
  movements = importExercises(raw);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

const rows = movements.map((movement) => {
  const setup = movement.setup === null ? 'NULL' : sqlString(movement.setup);
  return `\t(1, ${sqlString(movement.name)}, ${setup}, ${sqlString(JSON.stringify(movement.muscleGroups))}, NULL, ${sqlString(JSON.stringify(movement.equipment))}, unixepoch() * 1000, unixepoch() * 1000)`;
});

console.log(
  'INSERT INTO `exercises` (`profile_id`, `name`, `setup`, `muscle_groups`, `muscle_group_shares`, `equipment`, `created_at`, `updated_at`) VALUES',
);
console.log(`${rows.join(',\n')};`);

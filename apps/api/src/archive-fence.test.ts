// The retirement fence (W12): `workout_logs` is the archive, and the list of code
// that still touches it is closed.
//
// The rebuild moved every live read and write onto the session tree
// (`workout_sessions` → … → `workout_set_bands`). What is left on the archive is a
// short, deliberate list: the boot backfill and its digest, the archive fallbacks
// that answer a question only the archive can answer (a stack that exists only
// there, a health link stored on the old column, a note naming an old log), and the
// plan view's slot-column union so a slot logged before the rebuild keeps reading
// done. Every entry below names its reason; a new one is a design decision, not a
// detail, so it has to be argued for here — and the old `/workouts/log` page and the
// `workouts.{log,logs,stats,comparable,lastExercise,exerciseHistory}` procedures are
// gone, which `workouts.test.ts` pins from the wire side.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const API_SRC = new URL('.', import.meta.url).pathname;

/** Every file allowed to read or write the archive, and why. */
const ARCHIVE_READERS: Record<string, string> = {
  'db/archive-fixture.ts':
    'TEST FIXTURE — writes a pre-rebuild row so a test can describe an old database; nothing under features/ imports it',
  'db/migrate-workout-logs.ts':
    'THE ARCHIVE MODULE — the boot backfill into the session tree and the digest that proves it lost nothing',
  'db/schema.ts': 'the table definition itself (the archive is never dropped or altered)',
  'features/coach/service.ts':
    'a coach note that names a historical log by id reads that row’s date and title',
  'features/equipment/ladder.ts':
    'the ladder’s archive fallback: a stack that exists only in the archive still decides the current rung (t_61eb090d)',
  'features/equipment/service.ts':
    'the USED BY count unions the archive once per set and skips a row a session was migrated from',
  'features/health/service.ts':
    'the Health Connect link column still lives on the archive row; the tree is written through it',
  'features/workouts/service.ts':
    'archivedDoneKeys — slot columns only (plan/week/session), so a slot logged before the rebuild keeps reading done',
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(path));
      continue;
    }
    if (!entry.name.endsWith('.ts')) continue;
    if (entry.name.endsWith('.test.ts')) continue;
    out.push(path);
  }
  return out;
}

/** A SQL reference to the archive's own table name, or the drizzle symbol. */
const ARCHIVE_USE = /(FROM|INTO|UPDATE)\s+workout_logs|workoutLogs\b/;

describe('the archive is read by a closed list of code', () => {
  it('names every file that reads or writes workout_logs, and nothing else', () => {
    const found = walk(API_SRC)
      .filter((path) => ARCHIVE_USE.test(readFileSync(path, 'utf8')))
      .map((path) => relative(API_SRC, path))
      .sort();
    expect(found).toEqual(Object.keys(ARCHIVE_READERS).sort());
  });

  it('has no archive read left in the session tree’s own modules', () => {
    // The write path, the reads, the comparables and the bulk log all speak the
    // tree. `service.ts` is the one exception and it is the table's slot-column
    // union, not a receipt: no JSON, no exercises column.
    const treeModules = [
      'features/workouts/sessions.ts',
      'features/workouts/session-reads.ts',
      'features/workouts/comparables.ts',
      'features/workouts/bulk-log.ts',
      'features/workouts/session-summary.ts',
      'features/workouts/effort-reads.ts',
      'features/workouts/force.ts',
    ];
    for (const path of treeModules) {
      const source = readFileSync(join(API_SRC, path), 'utf8');
      expect(ARCHIVE_USE.test(source), `${path} must not read the archive`).toBe(false);
    }
    // …and the plan view's one archive read never parses the exercises JSON
    const service = readFileSync(join(API_SRC, 'features/workouts/service.ts'), 'utf8');
    expect(service).not.toMatch(/(FROM|INTO|UPDATE)\s+workout_logs[^`]*exercises/s);
  });
});

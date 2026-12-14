import { serve } from '@hono/node-server';

import { buildApp } from './app';
import { getDb, migrateDb } from './db/client';
import { migrateWorkoutLogs } from './db/migrate-workout-logs';
import { applyExerciseGuides } from './db/seeds/exercise-guides';

const db = getDb();
migrateDb(
  db,
  process.env.MIGRATIONS_DIR ?? new URL('../src/db/migrations', import.meta.url).pathname,
);
// The authored how-to for the 51 library movements (0015's columns): idempotent,
// and loud when a guide has no library row.
applyExerciseGuides(db);

// The workout history, copied out of `workout_logs`' JSON into the session tree
// (docs/plans/workouts-rebuild.md §8.5). Additive and idempotent — a log whose
// session already exists is skipped — so it runs on every boot and writes
// nothing after the first one. It is reported and retried on the next boot
// rather than taking the API down: `workout_logs` is untouched either way, so a
// failure costs nothing that a restart cannot fix.
try {
  const migrated = migrateWorkoutLogs(db);
  if (migrated.inserted.sessions > 0) {
    const { sessions, exercises, sets, bands, attachments } = migrated.inserted;
    console.log(
      `workout history → session tree: ${sessions} session(s), ${exercises} exercise slot(s), ` +
        `${sets} set(s), ${bands} band(s), ${attachments} attachment(s)` +
        (migrated.varianceSets > 0
          ? `; ${migrated.varianceSets} set(s) kept their per-band setup in legacy_band_setup`
          : '') +
        (migrated.droppedBandEntries > 0
          ? `; ${migrated.droppedBandEntries} stack entr(y|ies) reference a deleted equipment row`
          : ''),
    );
  }
} catch (error) {
  console.error(
    'workout history → session tree backfill failed (the workout_logs rows are untouched); ' +
      'it will be retried on the next boot:',
    error,
  );
}

const app = buildApp(db);
const port = Number(process.env.PORT) || 3000;

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`healthforge running at http://localhost:${info.port}`);
});

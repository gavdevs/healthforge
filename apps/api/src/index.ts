import { serve } from '@hono/node-server';

import { buildApp } from './app';
import { getDb, migrateDb } from './db/client';
import { applyExerciseGuides } from './db/seeds/exercise-guides';

const db = getDb();
migrateDb(
  db,
  process.env.MIGRATIONS_DIR ?? new URL('../src/db/migrations', import.meta.url).pathname,
);
// The authored how-to for the 51 library movements (0013's columns): idempotent,
// and loud when a guide has no library row.
applyExerciseGuides(db);

const app = buildApp(db);
const port = Number(process.env.PORT) || 3000;

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`healthforge running at http://localhost:${info.port}`);
});

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, type Db, migrateDb } from './client';
import { foods } from './schema';

const MIGRATIONS = new URL('./migrations', import.meta.url).pathname;

function tableNames(db: Db): string[] {
  const rows = db.$client
    .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger')")
    .all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

describe('domain migrations', () => {
  it('applies baseline + domain + FTS cleanly and is idempotent on re-run', () => {
    const db = createDb(':memory:');

    // the boot path — exactly what src/index.ts does at startup
    migrateDb(db, MIGRATIONS);
    migrateDb(db, MIGRATIONS);

    const applied = db.$client.prepare('SELECT COUNT(*) AS c FROM __drizzle_migrations').get() as {
      c: number;
    };
    expect(applied.c).toBe(9);

    // the P18 schema generation marker
    expect(db.$client.pragma('user_version', { simple: true })).toBe(8);

    const names = tableNames(db);
    // P1 domain tables
    for (const t of ['foods', 'diary_entries', 'weight_entries', 'settings']) {
      expect(names).toContain(t);
    }
    // P2 plan lifecycle + engine guardrail tables
    for (const t of ['nutrition_plans', 'time_off_windows']) {
      expect(names).toContain(t);
    }
    // P3 workout half: plan lifecycle, actuals, the exercise library
    for (const t of ['workout_plans', 'workout_logs', 'exercises']) {
      expect(names).toContain(t);
    }
    // P4 progress half: dated entries, pose-tagged photos, tape metrics
    for (const t of ['progress_entries', 'progress_photos', 'body_metrics']) {
      expect(names).toContain(t);
    }
    // P5 mealforge bridge: the recipe mirror + the owner's ingredient map
    for (const t of ['recipes', 'recipe_ingredient_map']) {
      expect(names).toContain(t);
    }
    // P6 small trackers: the fast log + the water append log
    for (const t of ['fasts', 'water_entries']) {
      expect(names).toContain(t);
    }
    // P18 band equipment: the user-authored equipment table
    expect(names).toContain('equipment');
    // FTS5 virtual tables + sync triggers (raw SQL migration 0002)
    for (const t of ['food_fts', 'food_fts_trigram']) {
      expect(names).toContain(t);
    }
    for (const trig of ['foods_fts_ai', 'foods_fts_ad', 'foods_fts_au']) {
      expect(names).toContain(trig);
    }

    // foreign keys are re-enabled after migrating
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('seeds the starter exercise library and enforces the one-active indexes', () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);

    const seeded = db.$client
      .prepare('SELECT name, muscle_groups, equipment FROM exercises ORDER BY id')
      .all() as Array<{ name: string; muscle_groups: string; equipment: string }>;
    // the 14-exercise starter set (spec §2.7)
    expect(seeded).toHaveLength(14);
    const bench = seeded.find((e) => e.name === 'Barbell Bench Press');
    expect(bench && JSON.parse(bench.muscle_groups)).toEqual(['chest', 'triceps', 'shoulders']);
    expect(
      seeded.some((e) => e.name === 'Plank' && JSON.parse(e.equipment).includes('bodyweight')),
    ).toBe(true);

    // one active workout plan enforced at the DB level (partial unique index)
    const ts = 'unixepoch() * 1000';
    db.$client
      .prepare(
        `INSERT INTO workout_plans (start_date, weeks, rationale, created_at, updated_at) VALUES ('2026-11-09', '[]', 'a', ${ts}, ${ts})`,
      )
      .run();
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO workout_plans (start_date, weeks, rationale, created_at, updated_at) VALUES ('2026-11-16', '[]', 'b', ${ts}, ${ts})`,
        )
        .run(),
    ).toThrow(/UNIQUE/);

    // …and the guided log's retry-safety key: one row per planned session
    db.$client
      .prepare(
        `INSERT INTO workout_logs (date, plan_id, week_index, session_index, session_title, exercises, created_at, updated_at) VALUES ('2026-11-09', 1, 0, 0, 'Push', '[]', ${ts}, ${ts})`,
      )
      .run();
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO workout_logs (date, plan_id, week_index, session_index, session_title, exercises, created_at, updated_at) VALUES ('2026-11-09', 1, 0, 0, 'Push', '[]', ${ts}, ${ts})`,
        )
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('enforces the progress-half uniques at the raw level (P4)', () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    const ts = 'unixepoch() * 1000';

    // one progress entry per date
    db.$client
      .prepare(
        `INSERT INTO progress_entries (date, created_at, updated_at) VALUES ('2026-11-29', ${ts}, ${ts})`,
      )
      .run();
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO progress_entries (date, created_at, updated_at) VALUES ('2026-11-29', ${ts}, ${ts})`,
        )
        .run(),
    ).toThrow(/UNIQUE/);

    // one photo per (entry, pose) — a second pose is fine, a repeat is not
    db.$client
      .prepare(
        `INSERT INTO progress_photos (entry_id, pose, path, thumb_path, created_at, updated_at) VALUES (1, 'front', 'a.jpg', 'a-thumb.jpg', ${ts}, ${ts})`,
      )
      .run();
    db.$client
      .prepare(
        `INSERT INTO progress_photos (entry_id, pose, path, thumb_path, created_at, updated_at) VALUES (1, 'side', 'b.jpg', 'b-thumb.jpg', ${ts}, ${ts})`,
      )
      .run();
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO progress_photos (entry_id, pose, path, thumb_path, created_at, updated_at) VALUES (1, 'front', 'c.jpg', 'c-thumb.jpg', ${ts}, ${ts})`,
        )
        .run(),
    ).toThrow(/UNIQUE/);

    // one reading per (date, metric)
    db.$client
      .prepare(
        `INSERT INTO body_metrics (date, metric, value, created_at, updated_at) VALUES ('2026-11-29', 'waist', 96.5, ${ts}, ${ts})`,
      )
      .run();
    expect(() =>
      db.$client
        .prepare(
          `INSERT INTO body_metrics (date, metric, value, created_at, updated_at) VALUES ('2026-11-29', 'waist', 97.0, ${ts}, ${ts})`,
        )
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('enforces the bridge mirror unique (P5) — one row per mealforge recipe', () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    const ts = 'unixepoch() * 1000';

    const insertMirror = (mealforgeId: number): void => {
      db.$client
        .prepare(
          `INSERT INTO recipes (mealforge_recipe_id, title, servings, synced_at, created_at, updated_at) VALUES (${mealforgeId}, 'Chili', 4, ${ts}, ${ts}, ${ts})`,
        )
        .run();
    };
    insertMirror(58);
    expect(() => insertMirror(58)).toThrow(/UNIQUE/); // re-import upserts, never duplicates
    insertMirror(59); // a different recipe is fine
  });

  it('enforces the one-open fast unique (P6) — null end = the running timer', () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    const ts = 'unixepoch() * 1000';

    const insertFast = (endedAt: string | null): void => {
      db.$client
        .prepare(
          `INSERT INTO fasts (started_at, ended_at, protocol, created_at, updated_at) VALUES (${ts}, ${endedAt}, '16-8', ${ts}, ${ts})`,
        )
        .run();
    };
    insertFast(null); // the open fast
    // a second open fast trips the partial unique — the timer is singular
    expect(() => insertFast(null)).toThrow(/UNIQUE/);
    // a closed fast is always fine
    insertFast(ts);
    // water is a pure append log: repeats are the honest semantics
    db.$client
      .prepare(
        `INSERT INTO water_entries (date, ml, created_at, updated_at) VALUES ('2026-11-29', 500, ${ts}, ${ts})`,
      )
      .run();
    db.$client
      .prepare(
        `INSERT INTO water_entries (date, ml, created_at, updated_at) VALUES ('2026-11-29', 500, ${ts}, ${ts})`,
      )
      .run();
    const waterRows = db.$client.prepare('SELECT COUNT(*) AS c FROM water_entries').get() as {
      c: number;
    };
    expect(waterRows.c).toBe(2);
  });

  it('keeps both FTS indexes in sync through insert, update, and delete', async () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);

    const inserted = await db
      .insert(foods)
      .values({ source: 'user', provenance: 'user', name: 'chicken breast', searchText: '' })
      .returning({ id: foods.id });
    const row0 = inserted[0];
    if (!row0) throw new Error('insert returned no row');
    const id = row0.id;

    const ftsRow = (table: string) =>
      db.$client.prepare(`SELECT name FROM ${table} WHERE rowid = ?`).get(id) as
        | { name: string }
        | undefined;

    expect(ftsRow('food_fts')?.name).toBe('chicken breast');
    expect(ftsRow('food_fts_trigram')?.name).toBe('chicken breast');

    await db.update(foods).set({ name: 'cottage cheese' }).where(eq(foods.id, id));
    expect(ftsRow('food_fts')?.name).toBe('cottage cheese');
    expect(ftsRow('food_fts_trigram')?.name).toBe('cottage cheese');
    // and the old term no longer matches
    const matches = db.$client
      .prepare('SELECT COUNT(*) AS c FROM food_fts WHERE food_fts MATCH ?')
      .get('chicken') as { c: number };
    expect(matches.c).toBe(0);

    await db.delete(foods).where(eq(foods.id, id));
    expect(ftsRow('food_fts')).toBeUndefined();
    expect(ftsRow('food_fts_trigram')).toBeUndefined();
  });

  it('creates a file database with WAL journal mode and sidecar files', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-mig-'));
    try {
      const dbPath = join(tmp, 'healthforge.db');
      const db = createDb(dbPath);
      expect(db.$client.pragma('journal_mode', { simple: true })).toBe('wal');
      // WAL sidecars materialize on the first write — the boot path is that write
      migrateDb(db, MIGRATIONS);
      expect(existsSync(`${dbPath}-wal`)).toBe(true);
      expect(existsSync(`${dbPath}-shm`)).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('applies 0008 on upgrade: a database last migrated at 0007 gains equipment', () => {
    // the drizzle migrator gates on the last applied row's created_at < the
    // new migration's folderMillis — a 0008 entry dated *before* 0007 would
    // silently never run on existing databases (review F1). Build the
    // pre-P18 state for real: a folder with 0000–0007 + its own journal,
    // migrated onto a file DB, then re-migrate with the shipped folder.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-'));
    try {
      const oldDir = join(tmp, 'old');
      mkdirSync(join(oldDir, 'meta'), { recursive: true });
      const journal = JSON.parse(
        readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
      ) as { entries: Array<{ tag: string }> };
      journal.entries = journal.entries.filter((e) => e.tag !== '0008_band_equipment');
      writeFileSync(join(oldDir, 'meta', '_journal.json'), JSON.stringify(journal, null, 2));
      for (const f of readdirSync(MIGRATIONS)) {
        if (f.endsWith('.sql') && f !== '0008_band_equipment.sql') {
          copyFileSync(join(MIGRATIONS, f), join(oldDir, f));
        }
      }

      const dbPath = join(tmp, 'upgrade.db');
      const db = createDb(dbPath);
      migrateDb(db, oldDir);
      const before = db.$client.prepare('SELECT COUNT(*) AS c FROM __drizzle_migrations').get() as {
        c: number;
      };
      expect(before.c).toBe(8); // 0000–0007 applied, pre-P18 state
      expect(tableNames(db)).not.toContain('equipment');

      // the boot path of a real upgrade: same DB, the shipped folder
      migrateDb(db, MIGRATIONS);
      const after = db.$client.prepare('SELECT COUNT(*) AS c FROM __drizzle_migrations').get() as {
        c: number;
      };
      expect(after.c).toBe(9);
      expect(tableNames(db)).toContain('equipment');
      expect(db.$client.pragma('user_version', { simple: true })).toBe(8);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

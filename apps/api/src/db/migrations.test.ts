import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb, type Db, migrateDb } from './client';
import { hoistSetup } from './migrate-workout-logs';
import { CLIENT_REF_SQL, refFor } from './refs';
import { foods } from './schema';

const MIGRATIONS = new URL('./migrations', import.meta.url).pathname;

function tableNames(db: Db): string[] {
  const rows = db.$client
    .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger')")
    .all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

/**
 * A migrations folder holding only the entries up to and including `last`, plus
 * a matching journal — the exact state a database in the field was last migrated
 * at. Copying the shipped folder and slicing its journal (rather than writing a
 * second journal by hand) keeps `when`/order faithful, which matters: the
 * drizzle migrator gates on the last applied row's created_at.
 */
function folderThrough(tmp: string, last: string): string {
  const dir = join(tmp, `through-${last}`);
  mkdirSync(join(dir, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ tag: string }>;
  };
  const end = journal.entries.findIndex((entry) => entry.tag === last);
  if (end === -1) throw new Error(`no migration tagged ${last}`);
  journal.entries = journal.entries.slice(0, end + 1);
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify(journal, null, 2));
  for (const entry of journal.entries) {
    copyFileSync(join(MIGRATIONS, `${entry.tag}.sql`), join(dir, `${entry.tag}.sql`));
  }
  return dir;
}

function appliedCount(db: Db): number {
  const row = db.$client.prepare('SELECT COUNT(*) AS c FROM __drizzle_migrations').get() as {
    c: number;
  };
  return row.c;
}

/**
 * Run one shipped migration file's statements again by hand. The migrator will
 * never re-apply an entry it has recorded, so this is how a re-run is actually
 * exercised — against the real file, not a paraphrase of it.
 */
function applySqlFile(db: Db, file: string): void {
  const sql = readFileSync(join(MIGRATIONS, file), 'utf8');
  for (const statement of sql.split('--> statement-breakpoint')) {
    const trimmed = statement.trim();
    if (trimmed !== '') db.$client.exec(trimmed);
  }
}

/**
 * One diary row as the app writes it, with a chosen log time — the two columns
 * 0010 builds a ref from. Returns the new row's id.
 */
function insertEntry(
  db: Db,
  row: {
    date: string;
    meal: string;
    name: string;
    grams: number | null;
    kcal: number;
    createdAt: number;
    clientRef?: string;
    clientUpdatedAt?: number;
  },
): number {
  const snapshot = {
    name: row.name,
    brand: null,
    provenance: 'user',
    nutrientCount: 0,
    per100g: null,
    micros: {},
  };
  const info = db.$client
    .prepare(
      `INSERT INTO diary_entries (date, meal_type, quantity_kind, grams, snapshot, kcal, client_ref, client_updated_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.date,
      row.meal,
      row.grams === null ? 'quick' : 'grams',
      row.grams,
      JSON.stringify(snapshot),
      row.kcal,
      row.clientRef ?? null,
      row.clientUpdatedAt ?? null,
      row.createdAt,
      row.createdAt,
    );
  return Number(info.lastInsertRowid);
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
    expect(applied.c).toBe(21);

    // the backfill generation marker (0010)
    expect(db.$client.pragma('user_version', { simple: true })).toBe(14);

    // every column the ordered push relies on, on the three tables it writes
    const columns = (table: string): string[] =>
      (
        db.$client.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{
          name: string;
        }>
      ).map((row) => row.name);
    expect(columns('diary_entries')).toContain('client_ref');
    expect(columns('diary_entries')).toContain('client_updated_at');
    expect(columns('water_entries')).toContain('client_updated_at');
    expect(columns('weight_entries')).toContain('client_updated_at');
    // 0011: the citation a custom food was created from
    expect(columns('foods')).toContain('source_url');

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
    // device sync (0009): the tombstone table `device.days` reads
    expect(names).toContain('device_deleted_refs');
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
      .prepare(
        'SELECT name, muscle_groups, muscle_group_shares, equipment FROM exercises ORDER BY id',
      )
      .all() as Array<{
      name: string;
      muscle_groups: string;
      muscle_group_shares: string | null;
      equipment: string;
    }>;
    // the 14-exercise starter set (spec §2.7) plus the 51 Harambe movements
    expect(seeded).toHaveLength(65);
    const bench = seeded.find((e) => e.name === 'Barbell Bench Press');
    expect(bench && JSON.parse(bench.muscle_groups)).toEqual([
      'chest',
      'triceps',
      'front-delts',
      'side-delts',
      'rear-delts',
    ]);
    expect(bench && JSON.parse(bench.muscle_group_shares ?? 'null')).toEqual([
      1,
      1,
      1 / 3,
      1 / 3,
      1 / 3,
    ]);
    // the coarse tag is gone everywhere, not merely on the three rewritten rows
    const shouldersRows = db.$client
      .prepare(
        `SELECT COUNT(*) AS c FROM exercises, json_each(exercises.muscle_groups) WHERE json_each.value = 'shoulders'`,
      )
      .get() as { c: number };
    expect(shouldersRows.c).toBe(0);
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
    // pre-P18 state for real: a folder with 0000–0007, migrated onto a file DB,
    // then re-migrate with the shipped folder.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-'));
    try {
      const oldDir = folderThrough(tmp, '0007_small_trackers');

      const dbPath = join(tmp, 'upgrade.db');
      const db = createDb(dbPath);
      migrateDb(db, oldDir);
      expect(appliedCount(db)).toBe(8); // 0000–0007 applied, pre-P18 state
      expect(tableNames(db)).not.toContain('equipment');

      // the boot path of a real upgrade: same DB, the shipped folder
      migrateDb(db, MIGRATIONS);
      expect(appliedCount(db)).toBe(21);
      expect(tableNames(db)).toContain('equipment');
      expect(db.$client.pragma('user_version', { simple: true })).toBe(14);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('applies 0009 on upgrade: a database last migrated at 0008 keeps its rows and gains client_ref', () => {
    // the device-sync column arrives on a populated database in the field, so
    // build that state for real: a folder with 0000–0008, migrated onto a file
    // DB, seeded with history, then re-migrated step by step — exactly the boot
    // path of an existing install.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-device-'));
    try {
      const preDeviceDir = folderThrough(tmp, '0008_band_equipment');
      const deviceDir = folderThrough(tmp, '0009_device_sync');

      const dbPath = join(tmp, 'upgrade-device.db');
      const db = createDb(dbPath);
      migrateDb(db, preDeviceDir);
      expect(appliedCount(db)).toBe(9); // 0000–0008 applied, pre-device state
      expect(
        (
          db.$client
            .prepare(
              "SELECT COUNT(*) AS c FROM pragma_table_info('diary_entries') WHERE name = 'client_ref'",
            )
            .get() as { c: number }
        ).c,
      ).toBe(0);

      // two rows logged by this server before the change: both keep NULL refs
      const ts = 'unixepoch() * 1000';
      for (const name of ['Rolled oats', 'Greek yogurt']) {
        db.$client
          .prepare(
            `INSERT INTO diary_entries (date, meal_type, quantity_kind, grams, snapshot, kcal, created_at, updated_at)
             VALUES ('2026-12-10', 'breakfast', 'grams', 60, ?, 233, ${ts}, ${ts})`,
          )
          .run(
            JSON.stringify({
              name,
              brand: null,
              provenance: 'user',
              nutrientCount: 0,
              per100g: null,
              micros: {},
            }),
          );
      }

      // a water total and a weigh-in logged before the change: they keep their
      // rows and gain a NULL phone time
      db.$client
        .prepare(
          `INSERT INTO water_entries (date, ml, created_at, updated_at) VALUES ('2026-12-10', 1750, ${ts}, ${ts})`,
        )
        .run();
      db.$client
        .prepare(
          `INSERT INTO weight_entries (date, kg, created_at, updated_at) VALUES ('2026-12-10', 84.2, ${ts}, ${ts})`,
        )
        .run();

      // 0009 alone: the columns arrive empty and no ref is invented by the
      // schema change itself — the backfill is 0010's job, and its values are
      // pinned by the next test
      migrateDb(db, deviceDir);
      expect(appliedCount(db)).toBe(10);
      expect(db.$client.pragma('user_version', { simple: true })).toBe(9);

      // the history is intact and every pre-0009 row reads NULL
      const kept = db.$client
        .prepare('SELECT snapshot FROM diary_entries ORDER BY id')
        .all() as Array<{ snapshot: string }>;
      expect(kept).toHaveLength(2);
      expect(kept.map((row) => (JSON.parse(row.snapshot) as { name: string }).name)).toEqual([
        'Rolled oats',
        'Greek yogurt',
      ]);
      const refs = db.$client.prepare('SELECT client_ref FROM diary_entries').all() as Array<{
        client_ref: string | null;
      }>;
      expect(refs.every((row) => row.client_ref === null)).toBe(true);

      // …and the phone's change time arrives on all three written tables, NULL
      // for the rows that predate it
      const columns = (table: string): string[] =>
        (
          db.$client.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{
            name: string;
          }>
        ).map((row) => row.name);
      for (const table of ['diary_entries', 'water_entries', 'weight_entries']) {
        expect(columns(table), `${table} should gain client_updated_at`).toContain(
          'client_updated_at',
        );
      }
      const times = db.$client
        .prepare(
          `SELECT (SELECT COUNT(*) FROM diary_entries WHERE client_updated_at IS NULL) AS diary,
                  (SELECT COUNT(*) FROM water_entries WHERE client_updated_at IS NULL) AS water,
                  (SELECT COUNT(*) FROM weight_entries WHERE client_updated_at IS NULL) AS weight`,
        )
        .get() as { diary: number; water: number; weight: number };
      expect(times).toEqual({ diary: 2, water: 1, weight: 1 });

      // the index is partial, so those NULL refs never collide…
      const index = db.$client
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'diary_entries_client_ref_unique'",
        )
        .get() as { sql: string } | undefined;
      expect(index?.sql).toMatch(/WHERE [`"]?client_ref[`"]? IS NOT NULL/);

      // …and a repeated (profile, client_ref) is refused by the database
      const insert = db.$client.prepare(
        `INSERT INTO diary_entries (date, meal_type, quantity_kind, grams, snapshot, kcal, client_ref, created_at, updated_at)
         VALUES ('2026-12-11', 'lunch', 'grams', 50, '{}', 100, ?, ${ts}, ${ts})`,
      );
      insert.run('9f2c-ref');
      expect(() => insert.run('9f2c-ref')).toThrow(/UNIQUE/);

      // 0010 then makes that history addressable: the three rows that had no
      // ref gain one, and the hand-set ref above is left exactly as it was
      migrateDb(db, MIGRATIONS);
      expect(appliedCount(db)).toBe(21);
      expect(db.$client.pragma('user_version', { simple: true })).toBe(14);
      const after = db.$client
        .prepare('SELECT id, client_ref FROM diary_entries ORDER BY id')
        .all() as Array<{ id: number; client_ref: string | null }>;
      expect(after.filter((row) => row.client_ref === '9f2c-ref')).toHaveLength(1);
      const backfilled = after.filter((row) => row.client_ref !== '9f2c-ref');
      expect(backfilled).toHaveLength(2);
      for (const row of backfilled) expect(row.client_ref).toMatch(/^hf:\d+:\d+$/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('applies 0010 on upgrade: every NULL ref in a user_version 9 database becomes hf:<id>:<created_at>', () => {
    // the owner's field state: a v9 database full of rows the web and MCP
    // logged, none of them carrying a ref. 0009 recorded the columns; 0010 is
    // what makes that history addressable.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-backfill-'));
    try {
      const db = createDb(join(tmp, 'backfill.db'));
      migrateDb(db, folderThrough(tmp, '0009_device_sync'));
      expect(appliedCount(db)).toBe(10);
      expect(db.$client.pragma('user_version', { simple: true })).toBe(9);

      // three rows logged by this server, one row the phone pushed
      const created = [1765000000000, 1765000000001, 1765000900000];
      const logged = [
        { meal: 'breakfast', name: 'Rolled oats, dry', grams: 60, kcal: 233.4 },
        { meal: 'lunch', name: 'Chicken breast', grams: 220, kcal: 364.5 },
        { meal: 'snack', name: 'Leftover pizza', grams: null, kcal: 640 },
      ].map((row, index) =>
        insertEntry(db, { ...row, date: '2026-12-07', createdAt: created[index] ?? 0 }),
      );
      const pushed = insertEntry(db, {
        date: '2026-12-07',
        meal: 'dinner',
        name: 'Skyr',
        grams: 150,
        kcal: 96,
        createdAt: 1765000950000,
        clientRef: 'lf:1:1765468700000',
        clientUpdatedAt: 1765468700000,
      });

      // nothing about the table or the index may move: the partial unique index
      // already arbitrates the backfilled values
      const shapeBefore = db.$client
        .prepare(
          "SELECT sql FROM sqlite_master WHERE name IN ('diary_entries', 'diary_entries_client_ref_unique') ORDER BY name",
        )
        .all();
      const columnsBefore = db.$client
        .prepare("SELECT name, type FROM pragma_table_info('diary_entries')")
        .all();

      // the boot path: same database, the shipped folder
      migrateDb(db, MIGRATIONS);
      expect(appliedCount(db)).toBe(21);
      expect(db.$client.pragma('user_version', { simple: true })).toBe(14);

      const rowsAfter = db.$client
        .prepare('SELECT id, created_at, client_ref FROM diary_entries ORDER BY id')
        .all() as Array<{ id: number; created_at: number; client_ref: string | null }>;
      expect(rowsAfter).toHaveLength(4);
      expect(rowsAfter.every((row) => row.client_ref !== null)).toBe(true);
      expect(new Set(rowsAfter.map((row) => row.client_ref)).size).toBe(4);

      // each server-logged row carries exactly the string 0010's formula gives
      for (const row of logged) {
        const stored = rowsAfter.find((candidate) => candidate.id === row);
        expect(stored?.client_ref).toBe(refFor(row, created[logged.indexOf(row)] ?? 0));
      }
      // …and the ref the phone set is never rewritten
      expect(rowsAfter.find((row) => row.id === pushed)?.client_ref).toBe('lf:1:1765468700000');

      // no schema change, no index change
      expect(
        db.$client
          .prepare(
            "SELECT sql FROM sqlite_master WHERE name IN ('diary_entries', 'diary_entries_client_ref_unique') ORDER BY name",
          )
          .all(),
      ).toEqual(shapeBefore);
      expect(
        db.$client.prepare("SELECT name, type FROM pragma_table_info('diary_entries')").all(),
      ).toEqual(columnsBefore);

      // the history itself is intact
      const kept = db.$client
        .prepare('SELECT snapshot, kcal FROM diary_entries ORDER BY id')
        .all() as Array<{ snapshot: string; kcal: number }>;
      expect(kept.map((row) => (JSON.parse(row.snapshot) as { name: string }).name)).toEqual([
        'Rolled oats, dry',
        'Chicken breast',
        'Leftover pizza',
        'Skyr',
      ]);
      expect(kept.map((row) => row.kcal)).toEqual([233.4, 364.5, 640, 96]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('re-running 0010 is a no-op: the same strings, and a ref already set is never rewritten', () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);

    // rows that arrive without a ref after the migration (nothing to do with
    // 0010 yet — this is the "run it twice" case the spec requires)
    const first = insertEntry(db, {
      date: '2026-12-07',
      meal: 'breakfast',
      name: 'Rolled oats, dry',
      grams: 60,
      kcal: 233.4,
      createdAt: 1765000000000,
    });
    const second = insertEntry(db, {
      date: '2026-12-07',
      meal: 'lunch',
      name: 'Chicken breast',
      grams: 220,
      kcal: 364.5,
      // same millisecond as the first row: the id is what keeps refs distinct
      createdAt: 1765000000000,
    });
    const setByPhone = insertEntry(db, {
      date: '2026-12-07',
      meal: 'dinner',
      name: 'Skyr',
      grams: 150,
      kcal: 96,
      createdAt: 1765000000000,
      clientRef: 'lf:1:1765468700000',
    });

    applySqlFile(db, '0010_backfill_client_refs.sql');
    const refs = () =>
      db.$client.prepare('SELECT id, client_ref FROM diary_entries ORDER BY id').all() as Array<{
        id: number;
        client_ref: string | null;
      }>;
    const once = refs();
    expect(once.find((row) => row.id === first)?.client_ref).toBe(refFor(first, 1765000000000));
    expect(once.find((row) => row.id === second)?.client_ref).toBe(refFor(second, 1765000000000));
    expect(once.find((row) => row.id === setByPhone)?.client_ref).toBe('lf:1:1765468700000');

    // the second run writes nothing at all
    applySqlFile(db, '0010_backfill_client_refs.sql');
    expect(refs()).toEqual(once);
    // …and replaying this old statement alone re-applies its own marker (10);
    // the migrator, not this hand-run backfill, owns the current version (14)
    expect(db.$client.pragma('user_version', { simple: true })).toBe(10);
  });

  it('0010 and refFor() are one definition: the file holds the expression, and SQLite computes it the same way', () => {
    // the migration is static SQL, so the shared definition is the expression
    // text: the shipped file must contain it verbatim (db/refs.ts)…
    const sql = readFileSync(join(MIGRATIONS, '0010_backfill_client_refs.sql'), 'utf8');
    expect(sql).toContain(CLIENT_REF_SQL);

    // …and evaluating that expression is exactly what the writers' helper
    // returns, for rows of different ids and log times — including two rows in
    // the same millisecond, which only the id can tell apart
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    const ids = [
      insertEntry(db, {
        date: '2026-12-07',
        meal: 'breakfast',
        name: 'Rolled oats, dry',
        grams: 60,
        kcal: 233.4,
        createdAt: 1765000000000,
      }),
      insertEntry(db, {
        date: '2026-12-07',
        meal: 'lunch',
        name: 'Chicken breast',
        grams: 220,
        kcal: 364.5,
        createdAt: 1765000000000,
      }),
      insertEntry(db, {
        date: '2026-12-07',
        meal: 'dinner',
        name: 'Skyr',
        grams: 150,
        kcal: 96,
        createdAt: 1765000900000,
      }),
    ];
    const evaluated = db.$client
      .prepare(`SELECT id, created_at, ${CLIENT_REF_SQL} AS ref FROM diary_entries ORDER BY id`)
      .all() as Array<{ id: number; created_at: number; ref: string }>;
    expect(evaluated.map((row) => row.id)).toEqual(ids);
    for (const row of evaluated) {
      expect(row.ref).toBe(refFor(row.id, row.created_at));
      expect(row.ref).toMatch(/^hf:\d+:\d+$/);
    }
    expect(new Set(evaluated.map((row) => row.ref)).size).toBe(3);
  });

  it('0011 adds source_url and leaves the existing (source, source_ref) unique as the only arbiter', () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    const ts = 'unixepoch() * 1000';
    const insert = db.$client.prepare(
      `INSERT INTO foods (source, provenance, name, search_text, created_at, updated_at)
       VALUES ('user', 'user', ?, '', ${ts}, ${ts})`,
    );

    // SQLite treats NULL refs as distinct, so ref-less user foods still coexist
    // under the single index the base already shipped — no second index.
    insert.run('Thai green curry');
    insert.run('Restaurant ramen');
    const refs = db.$client
      .prepare("SELECT COUNT(*) AS c FROM foods WHERE source = 'user' AND source_ref IS NULL")
      .get() as { c: number };
    expect(refs.c).toBe(2);
    const refIndexes = db.$client
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'foods' AND sql LIKE '%source_ref%'",
      )
      .all() as Array<{ name: string }>;
    expect(refIndexes.map((row) => row.name)).toEqual(['foods_source_ref_unique']);

    // the new nullable citation column accepts a URL on that row
    db.$client
      .prepare(
        "UPDATE foods SET source_ref = 'mobettahs:pulehu-chicken-4oz', source_url = 'https://mobettahs.example/nutrition' WHERE name = 'Thai green curry'",
      )
      .run();
    const cited = db.$client
      .prepare("SELECT source_url FROM foods WHERE source_ref = 'mobettahs:pulehu-chicken-4oz'")
      .get() as { source_url: string | null };
    expect(cited.source_url).toBe('https://mobettahs.example/nutrition');

    // …and the existing index, not a new one, refuses a second row with that ref
    expect(() =>
      db.$client
        .prepare(
          "UPDATE foods SET source_ref = 'mobettahs:pulehu-chicken-4oz' WHERE name = 'Restaurant ramen'",
        )
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('applies 0012 on upgrade: the coarse shoulders history collapses, the library and inventory land', () => {
    // The owner's field state: a database at 0011 with workout history logged
    // against the three seeded coarse-tag exercises. 0012 must rewrite exactly
    // those rows, add the 51 movements and 8 equipment rows, and leave no
    // coarse `shoulders` tag anywhere.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-taxonomy-'));
    try {
      const preTaxonomyDir = folderThrough(tmp, '0011_food_source_url');
      const dbPath = join(tmp, 'upgrade-taxonomy.db');
      const db = createDb(dbPath);
      migrateDb(db, preTaxonomyDir);
      expect(appliedCount(db)).toBe(12); // 0000–0011
      expect(db.$client.pragma('user_version', { simple: true })).toBe(10);

      // a bench day's log the owner already has: the three rows whose tags 0012
      // rewrites (bench, overhead press, lateral raise), one set each
      const ts = 'unixepoch() * 1000';
      const logged = [
        { name: 'Barbell Bench Press', exerciseId: 1, sets: [{ reps: 10, kg: 60 }] },
        { name: 'Overhead Press', exerciseId: 4, sets: [{ reps: 8, kg: 40 }] },
        { name: 'Dumbbell Lateral Raise', exerciseId: 11, sets: [{ reps: 15, kg: 8 }] },
      ];
      db.$client
        .prepare(
          `INSERT INTO workout_logs (date, session_title, exercises, created_at, updated_at)
           VALUES ('2026-12-01', 'Push day', ?, ${ts}, ${ts})`,
        )
        .run(JSON.stringify(logged));

      // the boot path: same database, the shipped folder
      migrateDb(db, MIGRATIONS);
      expect(appliedCount(db)).toBe(21);
      expect(db.$client.pragma('user_version', { simple: true })).toBe(14);

      const collapsed = db.$client
        .prepare(
          `SELECT name, muscle_groups, muscle_group_shares FROM exercises
           WHERE name IN ('Barbell Bench Press', 'Overhead Press', 'Dumbbell Lateral Raise')
           ORDER BY name`,
        )
        .all() as Array<{
        name: string;
        muscle_groups: string;
        muscle_group_shares: string | null;
      }>;
      expect(collapsed.map((row) => row.name)).toEqual([
        'Barbell Bench Press',
        'Dumbbell Lateral Raise',
        'Overhead Press',
      ]);
      const byName = new Map(collapsed.map((row) => [row.name, row]));
      expect(JSON.parse(byName.get('Barbell Bench Press')?.muscle_groups ?? 'null')).toEqual([
        'chest',
        'triceps',
        'front-delts',
        'side-delts',
        'rear-delts',
      ]);
      expect(JSON.parse(byName.get('Barbell Bench Press')?.muscle_group_shares ?? 'null')).toEqual([
        1,
        1,
        1 / 3,
        1 / 3,
        1 / 3,
      ]);
      expect(JSON.parse(byName.get('Overhead Press')?.muscle_groups ?? 'null')).toEqual([
        'front-delts',
        'side-delts',
        'rear-delts',
        'triceps',
      ]);
      expect(JSON.parse(byName.get('Overhead Press')?.muscle_group_shares ?? 'null')).toEqual([
        1 / 3,
        1 / 3,
        1 / 3,
        1,
      ]);
      expect(JSON.parse(byName.get('Dumbbell Lateral Raise')?.muscle_groups ?? 'null')).toEqual([
        'front-delts',
        'side-delts',
        'rear-delts',
      ]);

      // 14 starter rows + the 51 movements, and the coarse tag is gone
      const exerciseCount = db.$client.prepare('SELECT COUNT(*) AS c FROM exercises').get() as {
        c: number;
      };
      expect(exerciseCount.c).toBe(65);
      const shoulders = db.$client
        .prepare(
          `SELECT COUNT(*) AS c FROM exercises, json_each(exercises.muscle_groups) WHERE json_each.value = 'shoulders'`,
        )
        .get() as { c: number };
      expect(shoulders.c).toBe(0);
      const movement = db.$client
        .prepare(
          "SELECT setup, muscle_groups, muscle_group_shares FROM exercises WHERE name = 'Bench Press'",
        )
        .get() as {
        setup: string | null;
        muscle_groups: string;
        muscle_group_shares: string | null;
      };
      expect(movement.setup).toBe('doubled');
      expect(JSON.parse(movement.muscle_groups)).toEqual(['chest', 'front-delts', 'triceps']);
      expect(movement.muscle_group_shares).toBeNull();

      // the owner's five bands + three platforms, all bands spec-less
      const equipmentRows = db.$client
        .prepare(
          'SELECT label, kind, length_in, width_in, thickness_in, rated_lbf_min, rated_lbf_max, min_force_n, max_force_n, rest_length_mm, max_elongation_mm FROM equipment ORDER BY id',
        )
        .all() as Array<{
        label: string;
        kind: string;
        length_in: number | null;
        width_in: number | null;
        thickness_in: number | null;
        rated_lbf_min: number | null;
        rated_lbf_max: number | null;
        min_force_n: number | null;
        max_force_n: number | null;
        rest_length_mm: number | null;
        max_elongation_mm: number | null;
      }>;
      expect(equipmentRows).toHaveLength(8);
      expect(equipmentRows.filter((row) => row.kind === 'band')).toHaveLength(5);
      expect(equipmentRows.filter((row) => row.kind === 'platform')).toHaveLength(3);
      for (const row of equipmentRows.filter((band) => band.kind === 'band')) {
        expect(row.length_in).toBe(38);
        expect(row.rated_lbf_min).not.toBeNull();
        expect(row.min_force_n).toBeNull();
        expect(row.max_force_n).toBeNull();
        expect(row.rest_length_mm).toBeNull();
        expect(row.max_elongation_mm).toBeNull();
      }

      // history survived the schema change
      const log = db.$client.prepare('SELECT exercises FROM workout_logs').get() as {
        exercises: string;
      };
      expect(JSON.parse(log.exercises)).toEqual(logged);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('applies 0013 on upgrade: a 0011 database gains the session archive and a nullable link', () => {
    // an install last migrated at 0011: the boot path must gain the archive
    // (0013) without losing a log, and must already carry 0012's taxonomy.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-health-'));
    try {
      const db = createDb(join(tmp, 'upgrade-health.db'));
      migrateDb(db, folderThrough(tmp, '0011_food_source_url'));
      expect(appliedCount(db)).toBe(12);
      expect(db.$client.pragma('user_version', { simple: true })).toBe(10);

      const ts = 'unixepoch() * 1000';
      const inserted = db.$client
        .prepare(
          `INSERT INTO workout_logs (date, session_title, exercises, duration_min, created_at, updated_at)
           VALUES ('2026-12-10', 'Push day', '[]', 60, ${ts}, ${ts})`,
        )
        .run();

      // the boot path: same database, the shipped folder
      migrateDb(db, MIGRATIONS);
      expect(appliedCount(db)).toBe(21); // 0000–0013 + 0014 … 0020 (no generation marker past 0014)
      expect(db.$client.pragma('user_version', { simple: true })).toBe(14);
      expect(tableNames(db)).toContain('health_sessions');

      const columns = (table: string): string[] =>
        (
          db.$client.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{
            name: string;
          }>
        ).map((row) => row.name);
      expect(columns('health_sessions')).toEqual([
        'id',
        'profile_id',
        'source',
        'start_at',
        'end_at',
        'avg_hr',
        'max_hr',
        'resting_hr',
        'kcal',
        'strain',
        'zone_minutes',
        'hr_samples_ref',
        'raw_ref',
        'created_at',
        'updated_at',
      ]);
      expect(columns('workout_logs')).toContain('health_session_id');

      // the log that predates 0013 survived, with no link invented for it
      const kept = db.$client.prepare('SELECT id, health_session_id FROM workout_logs').get() as
        | { id: number; health_session_id: number | null }
        | undefined;
      expect(kept?.id).toBe(Number(inserted.lastInsertRowid));
      expect(kept?.health_session_id).toBeNull();

      const indexes = db.$client
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('health_sessions', 'workout_logs')",
        )
        .all() as Array<{ name: string }>;
      expect(indexes.map((row) => row.name)).toEqual(
        expect.arrayContaining([
          'health_sessions_source_start_unique',
          'health_sessions_start_at_idx',
          'workout_logs_health_session_idx',
        ]),
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('applies 0015 on upgrade: the library gains guide columns and the coach tables appear', () => {
    // A database last migrated at 0012 is exactly the owner's state after the
    // taxonomy card: 65 library rows and no guide columns. 0015 is additive —
    // the rows must keep their ids, tags and setup verbatim.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-coach-'));
    try {
      const db = createDb(join(tmp, 'coach.db'));
      migrateDb(db, folderThrough(tmp, '0012_muscle_taxonomy_library'));
      expect(appliedCount(db)).toBe(13);
      expect(tableNames(db)).not.toContain('if_then_plans');
      const before = db.$client
        .prepare('SELECT id, name, setup FROM exercises ORDER BY id')
        .all() as Array<{ id: number; name: string; setup: string | null }>;
      expect(before).toHaveLength(65);

      migrateDb(db, MIGRATIONS);
      expect(appliedCount(db)).toBe(21);
      // 0015 adds no generation marker of its own — 0014 is the latest mover
      expect(db.$client.pragma('user_version', { simple: true })).toBe(14);
      expect(tableNames(db)).toContain('if_then_plans');
      expect(tableNames(db)).toContain('coach_notes');

      const columns = (
        db.$client.prepare("SELECT name FROM pragma_table_info('exercises')").all() as Array<{
          name: string;
        }>
      ).map((row) => row.name);
      for (const column of [
        'instructions_md',
        'cues_md',
        'demo_url',
        'demo_source',
        'demo_media',
        'source',
        'source_url',
      ]) {
        expect(columns).toContain(column);
      }

      const after = db.$client
        .prepare('SELECT id, name, setup, instructions_md, demo_url FROM exercises ORDER BY id')
        .all() as Array<{
        id: number;
        name: string;
        setup: string | null;
        instructions_md: string | null;
        demo_url: string | null;
      }>;
      expect(after.map(({ id, name, setup }) => ({ id, name, setup }))).toEqual(before);
      // the columns arrive empty: the authored guides are a seed, not a migration
      expect(after.every((row) => row.instructions_md === null)).toBe(true);
      expect(after.every((row) => row.demo_url === null)).toBe(true);

      // one row per training day is a database rule, not a service convention
      const insert = db.$client.prepare(
        `INSERT INTO if_then_plans (day_of_week, cue, action, created_at, updated_at)
         VALUES (1, 'after work', 'push session', 1, 1)`,
      );
      insert.run();
      expect(() => insert.run()).toThrow(/UNIQUE/);
      expect(() =>
        db.$client
          .prepare(
            `INSERT INTO if_then_plans (day_of_week, cue, action, created_at, updated_at)
             VALUES (7, 'never', 'nothing', 1, 1)`,
          )
          .run(),
      ).toThrow(/CHECK/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
  it('applies 0017 on upgrade: the session tree appears and workout_logs is untouched', () => {
    // A database last migrated at 0016 is the owner's live state: history in
    // workout_logs, no session tree. 0017 only creates tables — every stored log
    // must read back identically — and the two rules the write path depends on
    // (one live session per plan slot, one row per band in a stack) are database
    // rules, not service conventions.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-sessions-'));
    try {
      const db = createDb(join(tmp, 'sessions.db'));
      migrateDb(db, folderThrough(tmp, '0016_band_force_model'));
      expect(appliedCount(db)).toBe(17);
      for (const table of [
        'workout_sessions',
        'workout_session_exercises',
        'workout_sets',
        'workout_set_bands',
      ]) {
        expect(tableNames(db)).not.toContain(table);
      }

      const ts = 'unixepoch() * 1000';
      db.$client
        .prepare(
          `INSERT INTO workout_plans (profile_id, name, status, start_date, weeks, rationale, pushed_by, created_at, updated_at)
           VALUES (1, 'Block A', 'active', '2026-12-01', '[]', 'test', 'coach', ${ts}, ${ts})`,
        )
        .run();
      const planId = (
        db.$client.prepare('SELECT id FROM workout_plans ORDER BY id DESC LIMIT 1').get() as {
          id: number;
        }
      ).id;
      const exerciseId = (
        db.$client.prepare('SELECT id FROM exercises ORDER BY id LIMIT 1').get() as { id: number }
      ).id;
      const equipmentId = (
        db.$client.prepare("SELECT id FROM equipment WHERE label = 'White 38 in band'").get() as {
          id: number;
        }
      ).id;

      const exercises = [
        {
          name: 'Z Press',
          exerciseId,
          sets: [
            {
              reps: 8,
              kg: 0,
              rpe: 7,
              equipment: { stack: [{ equipmentId, doubled: false }], romMm: 300 },
            },
          ],
        },
      ];
      const inserted = db.$client
        .prepare(
          `INSERT INTO workout_logs (date, plan_id, week_index, session_index, session_title, exercises, duration_min, created_at, updated_at)
           VALUES ('2026-12-05', ?, 0, 0, 'Upper A', ?, 42, ${ts}, ${ts})`,
        )
        .run(planId, JSON.stringify(exercises));
      const logId = Number(inserted.lastInsertRowid);
      const logsBefore = db.$client.prepare('SELECT * FROM workout_logs ORDER BY id').all();
      const columnsBefore = (
        db.$client.prepare("SELECT name FROM pragma_table_info('workout_logs')").all() as Array<{
          name: string;
        }>
      ).map((row) => row.name);

      migrateDb(db, MIGRATIONS);
      expect(appliedCount(db)).toBe(21);
      // 0017 adds no generation marker of its own — 0014 is still the latest mover
      expect(db.$client.pragma('user_version', { simple: true })).toBe(14);
      for (const table of [
        'workout_sessions',
        'workout_session_exercises',
        'workout_sets',
        'workout_set_bands',
      ]) {
        expect(tableNames(db)).toContain(table);
      }

      const columns = (table: string): string[] =>
        (
          db.$client.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{
            name: string;
          }>
        ).map((row) => row.name);
      expect(columns('workout_sessions')).toEqual([
        'id',
        'profile_id',
        'ref',
        'date',
        'plan_id',
        'week_index',
        'session_index',
        'title',
        'status',
        'version',
        'started_at',
        'ended_at',
        'duration_min',
        'felt_rpe',
        'notes',
        'health_session_id',
        'legacy_log_id',
        'created_at',
        'updated_at',
      ]);
      expect(columns('workout_sets')).toEqual(
        expect.arrayContaining([
          'force_lo_n',
          'force_hi_n',
          'work_j',
          'lambda_lo',
          'lambda_hi',
          'force_method',
          'force_basis',
          'computed_at',
          // 0018's stack-level setup
          'doubled',
          'orientation',
          'spacers',
          'platform_id',
          'rope_loops',
          'setup_variance',
          'legacy_band_setup',
        ]),
      );
      // 0018 then moves the setup up to the set and empties the band row, so the
      // shipped folder ends with identity only here (see the 0018 test below for
      // the hoist itself and for the varianced case).
      expect(columns('workout_set_bands')).toEqual(['id', 'set_id', 'position', 'equipment_id']);
      expect(columns('workout_set_attachments')).toEqual([
        'id',
        'set_id',
        'position',
        'attachment',
        'equipment_id',
        'label',
      ]);

      // the archive is untouched: same rows, same values, same column order
      expect(
        (
          db.$client.prepare("SELECT name FROM pragma_table_info('workout_logs')").all() as Array<{
            name: string;
          }>
        ).map((row) => row.name),
      ).toEqual(columnsBefore);
      expect(db.$client.prepare('SELECT * FROM workout_logs ORDER BY id').all()).toEqual(
        logsBefore,
      );

      // one live session per planned slot…
      const insertSession = db.$client.prepare(
        `INSERT INTO workout_sessions (ref, date, plan_id, week_index, session_index, title, status, created_at, updated_at)
         VALUES (?, '2026-12-06', ?, 0, 0, 'Upper A', ?, 1, 1)`,
      );
      insertSession.run('ref-one', planId, 'active');
      expect(() => insertSession.run('ref-two', planId, 'active')).toThrow(/UNIQUE/);
      expect(() => insertSession.run('ref-three', planId, 'complete')).toThrow(/UNIQUE/);
      // …and abandoning frees it, so a discarded session cannot block the slot
      db.$client
        .prepare("UPDATE workout_sessions SET status = 'abandoned' WHERE ref = 'ref-one'")
        .run();
      insertSession.run('ref-four', planId, 'abandoned');
      insertSession.run('ref-five', planId, 'active');

      // the resume key is unique on its own
      expect(() =>
        db.$client
          .prepare(
            `INSERT INTO workout_sessions (ref, date, title, created_at, updated_at)
             VALUES ('ref-one', '2026-12-07', 'One set', 1, 1)`,
          )
          .run(),
      ).toThrow(/UNIQUE/);

      // one row per band per set: two of the same band is `doubled = 1`
      const sessionId = (
        db.$client.prepare("SELECT id FROM workout_sessions WHERE ref = 'ref-five'").get() as {
          id: number;
        }
      ).id;
      const slotId = Number(
        db.$client
          .prepare(
            "INSERT INTO workout_session_exercises (session_id, position, name) VALUES (?, 0, 'Z Press')",
          )
          .run(sessionId).lastInsertRowid,
      );
      const setId = Number(
        db.$client
          .prepare(
            'INSERT INTO workout_sets (session_exercise_id, position, created_at, updated_at) VALUES (?, 0, 1, 1)',
          )
          .run(slotId).lastInsertRowid,
      );
      const insertBand = db.$client.prepare(
        'INSERT INTO workout_set_bands (set_id, position, equipment_id) VALUES (?, ?, ?)',
      );
      insertBand.run(setId, 0, equipmentId);
      expect(() => insertBand.run(setId, 1, equipmentId)).toThrow(/UNIQUE/);

      // the migrated log's row is still the only history the old tables hold
      expect(db.$client.prepare('SELECT COUNT(*) AS c FROM workout_logs').get()).toEqual({ c: 1 });
      expect((db.$client.prepare('SELECT id FROM workout_logs').get() as { id: number }).id).toBe(
        logId,
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('applies 0018 on upgrade: the setup hoists to the set, and a disagreement keeps its JSON', () => {
    // 0018 is the owner-iteration (b) reshape (§13). A database already migrated at
    // 0017 holds per-band setup on every band row — the owner's 24 band sets came
    // from 28 stack entries that way — so the migration has to move those values up
    // BEFORE the columns go, without inventing a value for a stack that disagreed.
    const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-setup-'));
    try {
      const db = createDb(join(tmp, 'setup.db'));
      migrateDb(db, folderThrough(tmp, '0017_workout_sessions'));
      expect(appliedCount(db)).toBe(18);

      const ts = 'unixepoch() * 1000';
      const white = (
        db.$client.prepare("SELECT id FROM equipment WHERE label = 'White 38 in band'").get() as {
          id: number;
        }
      ).id;
      const yellow = (
        db.$client.prepare("SELECT id FROM equipment WHERE label = 'Yellow 38 in band'").get() as {
          id: number;
        }
      ).id;
      const sessionId = Number(
        db.$client
          .prepare(
            `INSERT INTO workout_sessions (ref, date, title, status, created_at, updated_at)
             VALUES ('legacy:1', '2026-12-12', 'C — Shoulders', 'complete', ${ts}, ${ts})`,
          )
          .run().lastInsertRowid,
      );
      const slotId = Number(
        db.$client
          .prepare(
            `INSERT INTO workout_session_exercises (session_id, position, name)
             VALUES (?, 0, 'Lateral Raise (handles)')`,
          )
          .run(sessionId).lastInsertRowid,
      );

      const insertSet17 = db.$client.prepare(
        `INSERT INTO workout_sets (session_exercise_id, position, state, reps, kg, created_at, updated_at)
         VALUES (?, ?, 'logged', 12, ?, 1, 1)`,
      );
      const insertBand17 = db.$client.prepare(
        `INSERT INTO workout_set_bands
           (set_id, position, equipment_id, doubled, orientation, attachment, spacers)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const newSet = (position: number, kg: number | null): number =>
        Number(insertSet17.run(slotId, position, kg).lastInsertRowid);

      // agreeing: both bands say the same thing, so the set can speak for the stack
      const agreement = newSet(0, null);
      insertBand17.run(agreement, 0, yellow, 1, 'longways', 'bar', 2);
      insertBand17.run(agreement, 1, white, 1, 'longways', 'bar', 2);

      // disagreeing: different doubling, routing, attachment and spacers
      const variance = newSet(1, null);
      insertBand17.run(variance, 0, yellow, 1, 'longways', 'bar', 2);
      insertBand17.run(variance, 1, white, 0, null, 'door_anchor', 0);

      // one band, one attachment, nothing else recorded — hoisted, not variance
      const single = newSet(2, null);
      insertBand17.run(single, 0, white, 0, null, 'plate', null);

      // a mass set has no stack at all: no hoist, no flag, explicit nulls
      const mass = newSet(3, 24.5);

      const countsBefore = {
        sets: (db.$client.prepare('SELECT COUNT(*) AS c FROM workout_sets').get() as { c: number })
          .c,
        bands: (
          db.$client.prepare('SELECT COUNT(*) AS c FROM workout_set_bands').get() as {
            c: number;
          }
        ).c,
        logs: (db.$client.prepare('SELECT COUNT(*) AS c FROM workout_logs').get() as { c: number })
          .c,
      };

      migrateDb(db, MIGRATIONS);
      expect(appliedCount(db)).toBe(21);
      // 0018 moves no generation marker either — 0014 is still the latest mover
      expect(db.$client.pragma('user_version', { simple: true })).toBe(14);

      const setup = (id: number) =>
        db.$client
          .prepare(
            `SELECT doubled, orientation, spacers, platform_id, rope_loops,
                    setup_variance, legacy_band_setup
               FROM workout_sets WHERE id = ?`,
          )
          .get(id) as Record<string, unknown>;

      expect(setup(agreement)).toEqual({
        doubled: 1,
        orientation: 'longways',
        spacers: 2,
        platform_id: null,
        rope_loops: null,
        setup_variance: 0,
        legacy_band_setup: null,
      });
      expect(setup(single)).toEqual({
        doubled: 0,
        orientation: null,
        spacers: null,
        platform_id: null,
        rope_loops: null,
        setup_variance: 0,
        legacy_band_setup: null,
      });
      expect(setup(mass)).toEqual({
        doubled: 0,
        orientation: null,
        spacers: null,
        platform_id: null,
        rope_loops: null,
        setup_variance: 0,
        legacy_band_setup: null,
      });

      // the disagreement is flagged, and the per-band truth survives verbatim
      const contested = setup(variance);
      expect(contested.setup_variance).toBe(1);
      expect(contested.doubled).toBe(0); // the NOT NULL default, not one band's bit
      expect(contested.orientation).toBeNull();
      expect(contested.spacers).toBeNull();
      const expectedJson = JSON.stringify([
        {
          equipmentId: yellow,
          doubled: 1,
          orientation: 'longways',
          attachment: 'bar',
          spacers: 2,
        },
        {
          equipmentId: white,
          doubled: 0,
          orientation: null,
          attachment: 'door_anchor',
          spacers: 0,
        },
      ]);
      expect(contested.legacy_band_setup).toBe(expectedJson);

      // …and it is the same decision the backfill's own hoist makes, byte for byte
      // (the migration hoists in SQL, the module in TypeScript; one rule, two paths)
      expect(
        hoistSetup([
          {
            equipmentId: yellow,
            doubled: true,
            orientation: 'longways',
            attachment: 'bar',
            spacers: 2,
          },
          {
            equipmentId: white,
            doubled: false,
            orientation: null,
            attachment: 'door_anchor',
            spacers: 0,
          },
        ]),
      ).toEqual({
        doubled: contested.doubled,
        orientation: contested.orientation,
        spacers: contested.spacers,
        attachment: null,
        setupVariance: contested.setup_variance,
        legacyBandSetup: contested.legacy_band_setup,
      });

      // attachments: the agreed one becomes a single ordered row; a disagreement
      // writes none, because the list would have to invent a choice
      const attachments = (id: number) =>
        db.$client
          .prepare(
            'SELECT position, attachment, equipment_id, label FROM workout_set_attachments WHERE set_id = ? ORDER BY position',
          )
          .all(id);
      expect(attachments(agreement)).toEqual([
        { position: 0, attachment: 'bar', equipment_id: null, label: null },
      ]);
      expect(attachments(single)).toEqual([
        { position: 0, attachment: 'plate', equipment_id: null, label: null },
      ]);
      expect(attachments(variance)).toEqual([]);
      expect(attachments(mass)).toEqual([]);

      // the band rows lost every setup column, and kept their identity and order
      const bandColumns = (
        db.$client
          .prepare("SELECT name FROM pragma_table_info('workout_set_bands')")
          .all() as Array<{
          name: string;
        }>
      ).map((row) => row.name);
      expect(bandColumns).toEqual(['id', 'set_id', 'position', 'equipment_id']);
      expect(
        db.$client
          .prepare(
            'SELECT position, equipment_id FROM workout_set_bands WHERE set_id = ? ORDER BY position',
          )
          .all(variance),
      ).toEqual([
        { position: 0, equipment_id: yellow },
        { position: 1, equipment_id: white },
      ]);

      // nothing was added or dropped on the way through: same set and band counts
      expect({
        sets: (db.$client.prepare('SELECT COUNT(*) AS c FROM workout_sets').get() as { c: number })
          .c,
        bands: (
          db.$client.prepare('SELECT COUNT(*) AS c FROM workout_set_bands').get() as {
            c: number;
          }
        ).c,
        logs: (db.$client.prepare('SELECT COUNT(*) AS c FROM workout_logs').get() as { c: number })
          .c,
      }).toEqual(countsBefore);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('keeps two attachments as an ordered list that reads "bar + door anchor" (0018)', () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    const sessionId = Number(
      db.$client
        .prepare(
          `INSERT INTO workout_sessions (ref, date, title, created_at, updated_at)
           VALUES ('ref-attach', '2026-12-14', 'One set', 1, 1)`,
        )
        .run().lastInsertRowid,
    );
    const slotId = Number(
      db.$client
        .prepare(
          "INSERT INTO workout_session_exercises (session_id, position, name) VALUES (?, 0, 'Face Pull')",
        )
        .run(sessionId).lastInsertRowid,
    );
    const setId = Number(
      db.$client
        .prepare(
          'INSERT INTO workout_sets (session_exercise_id, position, doubled, created_at, updated_at) VALUES (?, 0, 1, 1, 1)',
        )
        .run(slotId).lastInsertRowid,
    );
    const insertAttachment = db.$client.prepare(
      `INSERT INTO workout_set_attachments (set_id, position, attachment, label)
       VALUES (?, ?, ?, ?)`,
    );
    insertAttachment.run(setId, 0, 'bar', null);
    insertAttachment.run(setId, 1, 'door_anchor', null);
    // the same position twice is an update path, not a second row
    expect(() => insertAttachment.run(setId, 1, 'rope', null)).toThrow(/UNIQUE/);

    const rows = db.$client
      .prepare(
        'SELECT position, attachment FROM workout_set_attachments WHERE set_id = ? ORDER BY position',
      )
      .all(setId) as Array<{ position: number; attachment: string }>;
    // stored vocabulary is `door_anchor`; the receipt reads the `_` as a space, so
    // the ordered list is what makes "bar + door anchor" sayable at all
    expect(rows.map((row) => row.attachment.replaceAll('_', ' ')).join(' + ')).toBe(
      'bar + door anchor',
    );
    expect(rows.map((row) => row.position)).toEqual([0, 1]);

    // the vocabulary's escape hatch: 'other' carries the owner's own words
    insertAttachment.run(setId, 2, 'other', 'towel over the rail');
    expect(
      (
        db.$client
          .prepare('SELECT label FROM workout_set_attachments WHERE set_id = ? AND position = 2')
          .get(setId) as { label: string }
      ).label,
    ).toBe('towel over the rail');
  });

  it('a second migrateDb applies nothing new once the shipped folder is recorded', () => {
    const db = createDb(':memory:');
    migrateDb(db, MIGRATIONS);
    expect(appliedCount(db)).toBe(21);
    const countSessions = () =>
      (db.$client.prepare('SELECT COUNT(*) AS c FROM health_sessions').get() as { c: number }).c;
    expect(countSessions()).toBe(0);

    migrateDb(db, MIGRATIONS);
    expect(appliedCount(db)).toBe(21);
    expect(countSessions()).toBe(0);
    expect(db.$client.pragma('user_version', { simple: true })).toBe(14);
  });
});

it('applies 0019 on upgrade: the archive link reaches the session tree, and one recording keeps one session', () => {
  // A database last migrated at 0018 is the owner's state after the rebuild wave:
  // the tree exists, the archive link exists, and nothing has ever written the
  // tree's column after the backfill. 0019 is additive on `workout_logs` — the
  // archive rows are read, never rewritten.
  const tmp = mkdtempSync(join(tmpdir(), 'healthforge-upg-health-link-'));
  try {
    const db = createDb(join(tmp, 'link.db'));
    migrateDb(db, folderThrough(tmp, '0018_workout_set_setup'));
    expect(appliedCount(db)).toBe(19);
    expect(db.$client.pragma('user_version', { simple: true })).toBe(14);

    const ts = 'unixepoch() * 1000';
    const recording = Number(
      db.$client
        .prepare(
          `INSERT INTO health_sessions (profile_id, source, start_at, end_at, avg_hr, created_at, updated_at)
           VALUES (1, 'light_phone_hc', 1796918400000, 1796919600000, 130, ${ts}, ${ts})`,
        )
        .run().lastInsertRowid,
    );
    const logId = Number(
      db.$client
        .prepare(
          `INSERT INTO workout_logs (date, session_title, exercises, duration_min, health_session_id, created_at, updated_at)
           VALUES ('2026-12-10', 'Upper A', '[]', 45, ?, ${ts}, ${ts})`,
        )
        .run(recording).lastInsertRowid,
    );

    const insertSession = db.$client.prepare(
      `INSERT INTO workout_sessions
         (profile_id, ref, date, title, status, version, health_session_id, legacy_log_id,
          started_at, ended_at, created_at, updated_at)
       VALUES (1, ?, ?, 'Upper A', 'complete', 0, ?, ?, ?, ?, ${ts}, ${ts})`,
    );
    // the session the boot backfill made from that log, whose link never reached
    // it (the link was written after the backfill ran)
    const migrated = Number(
      insertSession.run(`legacy:${logId}`, '2026-12-10', null, logId, 1796918400000, 1796921000000)
        .lastInsertRowid,
    );
    // and the pathological state the unique index has to survive: an older session
    // claiming the same recording
    const older = Number(
      insertSession.run('older-copy', '2026-12-09', recording, null, 1796000000000, 1796003600000)
        .lastInsertRowid,
    );

    // the boot path: same database, the shipped folder
    migrateDb(db, MIGRATIONS);
    expect(appliedCount(db)).toBe(21);
    expect(db.$client.pragma('user_version', { simple: true })).toBe(14);

    const linkOf = (id: number): number | null =>
      (
        db.$client
          .prepare('SELECT health_session_id FROM workout_sessions WHERE id = ?')
          .get(id) as {
          health_session_id: number | null;
        }
      ).health_session_id;

    // the archive copy was consolidated up to the session it belongs to
    expect(linkOf(migrated)).toBe(recording);
    // the older claimant lost it — newest ended_at wins, deterministically
    expect(linkOf(older)).toBeNull();
    // nothing was deleted: both rows are still there, one of them just holds nothing
    expect(
      (db.$client.prepare('SELECT COUNT(*) AS c FROM workout_sessions').get() as { c: number }).c,
    ).toBe(2);
    // the archive row keeps exactly what it was written with
    expect(
      (
        db.$client
          .prepare('SELECT health_session_id FROM workout_logs WHERE id = ?')
          .get(logId) as {
          health_session_id: number | null;
        }
      ).health_session_id,
    ).toBe(recording);

    // and the rule is the database's from here on, not the code's
    expect(
      db.$client
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'workout_sessions_health_session_unique'",
        )
        .get(),
    ).toBeDefined();
    expect(() =>
      db.$client
        .prepare('UPDATE workout_sessions SET health_session_id = ? WHERE id = ?')
        .run(recording, older),
    ).toThrow(/UNIQUE constraint failed/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

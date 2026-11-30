import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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
    expect(applied.c).toBe(4);

    // the P2 schema generation marker
    expect(db.$client.pragma('user_version', { simple: true })).toBe(3);

    const names = tableNames(db);
    // P1 domain tables
    for (const t of ['foods', 'diary_entries', 'weight_entries', 'settings']) {
      expect(names).toContain(t);
    }
    // P2 plan lifecycle + engine guardrail tables
    for (const t of ['nutrition_plans', 'time_off_windows']) {
      expect(names).toContain(t);
    }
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
});

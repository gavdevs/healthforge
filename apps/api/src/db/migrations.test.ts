import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createDb, migrateDb } from './client';

const MIGRATIONS = new URL('./migrations', import.meta.url).pathname;

function domainTableCount(db: ReturnType<typeof createDb>): number {
  const row = db.$client
    .prepare(
      "SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' " +
        "AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'",
    )
    .get() as { c: number };
  return row.c;
}

describe('baseline migration machinery', () => {
  it('applies the baseline cleanly to a fresh database and is idempotent on re-run', () => {
    const db = createDb(':memory:');

    // the boot path — exactly what src/index.ts does at startup
    migrateDb(db, MIGRATIONS);
    migrateDb(db, MIGRATIONS);

    const applied = db.$client.prepare('SELECT COUNT(*) AS c FROM __drizzle_migrations').get() as {
      c: number;
    };
    expect(applied.c).toBe(1);

    // the baseline's single statement ran
    expect(db.$client.pragma('user_version', { simple: true })).toBe(1);

    // P0 ships the pipeline only — no domain tables exist yet
    expect(domainTableCount(db)).toBe(0);

    // foreign keys are re-enabled after migrating
    expect(db.$client.pragma('foreign_keys', { simple: true })).toBe(1);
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

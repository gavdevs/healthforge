-- HealthForge baseline: the migration machinery with no domain tables yet.
-- P0 proves the pipeline (journal -> sql -> migrator -> __drizzle_migrations)
-- end-to-end so later phases append migrations cleanly; the first domain
-- tables (foods, diary, plans) arrive as 0001+. user_version marks the
-- schema generation for cheap external inspection (backup tooling, LP3).
PRAGMA user_version = 1;

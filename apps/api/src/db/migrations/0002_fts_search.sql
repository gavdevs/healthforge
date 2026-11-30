-- FTS5 food search — raw SQL alongside the drizzle-managed schema (spec §4):
-- drizzle does not manage virtual tables. Two standalone FTS5 tables mirror
-- (name, brand, search_text) and are kept in sync by triggers on `foods`:
--   food_fts          — unicode61 tokenizer: per-token prefix queries ("chick*")
--   food_fts_trigram  — trigram tokenizer: substring + typo fallback ("chikcen")
-- Standalone tables (not external-content) keep the trigger SQL plain
-- INSERT/DELETE; the duplication is a few KB per food, irrelevant at
-- personal-cache scale.
CREATE VIRTUAL TABLE `food_fts` USING fts5(
  name,
  brand,
  search_text,
  tokenize='unicode61 remove_diacritics 2'
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `food_fts_trigram` USING fts5(
  name,
  brand,
  search_text,
  tokenize='trigram'
);
--> statement-breakpoint
CREATE TRIGGER `foods_fts_ai` AFTER INSERT ON `foods` BEGIN
  INSERT INTO `food_fts` (rowid, name, brand, search_text)
  VALUES (new.id, new.name, new.brand, new.search_text);
  INSERT INTO `food_fts_trigram` (rowid, name, brand, search_text)
  VALUES (new.id, new.name, new.brand, new.search_text);
END;
--> statement-breakpoint
CREATE TRIGGER `foods_fts_ad` AFTER DELETE ON `foods` BEGIN
  DELETE FROM `food_fts` WHERE rowid = old.id;
  DELETE FROM `food_fts_trigram` WHERE rowid = old.id;
END;
--> statement-breakpoint
CREATE TRIGGER `foods_fts_au` AFTER UPDATE ON `foods` BEGIN
  DELETE FROM `food_fts` WHERE rowid = old.id;
  INSERT INTO `food_fts` (rowid, name, brand, search_text)
  VALUES (new.id, new.name, new.brand, new.search_text);
  DELETE FROM `food_fts_trigram` WHERE rowid = old.id;
  INSERT INTO `food_fts_trigram` (rowid, name, brand, search_text)
  VALUES (new.id, new.name, new.brand, new.search_text);
END;
--> statement-breakpoint
-- P1 bumps the schema generation marker for cheap external inspection
-- (backup tooling, the future LP3 client).
PRAGMA user_version = 2;

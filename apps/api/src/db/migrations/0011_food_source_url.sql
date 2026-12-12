-- The citation a custom food was created from (the vendor's nutrition page for a
-- `label`-tier row). Additive and nullable: existing rows keep NULL, so there is
-- nothing to backfill, and a food created without a citation is exactly the row
-- it was before this change. The uniqueness that makes a `clientRef` retry
-- update in place is already `foods_source_ref_unique` on (source, source_ref):
-- SQLite treats NULL refs as distinct, so ref-less user foods still coexist.
ALTER TABLE `foods` ADD COLUMN `source_url` TEXT;

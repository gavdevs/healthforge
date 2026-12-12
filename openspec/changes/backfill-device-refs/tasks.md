# Tasks — backfill-device-refs

Contract unchanged (`docs/sync-protocol.md` v1 rev 2). This is the server half of "the phone cannot
see past days".

## 1. Migration

- [x] `apps/api/src/db/migrations/0010_backfill_client_refs.sql`:
      `UPDATE diary_entries SET client_ref = 'hf:' || id || ':' || created_at WHERE client_ref IS NULL;`
      plus `PRAGMA user_version = 10;` and the `_journal.json` entry
- [x] no schema change and no index change — the existing partial unique index already covers the
      backfilled values
- [x] `db/migrations.test.ts`: a database with web-logged rows gains refs; running 0010 twice leaves
      the same values

## 1b. New rows get a ref at write time

- [x] a shared helper `refFor(id, createdAt)` = `hf:<id>:<created_at>`, used by the migration path and
      by both writers so the two can never disagree
- [x] `logFood`, `logQuickAdd`, `copyMeal`, `copyDay` set the ref in the same transaction as the insert
      (insert, then update by the new id; no second round trip outside the transaction)
- [x] MCP tools reach the same services, so they inherit it — assert it through the MCP surface, not
      just the tRPC one
- [x] test: log a food on the server, then `device.days` for today returns it with an `hf:` ref

## 2. Read surface

- [x] `device.days` returns the backfilled rows unchanged in shape (ref, meal, grams, totals)
- [x] `handshake` advertises `"history"` in `capabilities`
- [x] confirm `device.push` on a backfilled ref updates in place (test, not by inspection)

## 3. Tests

- [x] a day with 3 web rows and 1 device row returns all 4, refs distinct
- [x] adopting-then-editing: push a backfilled ref with new grams → one row, new grams
- [x] a database at `user_version 9` upgrades to 10 with rows intact

## 4. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc -p apps/api --noEmit
npx -y @fission-ai/openspec@latest validate backfill-device-refs --strict
```

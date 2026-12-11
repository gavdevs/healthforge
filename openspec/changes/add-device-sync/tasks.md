# Tasks — add-device-sync

Contract: Lightfare `docs/sync-protocol.md` at `f75610b`. This change implements the server side
only; the phone half is the Lightfare `self-hosted-sync` card.

## 1. Schema

- [x] `apps/api/src/db/migrations/0009_device_sync.sql`: `ALTER TABLE diary_entries ADD COLUMN
      client_ref TEXT;` and `CREATE UNIQUE INDEX diary_entries_client_ref_unique ON
      diary_entries (profile_id, client_ref) WHERE client_ref IS NOT NULL;`
- [ ] `drizzle-kit generate` output committed; `db/migrations.test.ts` covers a DB created before
      0009 and migrated through it

      *The upgrade test is in place. `drizzle-kit generate` cannot be used as written: the committed
      snapshot chain stops at `0005_snapshot.json`, so a generate run diffs the current schema against
      a pre-0006 state and emits a migration that re-`CREATE TABLE`s `fasts`, `equipment`, `recipes`
      and friends (reproduced locally). 0006–0008 are hand-written SQL + journal entries in the same
      shape, so 0009 follows them; regenerating the snapshots is a separate card.*
- [x] `clientRef` on `diaryEntries` in `db/schema.ts`, nullable (+ the matching partial unique index)

## 2. Contract schemas

- [x] `packages/shared/src/schemas/device.ts`: `PushSchema` (entries with `op` discriminant, water,
      weights), `DeviceStateSchema`, meal-type mapping is the client's job — the server takes
      `breakfast|lunch|dinner|snack` only
- [ ] `snapshot` reuses the existing `EntrySnapshot` shape; `micros` optional

      *Not as written, and deliberately: the contract's `snapshot` is the entry's nutrient **totals**
      (`kcal`, `proteinG`, … plus `micros`), while `EntrySnapshot` in `db/schema.ts` holds **per-100g**
      values. The contract is normative, so the wire keeps its totals shape and the service divides
      them by the quantity once when storing an `EntrySnapshot`. `micros` is optional on the wire.*
- [x] Unit tests: an entry missing `clientRef` is refused; `op: "delete"` needs only `clientRef`;
      numbers are finite and non-negative where the diary requires it

## 3. Service

- [x] `features/device/service.ts`: `pushBatch` in one `db.transaction`, ref-keyed insert with the
      unique index as the arbiter (`onConflictDoNothing` + a follow-up read of what landed)
      (`.returning({id})` on the conflicting insert — the read of what landed, no second query)
- [x] deletes are idempotent (deleting an absent ref reports it under `deleted`)
- [x] water: replace the day's total (delete-then-insert inside the transaction)
- [x] weights: upsert by `(profileId, date)`
- [x] `state`: active nutrition plan targets (null when none), water goal from settings, latest weight
- [x] `source` on pushed rows is `'device'`; the web diary renders them without a special case

## 4. Router and mounting

- [x] `features/device/router.ts`: `handshake`, `push`, `state`
- [x] `index.ts`: mount `device`; `LIGHTFARE_PROFILE=nutrition` mounts only
      foods/diary/trackers/weight/plans/coverage/device and leaves workouts, progress, recipes,
      equipment, mealforge bridge and MCP unmounted
      (the router set lives in `trpc.ts`, the mounting + `/mcp` gate in `app.ts`; `index.ts` stays the
      boot file)
- [x] optional bearer check in a `deviceProcedure` middleware reading `LIGHTFARE_SYNC_TOKEN`
- [x] `docker-compose.yml`: document the variable; add `docker-compose.nutrition.yml`

## 5. Tests

- [x] `features/device/device.test.ts` against an in-memory DB and a stub `foodApi` (no network)
- [x] idempotency: same batch twice changes no counts
- [x] atomicity: a forced commit failure stores nothing
- [x] auth: token set → 401 without header, accepted with it; token unset → accepted
- [x] `state` with no active plan returns `targets: null`, not zeroed targets

## 6. Docs

- [x] `docs/device-sync.md`: the endpoints, the token, the nutrition profile, and a note that the
      normative contract lives in the Lightfare repo
- [x] README: one line under self-hosting pointing at it

## 7. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"   # node 22
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc --noEmit
npx -y @fission-ai/openspec@latest validate add-device-sync --strict
```

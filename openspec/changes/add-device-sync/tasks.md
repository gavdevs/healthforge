# Tasks — add-device-sync

Contract: Lightfare `docs/sync-protocol.md` at `e249012` (rev 2). This change implements the server
side only; the phone half is the Lightfare `self-hosted-sync` card.

## 1. Schema

- [x] `apps/api/src/db/migrations/0009_device_sync.sql`: `ALTER TABLE diary_entries ADD COLUMN
      client_ref TEXT;`, `ADD COLUMN client_updated_at INTEGER;` and
      `CREATE UNIQUE INDEX diary_entries_client_ref_unique ON diary_entries (profile_id, client_ref)
      WHERE client_ref IS NOT NULL;` — amend 0009 in place, it is unmerged; do not add a 0010 > also in 0009, because the contract's `stale` rule needs somewhere to keep the phone's last > write: `client_updated_at` on `water_entries` and `weight_entries`, and the > `device_deleted_refs` tombstone table `days` reports deletions from.
- [ ] `drizzle-kit generate` output committed; `db/migrations.test.ts` covers a DB created before
      0009 and migrated through it > the test half is done. `drizzle-kit generate` cannot be used in this repo: `meta/` snapshots > stop at `0005_snapshot.json`, so a generate run diffs today's schema against the pre-0006 > state and emits a migration recreating `fasts`, `equipment`, `recipes` and > `recipe_ingredient_map`. 0006–0009 are hand-written SQL + journal entries; regenerating the > snapshot chain is a separate card.
- [x] `clientRef` + `clientUpdatedAt` on `diaryEntries` in `db/schema.ts`, both nullable

## 2. Contract schemas

- [x] `packages/shared/src/schemas/device.ts`: `PushSchema` (entries with `op` discriminant, water,
      weights), `DeviceStateSchema`, meal-type mapping is the client's job — the server takes
      `breakfast|lunch|dinner|snack` only
- [ ] `snapshot` reuses the existing `EntrySnapshot` shape; `micros` optional > superseded by the contract: the wire field is `totals` and it carries **whole-portion** > values, not the per-100g `EntrySnapshot`. The server stores them as an `EntrySnapshot` by > dividing once by the quantity (exactly invertible), and `days` hands the totals back. Left > unticked because the sentence no longer describes the wire.
- [ ] Unit tests: an entry missing `clientRef` is refused; `op: "delete"` needs only `clientRef`;
      numbers are finite and non-negative where the diary requires it > the tests exist and cover all three intents, but rev 2 gives a delete a `clientUpdatedAt` > too, so "only `clientRef`" is no longer the shape. Left unticked rather than silently > redefining the box.

## 3. Service

- [x] `features/device/service.ts`: `pushBatch` in one `db.transaction`; insert when the ref is
      unknown, update when `clientUpdatedAt >= stored`, report `stale` otherwise
- [x] deletes are idempotent (deleting an absent ref reports it under `deleted`)
- [x] water: replace the day's total (delete-then-insert inside the transaction), `stale` rule applied
- [x] weights: upsert by `(profileId, date)`, `stale` rule applied
- [x] `state`: active nutrition plan targets (null when none), water goal from settings, latest weight
- [x] `days`: range ≤ 31 days, ref-keyed entries + deleted refs + water + weight, writes nothing
- [x] `source` on pushed rows is `'device'`; the web diary renders them without a special case

## 4. Router and mounting

- [x] `features/device/router.ts`: `handshake`, `push`, `state` (rev 2 adds `days`)
- [x] `index.ts`: mount `device`; `LIGHTFARE_PROFILE=nutrition` mounts only
      foods/diary/trackers/weight/plans/coverage/device and leaves workouts, progress, recipes,
      equipment, mealforge bridge and MCP unmounted
- [x] optional bearer check in a `deviceProcedure` middleware reading `LIGHTFARE_SYNC_TOKEN`
- [x] `docker-compose.yml`: document the variable; add `docker-compose.nutrition.yml`

## 5. Tests

- [x] `features/device/device.test.ts` against an in-memory DB and a stub `foodApi` (no network)
- [x] idempotency: same batch twice changes no counts
- [x] atomicity: a forced commit failure stores nothing
- [x] auth: token set → 401 without header, accepted with it; token unset → accepted
- [x] `state` with no active plan returns `targets: null`, not zeroed targets
- [x] rev 2: a newer `clientUpdatedAt` replaces the row in place, an older one answers `stale` with
      the stored row unchanged, `days` omits rows without a ref and reports deleted refs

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

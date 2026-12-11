# Tasks — add-device-sync

Contract: Lightfare `docs/sync-protocol.md` at `f75610b`. This change implements the server side
only; the phone half is the Lightfare `self-hosted-sync` card.

## 1. Schema

- [ ] `apps/api/src/db/migrations/0009_device_sync.sql`: `ALTER TABLE diary_entries ADD COLUMN
      client_ref TEXT;`, `ADD COLUMN client_updated_at INTEGER;` and
      `CREATE UNIQUE INDEX diary_entries_client_ref_unique ON diary_entries (profile_id, client_ref)
      WHERE client_ref IS NOT NULL;` — amend 0009 in place, it is unmerged; do not add a 0010
- [ ] `drizzle-kit generate` output committed; `db/migrations.test.ts` covers a DB created before
      0009 and migrated through it
- [ ] `clientRef` + `clientUpdatedAt` on `diaryEntries` in `db/schema.ts`, both nullable

## 2. Contract schemas

- [ ] `packages/shared/src/schemas/device.ts`: `PushSchema` (entries with `op` discriminant, water,
      weights), `DeviceStateSchema`, meal-type mapping is the client's job — the server takes
      `breakfast|lunch|dinner|snack` only
- [ ] `snapshot` reuses the existing `EntrySnapshot` shape; `micros` optional
- [ ] Unit tests: an entry missing `clientRef` is refused; `op: "delete"` needs only `clientRef`;
      numbers are finite and non-negative where the diary requires it

## 3. Service

- [ ] `features/device/service.ts`: `pushBatch` in one `db.transaction`; insert when the ref is
      unknown, update when `clientUpdatedAt >= stored`, report `stale` otherwise
- [ ] deletes are idempotent (deleting an absent ref reports it under `deleted`)
- [ ] water: replace the day's total (delete-then-insert inside the transaction), `stale` rule applied
- [ ] weights: upsert by `(profileId, date)`, `stale` rule applied
- [ ] `state`: active nutrition plan targets (null when none), water goal from settings, latest weight
- [ ] `days`: range ≤ 31 days, ref-keyed entries + deleted refs + water + weight, writes nothing
- [ ] `source` on pushed rows is `'device'`; the web diary renders them without a special case

## 4. Router and mounting

- [ ] `features/device/router.ts`: `handshake`, `push`, `state`
- [ ] `index.ts`: mount `device`; `LIGHTFARE_PROFILE=nutrition` mounts only
      foods/diary/trackers/weight/plans/coverage/device and leaves workouts, progress, recipes,
      equipment, mealforge bridge and MCP unmounted
- [ ] optional bearer check in a `deviceProcedure` middleware reading `LIGHTFARE_SYNC_TOKEN`
- [ ] `docker-compose.yml`: document the variable; add `docker-compose.nutrition.yml`

## 5. Tests

- [ ] `features/device/device.test.ts` against an in-memory DB and a stub `foodApi` (no network)
- [ ] idempotency: same batch twice changes no counts
- [ ] atomicity: a forced commit failure stores nothing
- [ ] auth: token set → 401 without header, accepted with it; token unset → accepted
- [ ] `state` with no active plan returns `targets: null`, not zeroed targets

## 6. Docs

- [ ] `docs/device-sync.md`: the endpoints, the token, the nutrition profile, and a note that the
      normative contract lives in the Lightfare repo
- [ ] README: one line under self-hosting pointing at it

## 7. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"   # node 22
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc --noEmit
npx -y @fission-ai/openspec@latest validate add-device-sync --strict
```

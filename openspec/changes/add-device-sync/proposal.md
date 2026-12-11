# add-device-sync

Status: draft — server half of the Lightfare `self-hosted-sync` change; contract lives in that repo
at `docs/sync-protocol.md` (commit `f75610b`).

## Why

Lightfare is becoming the phone client for this database (owner, 2026-12-11), and this server is
the reference implementation a self-hoster runs. Two facts shape the work:

- **The write surface is not retry-safe.** Every mutation here is a `publicProcedure` with no
  client-supplied key. A phone that loses a response — not the request — and retries writes the
  entry twice, and the owner cannot tell a sync bug from a logging mistake.
- **The tables already exist.** `diary_entries` (with its per-entry `snapshot`), `water_entries`,
  `weight_entries` and `nutrition_plans` hold everything a diary push needs. No new domain model is
  required, which is why this change is small.

## What changes

- **One additive router, `device`**: `handshake` (protocol + capabilities + server day), `push`
  (one atomic batch of entry ops, water totals and weigh-ins), `state` (active plan targets, water
  goal, last weight). It is the only new HTTP surface.
- **One column**: `diary_entries.client_ref`, plus a unique index on `(profile_id, client_ref)`,
  migration `0009_device_sync.sql`. Existing rows keep `NULL`, which SQLite treats as distinct, so
  the index does not collide with history.
- **One shared schema module**: `packages/shared/src/schemas/device.ts`, so the phone's payloads and
  the server's validation are the same zod objects the router uses.
- **Optional auth**: `LIGHTFARE_SYNC_TOKEN` unset keeps today's behaviour (no auth, private network
  only). Set makes `device.*` require `Authorization: Bearer`.
- **A nutrition profile**: `LIGHTFARE_PROFILE=nutrition` mounts only foods/diary/trackers/weight/
  plans/coverage/device, for a self-hoster who does not want workouts, progress or the coach.

Deliberately unchanged: the web app, the MCP tools, the existing tRPC procedures, and every table's
shape. A Lightfare push lands in the same diary the web UI renders, which is the point.

## Out of scope

- Fasts, meal skips, custom foods, recipes and Fat Secret cache rows (next batch; fasts need the
  one-running-fast rule decided for a device writer).
- Multi-user, accounts, per-device tokens, revocation.
- Push of plans _to_ the phone (the phone only reads `state`).
- Any server-initiated notification; there is no websocket in this contract.

## Impact

| Surface                                            | Change                                                   |
| -------------------------------------------------- | -------------------------------------------------------- |
| `apps/api/src/db/migrations/0009_device_sync.sql`  | one `ALTER TABLE` + one unique index                     |
| `apps/api/src/features/device/{router,service}.ts` | new                                                      |
| `packages/shared/src/schemas/device.ts`            | new                                                      |
| `apps/api/src/index.ts`                            | mount `device`; `LIGHTFARE_PROFILE` gates the router set |
| Web UI, MCP, existing procedures                   | none                                                     |

## Worked example (acceptance)

The phone pushes one batch: two log entries, one delete, one water total, one weigh-in. The web
diary on that date shows exactly two new rows under their meals, the deleted entry is absent, the
water card reads the pushed total, and the weight chart has that day's point. Re-sending the
identical batch returns `duplicates: [both refs]` and changes no counts. Sending a ref whose
`grams` is `0` returns it under `rejected` with a reason while the other four writes still land.

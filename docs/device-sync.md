# Device sync (Lightfare)

HealthForge is the reference server half of **Lightfare sync protocol v1**. The phone keeps the diary;
this server stores what it pushes and answers with the plan, so the same rows show up in the web UI
and in Coach's weekly numbers.

**The normative contract is not this file.** It lives in the Lightfare repo at
`docs/sync-protocol.md` (commit `e249012`), and both sides are tested against it. If the two ever
disagree, that document wins and this one is the bug. Changing a field's meaning there is protocol 2.

## The surface

Four tRPC procedures, one additive router, all at `/trpc/device.*`:

| Procedure          | Kind     | Input             | Answers                                                                                                       |
| ------------------ | -------- | ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `device.handshake` | query    | none              | `protocol: 1`, `server {kind, version}`, `capabilities`, the server's local `today` and `timezone`. No write. |
| `device.push`      | mutation | one batch (below) | `accepted`, `stale`, `deleted`, `water`, `weights`, `rejected`                                                |
| `device.days`      | query    | `{from, to}`      | `serverDate`, `days[]` — ref-keyed entries, deleted refs, water total, weigh-in. No write.                    |
| `device.state`     | query    | none              | `serverDate`, `targets`/`plan` (null when no plan is active), `waterGoalMl`, `weightKg`                       |

`capabilities` advertises `entries`, `water`, `weights`, `targets` and `days`.

The wire forms are tRPC v11's HTTP ones — `GET /trpc/device.state` for queries, `POST` with the input
as the whole JSON body for `push`, `{"result":{"data":…}}` on success, `{"error":{"message":…}}`
otherwise. The shapes live in `packages/shared/src/schemas/device.ts`.

## Ordered writes: `clientRef` and `clientUpdatedAt`

The phone is the local truth and logs offline; a batch is rebuilt from its queue whenever a connection
appears. That makes the push an **upsert ordered by the phone's clock**, not an insert-or-skip:

- every op carries `clientRef` (opaque, ≤ 64 chars, stable for the life of the row) and
  `clientUpdatedAt` (epoch milliseconds, bumped on every local change);
- the server inserts when the ref is unknown, replaces the stored row when the incoming time is **not
  older** than the stored one, and answers an older write in `stale` with the stored row untouched;
- uniqueness is still the database's: the partial unique index `diary_entries_client_ref_unique` on
  `(profile_id, client_ref)` is the arbiter of the single upsert statement. There is no read-then-write
  uniqueness check anywhere in the path — a racing pair of pushes still leaves exactly one row.

`clientUpdatedAt` is the only ordering here, and it is never "corrected": a phone whose clock lags can
have a genuine edit refused as `stale`, which is why the phone adopts the server's copy on the next
`days` read rather than retrying.

### `device.push`

```json
{
  "entries": [
    {
      "clientRef": "9f2c…",
      "op": "upsert",
      "clientUpdatedAt": 1765468800000,
      "date": "2026-12-11",
      "mealType": "breakfast",
      "name": "Rolled oats, dry",
      "grams": 60,
      "quantityKind": "grams",
      "portionName": null,
      "sourceRef": "1100000",
      "totals": {
        "kcal": 233.4,
        "proteinG": 8.6,
        "carbsG": 39.7,
        "fatG": 4.2,
        "fiberG": 6.1,
        "sugarG": 0.6,
        "sodiumMg": 3.6,
        "micros": { "potassium_mg": { "name": "Potassium", "unit": "mg", "value": 220 } }
      }
    },
    { "clientRef": "1a4b…", "op": "delete", "clientUpdatedAt": 1765468900000 }
  ],
  "water": [{ "date": "2026-12-11", "ml": 1750, "clientUpdatedAt": 1765468800000 }],
  "weights": [{ "date": "2026-12-11", "kg": 84.2, "clientUpdatedAt": 1765468800000 }]
}
```

Every key is optional; an omitted list is an empty list.

What the server does with it, in one synchronous transaction:

- **`upsert` is idempotent and ordered.** An identical replay is `accepted` and writes no second row;
  a newer `clientUpdatedAt` replaces the row in place; an older one is `stale` and changes nothing.
- **`delete` is idempotent** (an absent ref is still answered in `deleted`) and follows the same
  ordering, so a queued old delete cannot destroy a newer edit. A delete leaves a **tombstone** in
  `device_deleted_refs` that `days` reports, and a later upsert older than that tombstone is `stale` —
  a retried pre-delete batch cannot resurrect the row. A genuinely newer write does clear the
  tombstone and recreate the row.
- **Entries are snapshots.** `totals` are the entry's **whole-portion** values — what the phone showed
  on the row, not a per-100g vector. The server stores them verbatim (macro columns) and never resolves
  them against its own `foods` catalogue, so a pack rebuild or a catalogue edit cannot move a pushed
  row. Rows are written with `source: 'device'`, `foodId: null`, and the phone's own quantity
  (`grams` / `portion` + `portionName`). The diary's snapshot column holds per-100g values, so the
  entry is divided by its quantity once — exactly invertible, which is also how `days` hands the totals
  back, and it keeps the web's own quantity edits proportional. Micros are stored the same way.
- **`water` sets the day's total**, replacing whatever that day held (delete-then-insert), so a replay
  can never stack a second glass. An older `clientUpdatedAt` than the day's stored write is `stale`.
- **`weights` upsert by `(profile, date)`** — one weigh-in per day, same `stale` rule.
- **`stale` holds identifiers, not only refs**: an entry ref, or a day's `date` for water and weights,
  which have no ref of their own.
- **One bad entry rejects nothing else.** Each entry is validated on its own; a failure is answered in
  `rejected` with its ref and the first reason (`grams: …` for the classic `grams: 0`), and the valid
  entries in the same batch commit. An entry whose `clientRef` itself is missing is a wire-level
  refusal of the whole batch (400) — there would be no ref to report it against. Water and weight rows
  have no per-ref bucket, so a malformed one refuses the batch (400) before anything is written.
- **A batch that cannot commit stores nothing** and answers an error, never a partial `accepted` list.

`sourceRef` is accepted and deliberately not stored: the entry's values are the totals, and keeping a
pointer into the catalogue would invite exactly the re-resolution the contract forbids.

### `device.days`

```json
{ "from": "2026-12-05", "to": "2026-12-11" }
```

At most **31 days** (a longer or reversed range is a 400). Answers every day in the range, in order:

```json
{
  "serverDate": "2026-12-11",
  "days": [
    {
      "date": "2026-12-11",
      "entries": [
        {
          "clientRef": "9f2c…",
          "updatedAt": 1765468800000,
          "mealType": "breakfast",
          "name": "Rolled oats, dry",
          "grams": 60,
          "quantityKind": "grams",
          "portionName": null,
          "totals": { "kcal": 233.4, "proteinG": 8.6, "carbsG": 39.7, "fatG": 4.2, "fiberG": 6.1 }
        }
      ],
      "deleted": ["3b7e…"],
      "waterMl": 1750,
      "weightKg": 84.2
    }
  ]
}
```

- `updatedAt` is the `clientUpdatedAt` the phone last sent for that row — the same ordering the phone
  uses to decide whether the server's copy is newer. A row this server wrote (backfilled by `0010`, or
  logged since with its ref at insert time) never carried a phone time, so it falls back to this
  server's `updated_at`.
- `deleted` is the refs deleted since: by the phone, or on the web/MCP. A diary row a phone pushed
  leaves a tombstone when it is deleted here, so a phone that still shows it is told to drop it. A ref
  this server never held leaves no tombstone.
- **History logged before sync existed is served**, because migration `0010` gave every such row a
  deterministic ref (`hf:<id>:<created_at>` — see _Migrating an existing install_). That is what makes
  a past day pullable at all; `capabilities` carries `"history"` to say so.
- A backfilled quick add comes back as `quantityKind: "quick"` with `grams: null` and its macro totals:
  a quick add stores no grams, so there is no quantity to divide. The phone cannot _push_ `quick`; an
  adopted quick row is edited into grams or a portion, which is the first moment a quantity exists.
- **Everything logged since is keyed at insert time**, so it is pullable on the next sync instead of
  waiting for a migration: `logFood`, `logQuickAdd`, the copy-meal and copy-day paths, and MCP's
  `log_food` (which calls the same services) write `client_ref = 'hf:<id>:<created_at>'` in the same
  transaction as the insert.
- Entries whose `client_ref` is still **NULL** are **omitted**. That is now a row that did not arrive
  through one of those paths; the phone cannot merge a row it cannot key, and inventing a ref at read
  time would turn every pull into a duplicate.
- `waterMl` / `weightKg` are `null` when the server holds nothing for that day (not reported), never a
  zero standing in for "unknown". `waterMl` is the day's summed total, so glasses logged on the web are
  included.
- Nothing is written by this read.

### `device.state`

`targets` and `plan` are **null** — not zeroed — when no plan is active; the phone then keeps its
locally computed targets. Today's per-day overlay is applied when the active plan's week covers
today, so this read agrees with the web diary's goal bar.

## Optional auth

`LIGHTFARE_SYNC_TOKEN` unset (the default) leaves `device.*` as open as the rest of the server — which
is why an unset token means **private network only** (tailnet, VPN, or a reverse proxy that
authenticates; there is no built-in auth on this server).

Set it and every `device.*` call must carry `Authorization: Bearer <token>` and answers `401` without
it. The token changes nothing else: the web app and the MCP tools never read it, and the phone renders
a 401 as `TOKEN REFUSED`.

```yaml
environment:
  - LIGHTFARE_SYNC_TOKEN=${LIGHTFARE_SYNC_TOKEN:-}
```

## The nutrition-only profile

`LIGHTFARE_PROFILE=nutrition` mounts the diary half and nothing else: `foods`, `diary`, `trackers`,
`weight`, `plans`, `coverage` and `device` (plus `health`, the container's liveness probe). Unmounted:
`workouts`, `progress`, `recipes` and `equipment` (the mealforge bridge), `settings`, `data`, `weekly`,
and the `/mcp` endpoint — a call to one of them is a tRPC "no procedure" error, not a hidden surface.
The bridge client is not constructed either.

```bash
docker compose -f docker-compose.nutrition.yml up -d
```

Anything else (or nothing) serves the full surface. Note that this profile is for a phone-only
self-hoster: the bundled web UI still asks for `settings.*`, `weekly.*` and `data.*`, and those pages
will error under it. (The spec's list is a whitelist; if that trade turns out wrong for the owner, the
fix is a new line in `apps/api/src/trpc.ts`, and it is protocol-neutral either way.)

## What this server does not implement

Stated plainly, because a phone that silently misses data is worse than one that is told:

- **`targets.netCarbCeilingG` is always null.** The wire carries the field; this server keeps no
  net-carb ceiling (the diary's net-carb math is derived, not stored).
- **No push of plans to the phone** — the phone only reads `state`.
- **Tombstones are kept, not pruned.** One row per deleted ref, no expiry, and they are not part of
  `data.export` / `data.import` (that envelope is versioned; adding a table would change its shape).
  A restore therefore leaves any tombstones already in the database in place, while a phone that had
  deleted those rows simply never pushes them again. A long-lived install accumulates them slowly and
  a future card can add a retention window and an export field.
- **Out of scope for v1**: fasts, meal skips, custom foods, recipes and the Fat Secret cache; multiple
  users, per-device tokens and revocation; any server-initiated notification (there is no websocket in
  this contract).

## Migrating an existing install

Migration `0009_device_sync.sql` is the schema change, and `0010_backfill_client_refs.sql` is the data
change that makes the history it could not key addressable:

- `diary_entries.client_ref` and `diary_entries.client_updated_at` (both nullable), plus the partial
  unique index `diary_entries_client_ref_unique` on `(profile_id, client_ref)`;
- `water_entries.client_updated_at` and `weight_entries.client_updated_at` (both nullable), so the
  `stale` rule has somewhere to remember the phone's last write for a day;
- `device_deleted_refs`, the tombstone table `days` reads.

Rows that existed before `0009` keep `NULL` in every new column, which SQLite treats as distinct, so the
index never collides with history. `apps/api/src/db/migrations.test.ts` migrates a populated pre-0009
database through it and checks that the rows survive and that a repeated ref is refused by the database
itself.

`0010` then backfills one ref per row: `client_ref = 'hf:' || id || ':' || created_at`. No schema change
and no index change — the same partial unique index arbitrates a backfilled value, so a push on one of
those refs updates the row in place (its `client_updated_at` is `NULL`, which loses to any phone time).
The string is deterministic by construction: `id` and `created_at` are both immutable, so restarts,
database copies and a second run of the statement all produce it, and a ref the phone already set is
never rewritten (`WHERE client_ref IS NULL`). `PRAGMA user_version` becomes `10`, and `handshake` lists
`"history"`.

The backfill is a one-time repair, not the mechanism: `logFood`, `logQuickAdd`, `copyMeal`, `copyDay`
and MCP's `log_food` stamp the same `hf:<id>:<created_at>` in the transaction that inserts the row
(`apps/api/src/db/refs.ts` is the single definition — `refFor()` for the writers, `CLIENT_REF_SQL` for
the migration, with a test asserting the file holds that expression and that SQLite computes it to
`refFor()`'s output). So a row logged a minute ago is pullable, and a database that skips `0010`
entirely still ends up in the same shape for everything written after this change.

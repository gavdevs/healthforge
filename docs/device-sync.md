# Device sync (Lightfare)

HealthForge is the reference server half of **Lightfare sync protocol v1**. The phone keeps the diary;
this server stores what it pushes, so the same rows show up in the web UI and in Coach's weekly
numbers.

**The normative contract is not this file.** It lives in the Lightfare repo at
`docs/sync-protocol.md` (commit `f75610b`), and both sides are tested against it. If the two ever
disagree, that document wins and this one is the bug. Changing a field's meaning there is protocol 2.

## The surface

Three tRPC procedures, one additive router, all at `/trpc/device.*`:

| Procedure          | Kind     | Input             | Answers                                                                                                                |
| ------------------ | -------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `device.handshake` | query    | none              | `protocol: 1`, `server {kind, version}`, `capabilities`, the server's local `today` and `timezone`. No database write. |
| `device.push`      | mutation | one batch (below) | `accepted`, `duplicates`, `deleted`, `water`, `weights`, `rejected`                                                    |
| `device.state`     | query    | none              | `serverDate`, `targets`/`plan` (null when no plan is active), `waterGoalMl`, `weightKg`                                |

The wire forms are tRPC v11's HTTP ones — `GET /trpc/device.state` for queries, `POST` with the input
as the whole JSON body for `push`, `{"result":{"data":…}}` on success, `{"error":{"message":…}}`
otherwise. The shapes live in `packages/shared/src/schemas/device.ts`.

### `device.push`

```json
{
  "entries": [
    {
      "clientRef": "9f2c…",
      "op": "log",
      "date": "2026-12-11",
      "mealType": "breakfast",
      "name": "Rolled oats, dry",
      "grams": 60,
      "quantityKind": "grams",
      "portionName": null,
      "sourceRef": "1100000",
      "snapshot": {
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
    { "clientRef": "1a4b…", "op": "delete" }
  ],
  "water": [{ "date": "2026-12-11", "ml": 1750 }],
  "weights": [{ "date": "2026-12-11", "kg": 84.2 }]
}
```

Every key is optional; an omitted list is an empty list.

What the server does with it, in one synchronous transaction:

- **`log` is idempotent on `clientRef`** (≤ 64 chars, stored on the row). A ref already stored answers
  in `duplicates` and writes nothing. The arbiter is the partial unique index
  `diary_entries_client_ref_unique` on `(profile_id, client_ref)` — never a read-then-write check — so
  two pushes racing on the same ref still leave exactly one row.
- **`delete` is idempotent too**: deleting an absent ref answers in `deleted`.
- **Entries are snapshots.** `snapshot` is what the phone showed — entry _totals_, not a per-100g
  vector. The server stores them verbatim and never resolves them against its own `foods` catalogue,
  so a pack rebuild or a catalogue edit cannot move a pushed row. Rows are written with
  `source: 'device'`, `foodId: null`, and the phone's own quantity (`grams` / `portion` +
  `portionName`). The diary's snapshot column holds per-100g values, so the entry is divided by its
  quantity once — exactly invertible, and it keeps the web's own quantity edits proportional.
  Micros are stored the same way, per 100 g.
- **`water` sets the day's total**, replacing whatever that day held (delete-then-insert), so a replay
  can never stack a second glass.
- **`weights` upsert by `(profile, date)`** — one weigh-in per day, as the table's own unique index
  requires.
- **One bad entry rejects nothing else.** Each entry is validated on its own; a failure is answered in
  `rejected` with its ref and the first reason (`grams: …` for the classic `grams: 0`), and the valid
  entries in the same batch commit. An entry whose `clientRef` itself is missing is a wire-level
  refusal of the whole batch (400) — there would be no ref to report it against.
- **A batch that cannot commit stores nothing** and answers an error, never a partial `accepted` list.

`sourceRef` is accepted and deliberately not stored: the entry's values are the snapshot, and keeping
a pointer into the catalogue would invite exactly the re-resolution the contract forbids.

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
- **Out of scope for v1**: fasts, meal skips, custom foods, recipes and the Fat Secret cache; multiple
  users, per-device tokens and revocation; any server-initiated notification (there is no websocket in
  this contract).

## Migrating an existing install

Migration `0009_device_sync.sql` adds one nullable column (`diary_entries.client_ref`) and one partial
unique index. Rows that existed before keep `NULL`, which SQLite treats as distinct, so the index never
collides with history. `apps/api/src/db/migrations.test.ts` migrates a populated pre-0009 database
through it and checks both that the rows survive and that a repeated ref is refused.

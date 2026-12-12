# backfill-device-refs

Status: draft — server half of "Lightfare cannot see past days" (owner, 2026-12-11).

## Why

The owner opened Monday and Tuesday on the phone and saw nothing, though both days are full in
HealthForge. Measured: `device.days` for 2026-12-07 returns `entries: []`, while `diary.getDay` for
the same date returns 25 rows.

The cause is the contract's rule, not a bug in the pull: `device.days` returns only rows that carry a
`client_ref`, and rows logged on the web or by Coach over MCP have none — the field arrived with
device sync. The phone is deliberately never handed a row it cannot key, so a whole history that
predates the phone is invisible to it.

## What changes

- **Migration 0010 backfills a deterministic ref** onto every existing diary row:
  `hf:<id>:<created_at>`. Stable across restarts, unique per row, and identical in shape to the
  phone's own `lf:<id>:<created_at>` fallback, so nothing has to special-case it.
- **`device.days` then returns that history** with no further change: the rows have refs, so the
  existing read serves them, and a phone that adopts one can edit and push it back (it upserts on the
  same ref).
- **Every server-side write assigns a ref too.** A backfill alone fixes yesterday and leaves today
  invisible: a row logged on the web or by Coach right now still gets `NULL`, so the phone ignores it
  until the next migration. `logFood`, `logQuickAdd` and the copy-meal/copy-day paths therefore set
  `client_ref = 'hf:<id>:<created_at>'` in the same transaction, after the insert has the id.
- **One capability flag**, `"history"`, so a phone can tell a backfilled server from an older one.

Deliberately unchanged: existing procedures, the web UI, the phone's queue, the 31-day cap.

## Risk

A backfilled row still points at a `foodId` the phone does not have. The phone stores what it is
given — totals and grams — and derives per-100 g from those two numbers, which is exactly
invertible, so an adopted row stays editable. That derivation is the Lightfare card's job; this
change only makes the rows addressable.

## Worked example

`GET /trpc/device.days?from=2026-12-07&to=2026-12-07` before: `entries: []`. After the migration and
a restart: 25 entries, each with `clientRef: "hf:1234:1765…"`, its meal, grams and totals.
`POST device.push` with one of those refs and a newer `clientUpdatedAt` updates that row rather than
creating a second one.

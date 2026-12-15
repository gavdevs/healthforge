# Give the Health Connect link a home on the session tree

## Why

The rebuild made the session tree the only write path (W10, `7d7a368`): nothing has written
`workout_logs` since, and W12 retires its router. The Health Connect link was never repointed with it.
`apps/api/src/features/health/service.ts` matched a measured recording against `workout_logs` by the
log's calendar `date` and stored the result with `UPDATE workout_logs SET health_session_id = ?`, so
from W10 on **no workout session can be linked to a measured session** — the link silently stops
filling and every read-out built on it (the effort index, the trailing felt-vs-measured comparison)
goes quiet for anything logged after the rebuild.

`workout_sessions` already carries the column: 0017 created `health_session_id` beside
`legacy_log_id`, `apps/api/src/db/schema.ts:408` documents it as "the archived Health Connect session
this matched (0013), if any", and the boot backfill
(`apps/api/src/db/migrate-workout-logs.ts:331,382`) copies the archive link into every session it
migrates. So the home was never in doubt — the writer and the reads are what stopped following it.
This change also found the missing half: nothing enforced _one link per recording_ on that column.
0013 put a plain index on the archive column and kept the rule in code.

## What Changes

- **Home.** `workout_sessions.health_session_id` is the only place the server writes a new link, and
  `0019_health_link_home.sql` makes it a partial unique index (`WHERE health_session_id IS NOT NULL`),
  so two sessions cannot claim one recording even if the code is wrong. The migration consolidates a
  link that is still sitting on an archive row up to the session it was migrated from, and settles a
  database that somehow holds two links for one recording by keeping the newest session's (newest
  `ended_at`, then newest id). No row is deleted and `workout_logs` is read, never written.
- **Matching.** `matchToLogs` becomes `matchSessions`: candidates are unlinked, non-`abandoned`
  sessions within one calendar day of the recording, and the overlap rule is unchanged — ≥ 50 % of the
  shorter window, `duration_min` sizing the session's day. This changes _where_ the link is stored,
  not which pairs match. Ambiguity still stays unlinked with the count reported.
- **The explicit door.** `hc.link` accepts a `sessionRef` (the session itself) as well as a `logId`
  (an archive row, written through the session the backfill made from it), because a refused ambiguity
  has no repair path otherwise. `replace` still moves the single link rather than copying it.
- **Reads.** `hc.list` resolves a recording's session from either direction and reports the session
  `ref` alongside the legacy log id; `hc.effort` and `hc.compare` reach the measured HR through the
  session the log became. A pre-0019 link keeps answering exactly as it did.

Out of scope: the tighter `started_at`/`ended_at` matching window (an owner decision — see
`tasks.md` 3.1), porting `hc.compare` from the archive rows onto the session tree (the archive is
frozen, not empty; that is its own card), Health Connect ingestion on the phone, and deployment.

## Impact

- `apps/api/src/db/migrations/0019_health_link_home.sql` + `meta/_journal.json` (idx 19, applied
  count 19 → 20, `user_version` stays 14 — it is the device-sync generation marker, 0013 precedent).
- `apps/api/src/features/health/service.ts`, `apps/api/src/db/schema.ts`,
  `packages/shared/src/schemas/health.ts` (`HealthLinkInputSchema` gains exactly-one-of
  `sessionRef`/`logId`; `HealthSessionView` gains `workoutSessionRef`).
- `apps/api/src/health-sessions.test.ts` fixtures now insert the archive row **and** the session the
  boot backfill makes from it: a fixture that stops at `workout_logs` describes a database the app no
  longer produces.

## Acceptance, worked

Owner's state: a session logged today from the web (`09:00`–`09:45`, `duration_min = 45`) and a
recording ingested after it (`09:10`–`09:40`, avg HR 132, resting 60, max 180).

- `hc.ingest` returns `matched: 1`; `workout_sessions.health_session_id` holds the recording,
  `workout_logs` still holds 0 rows and is not written.
- `hc.list` reports that recording with `workoutSessionRef` = the session's `ref` and `logId: null`.
- The same batch replayed returns `matched: 0` (nothing links twice), and a second session claiming
  the recording is refused by SQLite, not just by the service.
- Two sessions on that day with no other marker: `ambiguous: 1`, both unlinked — the calendar window
  cannot tell them apart, and guessing is not allowed.
- A session migrated from a pre-W10 log whose link is still on the archive row: `hc.list` answers with
  its `legacy:<id>` ref, `hc.effort` reports `basis: 'full'`, and the ingest match links nothing new.

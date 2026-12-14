# Tasks

Implemented by card `t_850ed1c0` on `factory/health-link`. Node 22
(`export PATH="/usr/sbin:/usr/bin:$PATH"`).

## 1. Home (0019)

- [x] 1.1 `apps/api/src/db/migrations/0019_health_link_home.sql`: consolidate an archive-row link up to
      the session it was migrated from; settle a duplicate claim by keeping the newest session
      (newest `ended_at`, then newest id); then `workout_sessions_health_session_unique` partial unique
      (`WHERE health_session_id IS NOT NULL`) and `workout_sessions_legacy_log_idx`. `workout_logs` is
      read, never written; no row is deleted. Append the journal entry at idx 19.
- [x] 1.2 `apps/api/src/db/schema.ts`: declare both indexes so the drizzle shape matches the file.
- [x] 1.3 `apps/api/src/db/migrations.test.ts`: fully-migrated applied count 19 → 20 (`user_version`
      stays 14), plus the 0019 upgrade test on a populated folder-through-0018 database that asserts the
      consolidation, the newest-wins settlement, an untouched archive row, and the index refusing a
      second claimant.

## 2. Writer and reads

- [x] 2.1 `matchToLogs` → `matchSessions` in `apps/api/src/features/health/service.ts`: candidates are
      unlinked, non-`abandoned` `workout_sessions` within one calendar day; same ≥ 50 % overlap rule;
      `UPDATE workout_sessions … WHERE health_session_id IS NULL` so a second pass cannot double-link.
      A recording already linked through the archive row is not linked again.
- [x] 2.2 `linkSession` writes to the session tree. `HealthLinkInputSchema` takes exactly one target:
      `sessionRef` (the session) or `logId` (an archive row, written through its session when the
      backfill made one). `replace` moves the single link — the old holder and the target's previous
      recording are both cleared in one transaction.
- [x] 2.3 Reads resolve the link in both directions (`COALESCE(workout_sessions.health_session_id,
      workout_logs.health_session_id)` via `legacy_log_id`): `listSessions` also reports
      `workoutSessionRef`, `sessionEffort` also reports `workoutSessionRef`, `compare` joins HR through
      the session the log became.

## 3. Owner decision outstanding

- [ ] 3.1 **The matching window.** The calendar-day rule is kept as-is (the approved 0013 rule), so this
      change alters where the link is stored, not which pairs match. A session row also has
      `started_at`/`ended_at`, so the honest window is the measured interval overlap — overlap ≥ 50 % of
      the shorter of the two real intervals, falling back to the calendar day when either side has no
      times. It is strictly tighter (it refuses a 06:00 recording and an 18:00 session on one day, which
      the calendar rule links) and it would resolve most same-day ambiguity. It is a behaviour change,
      so the owner decides; nothing here depends on the choice — the window is one function in
      `matchSessions`.

## 4. Fences

- [x] 4.1 `apps/api/src/health-sessions.test.ts`, session-tree block (7 fences, all through the real
      `openSession`/`closeSession`): a post-W10 recording links to the session and the archive stays
      untouched; a second claimant is refused by the index; two same-day candidates stay ambiguous with
      the count; a replay links nothing twice and a linked session is never stolen; an `abandoned`
      session is not a candidate; a migrated session answers through `legacy_log_id` (list, effort
      `basis: 'full'`, no re-link); the explicit link by `sessionRef`, `replace` moving it, and a `logId`
      landing on its session.
- [x] 4.2 Existing archive fences keep their meaning but point at the surviving direction: `insertLog`
      also runs the boot backfill, so the fixture is a session the app could actually have.

## 5. Gates

- [x] 5.1 `pnpm exec vitest run`, and `TZ=UTC` for the same suite.
- [x] 5.2 `pnpm exec tsc -p apps/api --noEmit` and `pnpm exec tsc -p apps/web --noEmit`.
- [x] 5.3 `pnpm biome check .` — 0 errors, 112 warnings (the baseline).
- [x] 5.4 `npx -y @fission-ai/openspec validate --all --strict`.
- [x] 5.5 Boot the API on a scratch database and prove the migration applies on a cold file.

-- The Health Connect link's home is the session tree. 0017 already created the
-- column (`workout_sessions.health_session_id`, beside `legacy_log_id`) and
-- `apps/api/src/db/migrate-workout-logs.ts` copies the archive link into it when
-- it migrates a log — so a migrated session already holds its link. What was
-- missing, and what this file supplies:
--
--   1. A link made AFTER that backfill (by `hc.link`, or by the ingest match) was
--      written to `workout_logs.health_session_id` only, and nothing has written
--      `workout_logs` since W10 — so no session could ever be linked again.
--   2. Nothing stopped two sessions claiming one recording. 0013 put a plain index
--      on the archive column and enforced "one link per recording" in code only.
--
-- Consolidating (1): a link that lives on the archive row is copied up to the
-- session row it was migrated from, so one direction answers for both. The session
-- tree wins when both sides hold a link — it already does for every migrated row,
-- and it is the only writer from here on — so a disagreement between the two is
-- left exactly as stored rather than guessed at. `workout_logs` is READ here, never
-- written: W12 retires the router, not the archive, and its `health_session_id`
-- keeps answering as it was written.
--
-- Enforcing (2): a recording reaches at most one session, newest first. A database
-- that somehow holds two links for one recording keeps the newest session's link
-- (newest ended_at, then newest id — both deterministic) and clears the other; no
-- row is deleted. The rule is then a partial unique index, so it cannot drift again:
-- NULL still means "no measured session", which is most rows, and SQLite's partial
-- index is what makes that free.
--
-- The index on `legacy_log_id` exists because every read that resolves a link per
-- session now joins the archive to the tree through it (`workout_sessions_legacy_log_idx`),
-- and the boot backfill's own existence check looks a session up by that column.
--
-- No `PRAGMA user_version`: 0014 is the latest generation marker and nothing here
-- changes what the phone syncs (0013, 0015, 0017 and 0018 precedent).
UPDATE `workout_sessions` AS ws
   SET `health_session_id` = (
         SELECT l.`health_session_id` FROM `workout_logs` l WHERE l.`id` = ws.`legacy_log_id`
       )
 WHERE ws.`health_session_id` IS NULL
   AND ws.`legacy_log_id` IS NOT NULL
   AND EXISTS (
         SELECT 1 FROM `workout_logs` l
          WHERE l.`id` = ws.`legacy_log_id` AND l.`health_session_id` IS NOT NULL
       );--> statement-breakpoint
-- One recording, one session. A row loses its link only when a strictly newer
-- session in the same recording holds it, so the surviving row is the newest no
-- matter what order SQLite visits the rows in, and re-running this is a no-op.
UPDATE `workout_sessions` AS ws
   SET `health_session_id` = NULL
 WHERE ws.`health_session_id` IS NOT NULL
   AND EXISTS (
         SELECT 1 FROM `workout_sessions` AS newer
          WHERE newer.`health_session_id` = ws.`health_session_id`
            AND newer.`id` <> ws.`id`
            AND (
                  COALESCE(newer.`ended_at`, newer.`started_at`, 0)
                    > COALESCE(ws.`ended_at`, ws.`started_at`, 0)
               OR (
                     COALESCE(newer.`ended_at`, newer.`started_at`, 0)
                       = COALESCE(ws.`ended_at`, ws.`started_at`, 0)
                 AND newer.`id` > ws.`id`
                   )
                )
       );--> statement-breakpoint
CREATE UNIQUE INDEX `workout_sessions_health_session_unique` ON `workout_sessions` (`health_session_id`) WHERE `health_session_id` IS NOT NULL;--> statement-breakpoint
CREATE INDEX `workout_sessions_legacy_log_idx` ON `workout_sessions` (`legacy_log_id`) WHERE `legacy_log_id` IS NOT NULL;

# Tasks

Implementation card. Local only: no analytics SDK, no external endpoint, no write to the owner's live
data, no deployment. Node 22: `PATH="/usr/sbin:/usr/bin:$PATH"`.

## 1. Shared contract

- [x] 1.1 `packages/shared/src/schemas/engagement.ts`: `SessionEventKindSchema`
      (`app_open|restart_screen_shown|door_chosen|set_logged|session_abandoned|session_finished`),
      `SessionDoorSchema` (`one_set|planned|plan_plus_finisher`), `SessionEventSchema` with `device`
      (1–16 chars, `web`/`lp3` in practice), `at` (epoch ms, int, non-negative), `kind`, optional
      `door`, `secondsToFirstSet` (0–86400), `setsPlanned`/`setsCompleted` (0–100) and
      `variantSuggested`; `EngagementWeekSchema` + `EngagementRollupSchema`; `EngagementEventViewSchema`.
- [x] 1.2 Rules the schema enforces: `door` only on `door_chosen`; `secondsToFirstSet` is null or an
      integer, never 0 as a stand-in for "unknown"; unknown kinds are refused.
- [x] 1.3 Export from `packages/shared/src/schemas/index.ts`; unit test the refusals.

## 2. Storage and service

- [x] 2.1 Migration `0014_engagement_events.sql` + `meta/_journal.json` entry (idx continues from 0011) + `PRAGMA user_version = 14;`. Table `engagement_events`: `id`, `device`, `at`, `kind`,
      `door`, `seconds_to_first_set`, `sets_planned`, `sets_completed`, `variant_suggested`,
      `created_at`; unique index on `(device, at, kind)`; CHECK constraints for the two enums.
- [x] 2.2 Bump `apps/api/src/db/migrations.test.ts`: applied count 12 → 13, post-migration
      `user_version` 10 → 14 (only the assertions about the fully migrated shipped folder).
- [x] 2.3 Drizzle table in `apps/api/src/db/schema.ts`.
- [x] 2.4 `apps/api/src/features/engagement/service.ts`: `recordEvent` (idempotent on the unique key,
      returns `{ recorded, duplicate }`), `recentEvents`, and a pure `rollupWeeks(events, weeks, now)`
      in `rollup.ts` implementing the week rules below.
- [x] 2.5 Week rules: a week is the local Monday `YYYY-MM-DD`; `appOpens`/`restartScreens`/
      `doorCounts` count their events; `sessionStarts` is distinct local days with a `set_logged`;
      `medianSecondsToFirstSet` is the median of non-null `secondsToFirstSet` over `set_logged`
      events (round half-up to an integer, null when none); `completionRatio` is the sum of each
      day's maximum `setsCompleted` over the sum of each day's maximum `setsPlanned`, only over days
      with `setsPlanned > 0` (null when none, rounded to 4 dp); `abandonedAfterSetOne` counts local
      days whose maximum `setsCompleted` is 1 with no `session_finished` that day.

## 3. API surface

- [x] 3.1 `apps/api/src/features/engagement/router.ts`: `record` (mutation), `rollup` (query, `weeks`
      1–26 default 8) and `recent` (query, `limit` 1–100 default 20); mount as `engagement` in
      `appRouter` (`trpc.ts`), not in `nutritionRouter`.
- [x] 3.2 `GET /trpc/engagement.rollup?weeks=8` works without tRPC's `input` encoding (a middleware
      in `app.ts` that rewrites a bare `weeks` into `input={"weeks":8}`); `?input=` keeps working.
- [x] 3.3 API tests: a replay of the same `(device, at, kind)` stores one row; the three-fixture week
      produces the acceptance numbers; the bare `?weeks=2` GET returns two weeks.

## 4. Web

- [x] 4.1 The `/workouts` logger emits `app_open` once per mount, `set_logged` on every saved set
      (with `secondsToFirstSet` on the first set only, `setsPlanned`/`setsCompleted` from the view),
      and `session_finished` when the last planned set of the day is saved. No `session_abandoned`
      from web — an unload is not a reliable signal; the rollup derives it.
- [x] 4.2 A collapsible "engagement (local)" panel on `/workouts`: the 8-week table, the last events,
      and the three doors as manual test buttons that POST `door_chosen`. Debug copy only; no
      redesign of the logger, no new colours or layout work.
- [x] 4.3 Web test (jsdom, mocked tRPC like `-workouts.sparse.test.tsx`): the three fixtures render
      the acceptance numbers, and a door button records `door_chosen` with that door.

## 5. LP3 (commit 2)

- [x] 5.1 `HealthForgeClient.recordEngagement(...)`: POST `engagement.record`, never retried.
- [x] 5.2 A tracker that emits `app_open` when the app becomes visible, `set_logged` on a saved set
      with `secondsToFirstSet` from `SystemClock.elapsedRealtime()`; if the reading is unavailable,
      post null and say so — never 0.
- [x] 5.3 Kotlin unit test for the elapsed-seconds helper (first set only, null when unset).

## 6. The doors name the door (this card)

- [x] 6.1 `/workouts` door presses are the `door_chosen` surface: one event per press with the
      offered door (`one_set` / `planned` / `plan_plus_finisher`), rollup + recent invalidated on
      success, no other kind emitted.
- [x] 6.2 `draftsFor(session, door)` prefills per door: door 01 first set row only, door 02 main
      rows, door 03 every row including the finisher; saved actuals always win; a card opened
      without a door keeps today's prefill.
- [x] 6.3 `PlannedExerciseSchema` gains optional `role: 'main' | 'finisher'`; the MCP
      `push_workout_plan` shape keeps it through dry_run and the real push; `hasFinisher` reads
      role or the `/finisher/i` name fallback; `buildDoors` offers door 03 only when the plan says
      so, with the finisher's own minutes counted.
- [x] 6.4 The debug panel is read-only: the rollup and the newest events, no manual door buttons.
- [x] 6.5 Tests: three-door order/primary and two-door no-finisher in `workoutToday.test.ts`; the
      jsdom doors record once, open the log, invalidate the rollup and prefill per door; the API
      push keeps `role` into `workouts.active`; the MCP dry_run and real push keep it.
- [x] 6.6 Spec delta: door-press, door-03, prefill and read-only-panel requirements added; the
      logger requirement's panel sentence and scenario describe the real doors.

## 7. The two risks the auto-review named (this card)

- [x] 7.1 An explicit `role: main` outvotes the `/finisher/i` name fallback: `isFinisherExercise`
      reads finisher, then main, then the name. Pinned in `workoutToday.test.ts` (a `main` row
      named "… finisher" keeps its sets in door 02).
- [x] 7.2 A missing `role` is pinned as the two-door case, not a silent plateau: a role-less
      session offers exactly doors 01 and 02, door 02's estimate and note cover every exercise,
      and a name-only finisher derives door 03 with the same split as a role-authored one.
- [x] 7.3 The derivation stays read-side: the API push invents no role (`workouts.test.ts`), the
      MCP push keeps `role` when sent and nothing when not, and `push_workout_plan`'s description
      names `role: finisher` so Coach can author one (`mcp.test.ts`).
- [x] 7.4 One `door_chosen` per session, door and local day: `lib/doorLedger.ts` holds the day's
      choices (localStorage, door names only), `startSession` consults it before mutating, and a
      re-press still opens and prefills the log. Unit-pinned in `doorLedger.test.ts`; route-pinned
      in `-workouts.engagement.test.tsx` for double click, re-press, reload and a different door.
- [x] 7.5 Spec delta: the door-press requirement gains the once-per-session/day rule and its two
      scenarios; the door-03 requirement gains the stated-main and read-side-derivation scenarios.

## Gates

- `PATH="/usr/sbin:/usr/bin:$PATH"`, `NX_DAEMON=false`
- `pnpm nx run-many --target=test --all --skip-nx-cache` (exclude `light-phone` in the sandbox; the
  Android gate runs on the host)
- `pnpm exec tsc -p apps/api --noEmit`, `pnpm exec tsc -p apps/web --noEmit`
- `pnpm biome check .`
- `pnpm exec openspec validate --all --strict`
- Commit only; no merge, no push, no deploy.

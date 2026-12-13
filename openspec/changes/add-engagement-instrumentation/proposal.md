# Proposal

## Why

The engagement layer — no streaks, a restart screen, and three doors into a session (one set, the
planned session, plan + finisher) — is a bet until we can see which door the owner actually takes.
The Explorer's evidence note (commit 5cfa0fd, `docs/research/adhd-engagement-evidence.md` §7) names
the cheapest falsifier: instrument the existing log locally, then compare variant-suggested weeks
against stable weeks. Nothing on the server records a door choice, the time to the first set, or a
session abandoned after one set, so the comparison cannot be made today.

The instrumentation is local only. No analytics SDK, no third-party endpoint, no PII: the events
land in the same SQLite file as the rest of the owner's data and are read back over tRPC.

## What Changes

- `packages/shared/src/schemas/engagement.ts`: `SessionEventSchema` (kind, optional door, seconds to
  first set, sets planned/completed, variant-suggested flag) and `EngagementRollupSchema` (one row
  per local week).
- Migration `0014_engagement_events.sql` plus an `engagement_events` table. The write is idempotent
  on `(device, at, kind)`, so a replayed POST cannot double-count.
- `engagement.record` (mutation), `engagement.rollup` (query, `weeks` 1–26, default 8) and
  `engagement.recent` (the debug panel's last events) in `apps/api/src/features/engagement`.
- `GET /trpc/engagement.rollup` answers a bare `?weeks=8` as well as tRPC's `?input=`, so a chat agent
  can read the rollup with curl. No new egress.
- The web `/workouts` logger emits the events it can observe exactly (`app_open`, `set_logged`,
  `session_finished`), and `/workouts` gains a small collapsible debug panel showing the 8-week
  rollup, the last events, and the three doors as manual test buttons.
- The LP3 client emits `app_open` and `set_logged` through the same mutation (commit 2 of this
  change); it measures seconds-to-first-set from `SystemClock.elapsedRealtime()`, which needs no
  permission.

Out of scope: the doors UI itself (design t_8fe11607 is mockups only, so `door_chosen` is emitted by
the debug panel until that UI lands), any change to what a workout logs, streaks or rewards, any
analytics SDK or external endpoint, importing the `~/Trainer` notes, and deployment.

## Capabilities

### Added Capabilities

- `engagement`: local session events, their idempotent recording, and the weekly rollup that makes
  the door comparison possible.

## Impact

- Migration 0014 (new table, nothing else touched). The applied-count assertions move 12 → 13 and
  the post-migration `user_version` 10 → 14.
- `apps/api`: one feature folder, one router mount, one small GET alias in `app.ts`.
- `apps/web`: three emissions inside the existing logger plus one read-only panel — no redesign.
- `apps/light-phone`: one client method, one tracker, two call sites, one unit test.

## Acceptance worked example

Three synthetic days in one local week:

| day                 | events                                                                                  | rollup contribution               |
| ------------------- | --------------------------------------------------------------------------------------- | --------------------------------- |
| one-set day         | `door_chosen(one_set)`, `set_logged(41 s, 1/1)`, `session_finished`                     | 1 one-set door, 41 s              |
| abandoned after one | `door_chosen(planned)`, `set_logged(95 s, 1/5)`                                         | 1 planned door, 95 s, 1 abandoned |
| full session        | `door_chosen(plan_plus_finisher)`, six `set_logged` (first at 30 s), `session_finished` | 1 finisher door, 30 s             |

That week's rollup: `doorCounts { one_set: 1, planned: 1, plan_plus_finisher: 1 }`,
`sessionStarts 3`, `medianSecondsToFirstSet 41`, `completionRatio 0.6667` (8 of 12 sets),
`abandonedAfterSetOne 1`.

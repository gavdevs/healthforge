# Tasks — add-coach-guide-surface

Card `t_9692af91`. Branch `factory/hl-mcp-coach`, based on `wt/t_a90b41c1` (the fine taxonomy and
the 51-movement library) because `get_exercise` reads the setup authority and library rows that card
seeds. Node 22: `PATH="/usr/sbin:/usr/bin:$PATH"`.

## 1. Storage

- [x] 1.1 Migration `0015_coach_surface.sql`: seven guide columns on `exercises`
      (`instructions_md`, `cues_md`, `demo_url`, `demo_source`, `demo_media`, `source`, `source_url`),
      the `if_then_plans` table with `UNIQUE(profile_id, day_of_week)` and `CHECK (day_of_week 0..6)`,
      and `coach_notes` (append-only: no updated_at, FK to `workout_logs`). No `PRAGMA user_version`.
- [x] 1.2 Journal entry `0015` (`when` after 0013/0014) and the drizzle tables in `db/schema.ts`.
- [x] 1.3 `migrations.test.ts`: applied count 13 → 15, plus a 0015 upgrade test proving the 65 library
      rows keep their ids, tags and setup, both tables appear, and the day fence is enforced by the
      database.

## 2. The authored guide

- [x] 2.1 `apps/api/src/db/seeds/exercise-guides.ts`: 51 movements, 3–4 steps each in our own words and
      2–3 cues, keyed by the library row's name.
- [x] 2.2 Every demo link is the clip the committed catalogue captured (`demoSource: 'harambe_site'`,
      `demoMedia: 'linked'`), with the six multi-card movements' aliases noted in place.
- [x] 2.3 Plate movements carry the safety line verbatim; the two bodyweight movements do not.
- [x] 2.4 `applyExerciseGuides(db)` fills the columns idempotently and throws when a guide has no
      library row; called once at boot in `src/index.ts`.
- [x] 2.5 `exercise-guides.test.ts`: coverage (51/51), shape, catalogue drift on every URL, the plate
      safety line, an idempotent fill (51 then 0), and the missing-row refusal.

## 3. Services and reads

- [x] 3.1 `getExerciseDetail(db, {exerciseId|name})` in `features/exercises/service.ts`: the row view,
      the guide with its `gaps`, and the last performance from the newest log that names the movement
      (verbatim sets, `banded` flag). Unknown identity is a `NOT_FOUND`.
- [x] 3.2 `features/coach/service.ts`: `ifThenPlan`, `setIfThenPlan` (upsert per day, `clear`, returns
      `replaced`/`cleared`), `appendCoachNote`, `coachNoteList`.
- [x] 3.3 tRPC reads: `exercises.get` and a read-only `coach` router (`ifThen`, `notes`) mounted on
      `appRouter` only.
- [x] 3.4 Tests: `features/exercises/service.test.ts` (guide completeness, honest gaps, last
      performance, refusals) and `features/coach/service.test.ts` (one row per day, reversibility,
      append-only with a byte-identical log row, date/log disagreement refused).

## 4. MCP surface

- [x] 4.1 `get_exercise`, `set_if_then_plan`, `coach_note` registered in `mcp/server.ts` with a shared
      `requireWriteConfirmation` fence; both writes declare `confirm` in the schema.
- [x] 4.2 `TOOL_CONTRACTS` rows (read / write+confirm / write+confirm) and the matching
      `docs/mcp-write-contract.md` rows plus a narrative section.
- [x] 4.3 `V1_TOOLS` and the approval assertion in `mcp.test.ts` updated (confirm is declared by the
      completion pair and the coach's two writes); three live tool tests added.
- [x] 4.4 `scripts/verify-mcp.sh`: 29 base tools / 31 with the bridge, and live checks for all three
      tools including both confirm refusals and the reversibility round trip.

## Gates

- [x] `pnpm exec vitest run` in `apps/api`, `apps/web`, `packages/shared` — green.
- [x] `pnpm exec tsc -p apps/api --noEmit` and `-p apps/web --noEmit` — clean.
- [x] `pnpm biome check .` — 0 errors (pre-existing warnings only).
- [x] `node_modules/.bin/openspec validate add-coach-guide-surface --strict` — passes.
- [x] `scripts/verify-mcp.sh` against a scratch instance — all checks pass.
- [x] Commit on `factory/hl-mcp-coach`; no merge, no push.

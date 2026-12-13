# add-coach-guide-surface

Status: draft — card `t_9692af91`, plan `docs/design/helios` §4A and Phase 7.2.

## Why

Coach can already read the library (`list_exercises`) and push a plan, but it cannot answer the
question the owner actually asks — _how do I do a Z Press_ — and it has no way to run the if-then
ritual the adherence evidence supports, or to leave a note beside a session it just read.

Three concrete gaps, measured on this branch (`5b83949`):

- `exercises` carries name, setup authority, fine tags and equipment, and no how-to at all: no
  instructions, no cues, no demo link. `list_exercises` returns the row's anatomy, not its teaching.
- There is no weekly if-then surface. The plan is a structured block and a rationale; the intention
  ("if Tuesday after work → Push") lives nowhere the Today surface or Coach can read back.
- `workout_logs.notes` is one free-text column written by the logger. Coach has no append-only place
  to record an observation about a session, so the only way to add context is to rewrite the log —
  which the per-set work and the snapshot rule both forbid.

## What Changes

- **`get_exercise`** (read): one library row plus the authored how-to (`instructionsMd` as a numbered
  markdown list, `cuesMd` as bullets), the demo link with its provenance (`demoUrl`, `demoSource`,
  `demoMedia`), and the movement's last logged performance with its stored sets verbatim. Fields the
  row does not carry come back `null` and are named in `guide.gaps` — never invented.
- **The authored how-to for the 51 Harambe movements** — `apps/api/src/db/seeds/exercise-guides.ts`,
  applied at boot. Written fresh from the movement's mechanics; no vendor prose copied. Every demo
  link is the clip the committed catalogue captured, pinned by a drift test. Plate movements carry
  the safety line verbatim: _never step off the plate while bands are under tension_.
- **`set_if_then_plan`** (write, `confirm`): one row per training day, keyed by (profile, day), so a
  re-set replaces the day instead of stacking a second intention. `clear` removes a day. The response
  carries the rows it replaced and cleared — that is the undo.
- **`coach_note`** (write, `confirm`): append-only. A note about a session borrows that log's date and
  title and leaves the log row byte-identical; a repeat adds a second note. There is no update or
  delete path on either surface.
- **Schema**: migration `0015_coach_surface.sql` — seven guide columns on `exercises`, the
  `if_then_plans` table (unique per day, CHECK 0–6) and the `coach_notes` table. Additive only; no
  `PRAGMA user_version` (that marker belongs to the 0010 backfill generation).
- **Reads for the web**: `exercises.get` and a read-only `coach` router (`ifThen`, `notes`). Writes
  stay on MCP: the confirmation is a chat act, not a web form.
- **Contract**: `TOOL_CONTRACTS`, `docs/mcp-write-contract.md`, `V1_TOOLS` and `scripts/verify-mcp.sh`
  move to 29 base tools / 31 with the mealforge bridge; `verify-mcp.sh` exercises all three live.

## Out of scope

- The Today surface rendering the if-then rows (the web card owns it; this change only serves the read).
- `adjust_plan_session`, `workouts.exerciseHistory`, `health.effort` — separate cards in the plan.
- Any merge into `main`, any push, any deployment.

## Impact

- Migration: one additive file plus a journal entry; `migrations.test.ts` counts move 13 → 15 and a
  0015 upgrade test proves the library rows keep their ids, tags and setup.
- Surface: +3 tools on every full-profile instance. The nutrition profile mounts no MCP endpoint, so
  nothing changes there.
- Merge order: this branch is based on `wt/t_a90b41c1` (the fine taxonomy and the 51-movement library)
  because `get_exercise` reads the setup authority and the library rows that card seeds. The
  `mcp-coach-surface` delta here states 29 tools; `add-per-set-band-capture` states 18 from a base of
  16 — merge prep must reconcile both to the merged `V1_TOOLS` (31 once those two tools land here).

## Acceptance, worked example

`get_exercise {name: "Z Press"}` returns `setup: "singled"`, the shoulders families, four numbered
steps ending in the plate safety line, `- Bar finishes over the ears` among the cues, the catalogue
clip, and `lastPerformance: null` until a session is logged. `set_if_then_plan` without `confirm`
returns `isError` and writes nothing; with `confirm: true` it writes Tuesday, and a second call for
Tuesday returns the replaced row and still one row for Tuesday. `coach_note {workoutLogId, note,
confirm: true}` returns a note whose date and title come from the log, and `SELECT * FROM workout_logs`
is identical before and after.

# Tasks: add-p3-workouts

P3 — verified by execution against the card's six acceptance criteria; each
box records the check that ran. AC numbers refer to the board card
`t_35f8cd5f`.

## 1. OpenSpec housekeeping

- [x] Archive `add-p2-coach-engine` (spec promotion: mcp-coach-surface, nutrition-plans,
      weekly-engine; purposes filled) — `openspec archive` moved it to
      `changes/archive/2026-11-29-add-p2-coach-engine/`, promoted 13 requirements into
      `openspec/specs/`, and the three promoted specs gained real Purpose sections;
      `openspec list` shows only the active P3 change
- [x] Create the `add-p3-workouts` change (proposal, design decisions, workout-tracking delta,
      mcp-coach-surface MODIFIED deltas) — strict validation initially refused three >500-char
      requirement texts; trimmed (detail moved to scenarios) and
      `openspec validate --all --strict` went green: 8 passed / 0 failed

## 2. Shared schemas + pure math (packages/shared)

- [x] `schemas/workouts.ts`: `PushWorkoutPlanSchema` (weeks → sessions → exercises with
      sets/repTarget/loadScheme-or-rpeTarget/notes, dayOffset 0–6, startDate anchor) +
      `LogWorkoutSessionSchema` (actual sets {reps, kg, rpe}, planned-session ref all-three-or-none
      refinement) — schema unit tests for bounds, bad dates, half-specified refs (17 new
      shared tests total)
- [x] `utils/workouts.ts`: sessionDate (startDate + weekIndex×7 + dayOffset), planWeekIndex
      (null before start/after expiry), Epley e1RM, tonnage, bestSetByEpley/bestSetByReps,
      completionPct, flattenWeek, weekCompletion — unit tests re-derive the hand-check
      arithmetic (65×10 → 86.67; bench sets 60/62.5/65 at 10/8/6 reps → e1RMs 80.0/79.17/78.0
      with the 60×10 set winning; 2-of-4 → 50%)

## 3. Schema + migration

- [x] Migration 0004 (drizzle-kit generated, hand-extended): `workout_plans` with the one-active
      partial unique index, `workout_logs` (date index + unique key on plan/week/session for the
      upsert), `exercises` seeded with the 14-exercise starter set,
      `PRAGMA user_version = 4`
- [x] Migration test updated: 5 migrations, marker 4, all three tables, 14 seeded exercises
      pinned, both UNIQUE constraints proven at the raw-SQL level (second active insert throws;
      duplicate planned-session log throws)

## 4. Services + tRPC

- [x] Workouts service: push (sync better-sqlite3 tx: archive + insert), active view (current
      week dated + done flags + attached fulfilling logs), complete (explicit error on repeat),
      log upsert keyed on the planned session (unknown exerciseId / nonexistent session are
      explicit errors), stats (id→name→other muscle-group resolution, tonnage per group, e1RM
      series with the bodyweight reps fallback), workoutsSummaryBlock for the summary
- [x] Weekly summary gains the service-level `workouts` block; engine diff audited empty
      (`git diff` on engine.ts/engine.test.ts/trendWeight.ts = zero lines) and the live seeded
      summary returned expenditure 2500 / raw 2060.4396 → 2100 byte-identical to the P2
      hand-check with workout data present
- [x] tRPC `workouts` router (active, log, stats, logs, push, complete) registered;
      `src/workouts.test.ts` (6 tests): lifecycle + completion tracking, upsert re-log (row
      count stays 1), nonexistent-session refusal, the stats hand-check (chest 2400/triceps
      3360/shoulders 3720/quads 7920/glutes 10800; bench e1RM 80, squat 120, pull-up null), the
      summary block at 50%, no-plan honesty

## 5. MCP

- [x] `push_workout_plan`, `get_active_workout_plan`, `complete_workout_plan` wrapping the same
      services; 16-tool `tools/list` surface pinned exactly by test; server version 0.3.0
- [x] Instructions block extended (both pushes named in IDEMPOTENCY, workout completion in
      REVIEW) — 1,442 chars < 2,000, budget + content unit-tested
- [x] MCP integration tests: the workout rails (push A → dated sessions with today flagged →
      push B archives A → one active in the raw table → unknown exerciseId refusal →
      dayOffset-7 refusal → complete → repeat-complete error) and `get_weekly_summary`
      carrying the workouts block against seeded logs (2 of 4 → 50%)

## 6. Web

- [x] Workouts page: plan header (name · week x of y · done/planned %), rationale card,
      current-week session cards (today highlight, ✓ done / missed / upcoming marks, logged
      set summary), guided set-group log (targets displayed per exercise, reps/kg/RPE inputs
      prefilled from the plan, minutes + notes, empty rows dropped) — live-verified
- [x] History: volume-per-muscle-group bar chart + per-exercise e1RM line chart (Recharts,
      exercise picker, bodyweight fallback list), recent-sessions list — live-verified against
      the seeded hand-check
- [x] Check-in page gains the Workouts card (completion %, done/planned, note) — live-verified
      showing 50% / 2/4 identical to the MCP payload, then 75% / 3/4 after web-logging the
      third session
- [x] Nav entry + dumbbell icon (6 pages, nav test updated); routeTree regenerated by the build

## 7. Scripts + skill

- [x] `scripts/verify-mcp.sh`: 16-tool list + a workout lifecycle section (push → active read
      with today's dated session → second push archives → complete → none active) + the
      summary's workouts block — exit 0 live against a cold boot
- [x] `scripts/mcp-push-workout-plan.ts`: scripted SDK client over streamable HTTP pushing a
      two-week block A then B (AC1) — live run: block 3 active → block 4 active with 3
      archived, today's Push day dated, instructions 1,442 chars checked for the workout
      semantics
- [x] `scripts/seed-synthetic-workouts.ts`: 3-week block, weeks 1–2 fully logged + week 3
      half-logged (10 sessions), printing the hand-check table — seeded live, re-runs clear
      the workout tables first
- [x] `skills/health-coaching/SKILL.md`: the workout-block push workflow (get_active first →
      propose weeks/sessions/exercises with sets/rep targets/load-or-RPE/notes → push on
      confirmation → the web owns set logging, completion lands in the Sunday review) + the
      kg note; README's verify + skill sections updated

## 8. Verification (the card's ACs)

- [x] AC1 — **scripted MCP push of a two-week plan; one active enforced; the web shows this
      week's sessions.** `mcp-push-workout-plan.ts` over streamable HTTP: push A (two weeks,
      3 sessions/week) → block 3 active, get_active dates the week (11/29 Push today, 12/01
      Pull, 12/03 Leg), push B → block 4 active with A(3) archived — raw table: exactly one
      active row. Browser: "Scripted block B · week 1 of 2 · 0/1 sessions (0%)" with the three
      sessions rendered, today's Push day flagged TODAY/missed.
- [x] AC2 — **a full session logs from the web; every set-group captured; the completion mark
      persists; the log round-trips through workout_logs.** Browser filled all 10 set-groups
      (bench 4×10@60 RPE 8/8/8.5/8.5, OHP 3×8@40, lateral 3×15@8 RPE 9) + 55 min + notes →
      "log this session" → header 1/1 (100%), ✓ DONE with the sets listed; reload persisted
      identically. sqlite3 readback: one workout_logs row, plan_id 4, week 0, session 0,
      exercises JSON carrying every set {reps, kg, rpe}. Bonus live checks: re-logging the
      seeded Pull day corrected 150→152.5 kg in place (row count unchanged, 11 rows/11
      distinct sessions).
- [x] AC3 — **seeded synthetic history renders; both charts correct against the hand-check.**
      `seed-synthetic-workouts.ts` printed the table; the stats payload matched every value
      exactly: glutes 34225 · back 20685 · hamstrings 18285 · quads 15940 · biceps 13800 ·
      shoulders 11460 · triceps 10380 · chest 7500 · core 7300 (descending bar order verified in
      the browser); bench e1RM series 80.0 → 83.3 → 86.7 (best 86.7, heaviest 65 — the chart's
      3 dots rise left-to-right, readout "86.7kg best e1RM / 65kg heaviest set"), deadlift
      163.3 → 169.2 → 175.0, pull-up bodyweight (no e1RM, 8 reps shown).
- [x] AC4 — **get_weekly_summary against the seeded week reports workout completion % consistent
      with the logs.** Over MCP: `workouts {P3 verify block, weekIndex 2, sessionsPlanned 4,
      sessionsDone 2, completionPct 50, note "2 of 4 sessions done in week 3 of 3 — 50%"}` with
      the engine numbers byte-identical to the P2 hand-check (expenditure 2500, completeness 1,
      raw 2060.4396 → 2100, 7 adherence rows, trend 80, rate 0). The Check-in page rendered the
      identical 50% / 2/4. After web-logging the third session both surfaces reported 3/4 = 75%.
- [x] AC5 — **gates green, tree clean, no stray servers.** `nx run-many -t test build
      --skip-nx-cache`: shared 63, api 72 + 2 live-skipped, web 10, build 3/3;
      `pnpm lint` exit 0 (0 errors, 70 warnings — the pre-existing class plus 6 warning-level
      `!` assertions in the new tests matching repo style); `verify-mcp.sh` exit 0 live (34
      checks, 16-tool list + workout rails) on the final code state; `openspec validate --all
      --strict` 8/8. Both dev boots torn down by session kill; ports 3000/5173/8091 verified
      free, no stray tsx/vite processes; scratch DBs under the forge scratch dir.
- [x] AC6 — **non-goals honored.** Engine diff audited empty (intake+weight only — the live
      summary proved byte-identical engine output with workout data present); the only
      non-goal term matches in changed files are pre-existing P1/P2 texts (the foods barcode
      column, the "water/fasting arrive P6" comment, the instructions-block photos refusal);
      no photo/fasting/water/camera/LP3/auto-pilot/publishing surface anywhere in the P3
      additions; the MCP surface grew by exactly the three workout lifecycle tools.

## Non-goals honored

No progress photos (P4), no mealforge bridge (P5), no fasting/water trackers (P6), no
camera/barcode scanning, no LP3 app, no auto-pilot mode, no engine changes (diff audited
empty; workouts never feed energy math — verified byte-identical engine output live), no
GitHub publishing, no coach-profile file edits (the skill + README snippet ship in-repo).

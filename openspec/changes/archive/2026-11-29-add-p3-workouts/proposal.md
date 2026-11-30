# Proposal: add-p3-workouts

## Why

HealthForge P2 (reviewed, approved, archived) closed the nutrition half of the coach loop. Master
spec §9 defines P3 — _Workouts_ — and §3.2 FR-10 as the other half: Coach pushes a structured
workout plan over MCP, the web renders today's/this week's sessions as a guided log
(set-groups with actual reps/weight/RPE), completion marks feed the weekly summary, and history
shows volume-per-muscle-group and rep-max charts per exercise. Done when _"a full session logs
from the PWA and completion % lands in the next weekly summary."_

## What Changes

- **Workout plan lifecycle (FR-10):** a `workout_plans` table (name, status, `weeks` JSON —
  sessions → exercises with set count, rep targets, load-scheme-or-RPE, progression notes —
  rationale verbatim, pushedBy, and a `startDate` the week grid anchors to), with the mealforge
  one-active partial unique index; a push archives the prior active plan in the same
  transaction. Sessions position themselves by `dayOffset` (0–6 within their week), so every
  session computes to a real calendar date.
- **MCP tools (spec §6):** `push_workout_plan`, `get_active_workout_plan`,
  `complete_workout_plan` — the same service functions the tRPC routes call. The initialize
  instructions block gains the workout push idempotency semantics (push archives the prior
  active plan — confirm first) in the same voice, still under the 2,000-char budget.
- **Guided session logging (web):** a Workouts page showing the active plan, the current plan
  week's sessions with done marks, and today's session expandable into a set-group log — planned
  targets displayed per set-group, actual reps/weight(kg)/RPE captured per set, optional
  duration and notes. Re-logging a planned session replaces its log (retry-safe upsert keyed on
  plan + week + session). The log round-trips through `workout_logs` (date, planId, session
  indices, sessionTitle, exercises JSON with actual sets, durationMin, notes).
- **Exercise library:** an `exercises` table (name, muscleGroups, equipment) seeded in the
  migration with a 14-exercise starter set; plan/log rows reference it by optional `exerciseId`,
  and stats resolve muscle groups by id first, then name, else an `other` bucket.
- **History views (Recharts):** volume-per-muscle-group bar chart (tonnage = Σ reps × kg, a
  set's volume counting for every muscle group its exercise lists) and a per-exercise rep-max
  line chart (Epley e1RM `kg × (1 + reps/30)`, kg > 0 only), both against a hand-checkable
  seeded history.
- **Weekly summary integration:** `get_weekly_summary` (and the Check-in page) gain a
  service-level `workouts` block — sessions done vs planned in the plan week containing today,
  with completion %. The engine itself is untouched (P3 non-goal: workouts do NOT feed energy
  math).
- **Coach skill:** `skills/health-coaching/SKILL.md` extends with the workout-plan push workflow
  (propose the block in chat → push on confirmation → completion lands in the Sunday review).

## Impact

- **Specs:** adds the `workout-tracking` capability; modifies `mcp-coach-surface` (tool surface
  v1 → 16 tools, instructions block, one-summary-two-surfaces). `nutrition-plans` and
  `weekly-engine` specs are untouched — the engine stays intake+weight only.
- **Code:** migration 0004 (`workout_plans`, `workout_logs`, `exercises` + starter seed,
  user_version 4); `packages/shared/src/{schemas,utils}/workouts*`; apps/api
  `features/workouts/{service,router}.ts`; weekly summary assembly; MCP server v1 → 0.3.0 with
  the three tools; `apps/web/src/routes/workouts.tsx` + nav + Check-in card; scripts
  (`verify-mcp.sh` extended, `mcp-push-workout-plan.ts`, `seed-synthetic-workouts.ts`).
- **Out of scope (P4+ non-goals):** progress photos, the mealforge bridge, fasting/water
  trackers, camera/barcode scanning, the LP3 app, auto-pilot mode, engine changes, GitHub
  publishing, and workout-burn feeding the energy math.

## Verification stance

Cold boot against scratch DBs → `scripts/verify-mcp.sh` (extended 16-tool list + workout
lifecycle) green; `scripts/mcp-push-workout-plan.ts` (real SDK client over streamable HTTP)
pushes a two-week plan and proves one-active + archive-in-history; the web shows this week's
sessions and a full session logs from the browser with every set-group captured and the
completion mark persisting across reload; `scripts/seed-synthetic-workouts.ts` seeds three
weeks of logs with the hand-check table printed, and the volume/e1RM charts and the summary's
completion % are checked against it. Gates: `pnpm test` + `pnpm lint` (no cache), build, verify,
openspec strict — all green, tree clean, no stray servers after teardown.

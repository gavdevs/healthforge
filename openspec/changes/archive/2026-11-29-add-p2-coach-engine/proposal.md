# Proposal: add-p2-coach-engine

## Why

HealthForge P1 (verified complete, archived) is a usable personal tracker with zero bot
involvement — the MCP surface stayed P0's `get_app_info` placeholder. Master spec §9 defines P2 —
_"Coach enters"_ — as the MCP tool surface v1, the deterministic weekly engine, the nutrition plan
lifecycle, and the repo-shipped coach skill, done when _"the Sunday review runs end-to-end off real
data — summary read, plan pushed, dashboard shows it."_

## What Changes

- **MCP tool surface v1 (spec §6):** `push_nutrition_plan`, `get_active_nutrition_plan`,
  `get_nutrition_plans`, `complete_nutrition_plan`, `get_weekly_summary`, `get_day_status` (nudge
  codes `low_intake_today` / `stale_weight_log` with severities), `get_next_best_action`
  (onboarding), `get_weight_trend`, `log_weight`, `search_foods` (local + live merge),
  `get_food`, `log_food` (cached food, select-then-log for live results, or quick entry), plus
  the kept `get_app_info`. The MCP route gains the food-API clients so search mirrors tRPC.
- **Initialize instructions block (Almanac-audit craft, §6):** a plain-text block under 2,000
  chars (unit-tested budget) teaching the client the date/timezone conventions (trust the
  server's `today`/`nowLocal`, never compute dates locally), the idempotency list
  (`log_weight` retry-safe, `log_food` NOT, `push_nutrition_plan` confirm-then-push), and the
  refusal boundaries (never invent kcal, never edit history without confirmation, no medical
  advice, photos unreachable by design).
- **The engine (spec §7, pure functions in `packages/shared`):** expenditure estimate
  `meanDailyIntake − (ΔtrendWeight × tissueEnergyDensity) / windowDays` with the fat/lean blend
  curve (fat 7,700 / lean 1,000 kcal/kg; slow loss → fattier); suggested targets
  `expenditure + rateGoal × goalTissueEnergy / 7` with hold-protein and the remaining kcal split
  by the active plan's carb:fat energy ratio; guardrails — ±300 kcal/day change cap, hard
  calorie floor, 80% completeness gate (under-logged week ⇒ explicit "insufficient data", no
  number), 1%/week rate ceiling flag, adherence-neutrality by construction, implausible-day rule
  (a sub-500-kcal day counts as not-logged), and time-off windows excluded from averages and
  flagged. All constants are `settings`-level tunables (spec §10.3 defaults) exposed over tRPC.
- **Nutrition plan lifecycle (FR-8):** `nutrition_plans` table with the mealforge-style
  one-active partial unique index; weekly targets + per-day overrides + rationale + pushedBy +
  rate goal stored; a push archives the prior active plan in one transaction and history is
  preserved with a per-day planned-vs-actual adherence overlay. The diary's day view measures
  against the active plan's targets (settings-level goals become the fallback).
- **Weekly summary surface (FR-9):** one assembly (tRPC `weekly.summary` and the MCP
  `get_weekly_summary` call the same service): 7-day adherence, weight trend + rate, expenditure
  with confidence (completeness, span, blend), suggested targets with flags, time-off exclusions
  — only components that exist (water/fasting roll-ups are P6). The web gains a Check-in page
  rendering the same numbers plus a time-off window manager, and a real Plans page (active card,
  history with the adherence overlay, complete action).
- **Coach wiring — app side only:** `skills/health-coaching/SKILL.md` in-repo (modeled on
  mealforge's meal-planning skill: intake → mid-week nudges → Sunday review → two-step push →
  adjust, with the refusal boundaries) and a README section with the exact `mcp_servers:`
  snippet for the coach profile. No file under any Hermes profile is touched — profile wiring is
  an owner step after review.

## Impact

- **Specs:** adds `nutrition-plans`, `weekly-engine`, `mcp-coach-surface` deltas; the promoted
  P1 specs (`foundation`, `food-diary`, `food-search`, `weight-trend`) are untouched. Both
  completed prior changes are archived.
- **Code:** migration 0003 (`nutrition_plans`, `time_off_windows`, user_version 3);
  `packages/shared/src/{schemas,utils}/engine*`; `apps/api/src/features/{plans,weekly,timeoff}`;
  settings gains engine-config accessors; `apps/api/src/mcp/server.ts` rewritten to v1;
  `apps/web/src/routes/{checkin,plans}.tsx` + nav/diary plan-aware goals.
- **Out of scope (P3+ non-goals):** workout plans/logging, progress photos, the mealforge
  bridge, fasting/water trackers and their roll-ups (P6), camera/barcode scanning, the LP3 app,
  auto-pilot engine mode, GitHub publishing, and any coach-profile file edits.

## Verification stance

Cold boot against a scratch DB → extended `scripts/verify-mcp.sh` passes (initialize with the
instructions block, full tools/list, the coach-loop round trips, one-active enforcement, the
completeness gate refusing an under-logged week). Engine property tests (fast-check):
monotonicity, each guardrail clamp flagging, the completeness gate, adherence-neutrality,
time-off exclusion, plus a fully hand-arithmetic'd worked example in test comments (P1's
pattern). `get_weekly_summary` against a seeded synthetic week matches the hand-checked
expectation, and the dashboard Check-in view renders the same numbers. AC2's scripted MCP client
(`scripts/mcp-push-plan.ts`, real SDK client over streamable HTTP) pushes a plan and proves
archive-in-history + one-active. Gates: `pnpm test` + `pnpm lint`, build, verify-mcp, openspec
strict — all green, tree clean, no stray servers after teardown.

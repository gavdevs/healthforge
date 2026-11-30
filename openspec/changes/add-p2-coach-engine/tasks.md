# Tasks: add-p2-coach-engine

P2 — verified by execution against the card's six acceptance criteria; each
box records the check that ran. AC numbers refer to the board card
`t_f9bbcc5a`.

## 1. Shared engine (packages/shared)

- [x] Engine pure functions (`utils/engine.ts`): tissue blend (fat 7,700 / lean 1,000, slow loss
      fattier), expenditure estimate (span-anchored Δtrend divisor), suggested targets
      (rateGoal term, hold-protein, C:F split), guardrails (±300 cap, calorie floor, 80%
      completeness gate, 1%/week rate ceiling, adherence-neutral by construction), time-off
      exclusion, per-day plan target resolution
- [x] Zod schemas: `EngineConfigSchema` (every constant tunable, defaults per spec §10.3),
      `PushNutritionPlanSchema` (per-day overrides validated inside the plan week),
      `TimeOffWindowSchema`
- [x] Property tests (fast-check): monotonicity, each guardrail clamp flagging, completeness-gate
      boundary + property, adherence-neutrality, time-off exclusion, blend bounds — plus the
      fully hand-arithmetic'd worked example in test comments (46 shared tests, 24 new)

## 2. Schema + migration

- [x] Migration 0003: `nutrition_plans` with the one-active partial unique index +
      `time_off_windows`, `PRAGMA user_version = 3`
- [x] Migration test updated: 4 migrations, marker 3, both new tables present (the empty-final-
      breakpoint trap from the first generate attempt fixed by hand)

## 3. Services + tRPC

- [x] Plans service: push (one better-sqlite3 sync transaction: archive + insert — async
      transaction callbacks throw on this driver, caught by probe), active/list (with per-day
      adherence overlay), complete (explicit error on repeat), per-day override resolution
- [x] Weekly service: summary assembly (intake slices, trend slice reaching one day back,
      time-off, active plan), day status with nudge codes + severities, next-best-action
      onboarding
- [x] Time-off CRUD; settings gains engine-config get/set (tunables, not claims)
- [x] Diary day view measures against the active plan's targets (goalSource/planName)
- [x] tRPC integration tests (`src/coach.test.ts`, 7 tests): lifecycle + one-active, per-day
      overrides, plan-aware diary goals, time-off exclusion through the summary, engine tunables
      affecting the floor guardrail, dayStatus/nextBestAction mirrors

## 4. MCP v1

- [x] 13-tool surface with handlers wrapping the same services; log_food's three modes with the
      explicit-quantity refusal; isError text results (the SDK's CallToolResult needs an index
      signature — ToolResult is a type with one)
- [x] Initialize instructions block <2,000 chars (1,359): date/timezone conventions, idempotency
      list, refusal boundaries — budget + content unit-tested
- [x] MCP integration tests (11 tests): exact tools/list surface, instructions budget,
      log_weight idempotency, nudges on a fresh install, local-only search (zero network), the
      Sunday-loop script (seeded week → hand-checked summary → push → one active → archive in
      history → complete), per-day validation refusal

## 5. Web

- [x] Check-in page: adherence table, weight trend + rate, expenditure + confidence, suggested
      targets (or the insufficient-data notice) + the engine's full flag union, time-off
      manager — live-verified rendering the hand-checked numbers (a first render dropped the
      summary-level flags when a suggestion existed; fixed to the engine's union list and
      re-verified in the browser)
- [x] Plans page: active card with rationale, history with the adherence overlay, complete
      — live-verified (active card, 5 completed plans preserved, overlay rows with Δ)
- [x] Nav gains Check-in (5 pages, nav test updated); the diary's goal bar names the plan when
      it covers the day — live-verified ("plan: Cut week 1 · tap for fallback goals", 2500 of
      2400 kcal)

## 6. Coach wiring (app side only)

- [x] `skills/health-coaching/SKILL.md` shipped in-repo: intake → nudges → Sunday review →
      two-step push → adjust, refusal boundaries
- [x] README: P2 status, the exact `mcp_servers:` snippet, skill pointer, verify-mcp's write
      warning — zero files under any Hermes profile touched (diff audited: repo files only)

## 7. Scripts

- [x] Extended `verify-mcp.sh`: initialize + instructions budget, full tools/list, coach-loop
      round trips, one-active enforcement, the completeness gate refusing an under-logged week —
      30 checks green on a fresh cold boot (twice: initial + final state)
- [x] `seed-synthetic-week.ts`: deterministic synthetic week + the "Cut week 1" plan —
      seeded live, re-runs clear the window first
- [x] `mcp-push-plan.ts`: scripted SDK client (streamable HTTP via createRequire-resolved
      SDK — root scripts can't bare-import it) proving AC2 end to end, twice

## 8. OpenSpec housekeeping

- [x] `add-healthforge-foundation` + `add-p1-tracker-core` archived (spec deltas promoted,
      real Purpose sections written for all four capabilities — strict validation required it)
- [x] This change validates strict; `openspec validate --all --strict` green: 5 passed / 0
      failed

## 9. Verification evidence (card acceptance criteria)

- AC1 — **cold boot → extended verify-mcp passes.** Fresh scratch DB, api :3000 (Node
  v22.23.3): 30 checks green — initialize (serverInfo healthforge v0.2.0, instructions 1,359
  chars < 2,000, unit-tested budget + content), tools/list asserting all 13 v1 tools,
  log_weight 79.9 upsert → get_weight_trend reads it, search_foods live:false zero-network,
  log_food quick 500 → get_day_status totals + codes, next-best-action, push A → active →
  push B (archivedPlanId = A) → history 2 plans exactly one active, get_weekly_summary
  under-logged → `reason: insufficient_data` + null targets, complete → no active.
- AC2 — **scripted MCP client pushes a plan → one active enforced → dashboard shows it.**
  `scripts/mcp-push-plan.ts` (real @modelcontextprotocol/sdk Client over streamable HTTP,
  initialize handshake via connect(), instructions read off the client): push A → push B → B
  active, A archived; get_active confirms B; history exactly one active with A completed.
  Browser (Vite dev :5173): the diary renders `plan: Scripted cut B · tap for fallback goals`,
  `500 of 2500 kcal`, P 0/160 C 0/210 F 0/75 — the pushed targets, after refresh. The Plans
  page showed B active + full history.
- AC3 — **engine property tests all green.** `packages/shared` 46/46: monotonicity (raising any
  logged day with flat weight strictly raises expenditure; flat weight ⇒ exact mean),
  guardrail clamps (cap 3000→2300, floor 900→1500, ceiling 1.5 kg/wk at 80 kg = 1.875% flags
  while still computing; cap-then-floor stacking flags both), completeness gate (property over
  0–11 logged days suppressed; boundary 12/14 passes, 11/14 suppressed; sub-500-kcal days count
  as unlogged), adherence-neutrality (under/on/over weeks rank 1500 < 2000 < 3000 — over-eating
  raises next week, never lowers), time-off exclusion (a 9,000-kcal vacation day leaves the
  mean exactly 2500 over 13 eligible days, flagged with the label), plus the worked example:
  density 86,700/13 = 6,669.23 → expenditure 2,785.824; goal density 80,000/13 → raw
  2,346.2637; protein held 150; carbs (800/1430)·1746.26/4 = 244.2327; fat (630/1430)·1746.26/9
  = 85.4814 — all asserted to 3–4 decimals against the hand arithmetic in the comments, plus a
  closed-form-independent ramp cross-check (1e-9).
- AC4 — **seeded synthetic week matches the hand-check; the dashboard renders the same
  numbers.** `scripts/seed-synthetic-week.ts` on the live instance, then
  `get_weekly_summary` over MCP: window 2026-11-16→29, trend 80.0, rate 0, expenditure 2500
  (mean 2500, 14/14 complete), suggestion raw 2,060.4396 → cap → 2,100 kcal · P 150 ·
  C 209.7902 · F 73.4266, flags [adjustment_cap_applied], adherence 7×(2400 planned, 2500
  actual, Δ +100) — identical to the hand-check. The Check-in page rendered exactly: 2500
  kcal/day · 100% (14/14) · trend 80 · 0 kg/week · suggested 2100/150/210/73 · raw 2060 ·
  the cap flag with its detail; adding a "Road trip" window through the UI marked 11/28
  "· off" and surfaced `time_off_excluded — 1 window day(s) excluded…`.
- AC5 — **gates green, tree clean, no stray servers.** `pnpm nx run-many -t test
  --skip-nx-cache` 3/3 (shared 46, api 63 + 2 live-skipped, web 10), `pnpm lint` exit 0 (64
  warnings, the pre-existing class; zero errors), `nx build` 2/2, `verify-mcp.sh` exit 0
  (30 checks) on the final code state, `openspec validate --all --strict` 5/5. Teardown: api
  :3000 and Vite :5173 killed, both ports verified free, scratch DB removed, the untouched
  gitignored dev DB left alone.
- AC6 — **no coach-profile edits; skill + snippet in-repo.** `git status` shows only
  repo files; `skills/health-coaching/SKILL.md` + the README `mcp_servers:` snippet +
  skill pointer shipped; nothing under `~/.hermes/profiles/` touched by this change.

## Non-goals honored

No workout plans or logging (verify-mcp's tool list contains none), no progress photos (no
MCP tool can touch them — they don't exist yet), no mealforge bridge, no fasting/water
trackers or roll-ups (P6), no camera/barcode scanning, no LP3 app, no auto-pilot engine mode,
no GitHub publishing.

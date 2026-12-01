# Proposal: add-p16-plan-meal-structure

**Status: owner-approved 2026-12-02 — D-v2-3** (`docs/v2-decisions-2026-12-02.md`):
the "middle" plan richness — named meal slots with their own targets, items
optional, per-day shape, and an explicit accept/decline at check-in. The
richness comes from structure, not prose (the research's Q5: Carbon proves
the lean loop works; RP proves rich-but-brittle; the middle kills the "empty
macro card" without inheriting RP's rigidity). Shopping lists, prep steps and
recipes stay mealforge's — only the logging/preview layer are ours.

## Why

Today's plan is a day-shaped macro card: kcal/P/C/F targets, optional per-day
overrides, a rationale. What it can't express: "protein-forward breakfast ~
500 kcal", "carbs around the 17:30 session", or "log Wednesday's dinner as
planned, in one tap, from things I have". Those are structural fields, and
the research (§6 S12, N5) shows the cheapest richness affordances are slot
targets + one-tap logging of saved meals — plus the single highest-leverage
field: a review step with explicit accept/decline (S11, MacroFactor's
decline-able check-in).

## What Changes

- **`meals[]` on the plan (optional).** A plan MAY carry named meal slots —
  `name` (breakfast/lunch/dinner/snack or custom), optional per-slot targets
  (kcal and/or any macro), and optional `items`: cached foods or mapped
  recipes with grams. Slot targets are hints that roll into (never replace)
  the day's plan targets. A plan without slots behaves exactly as today.
- **One-tap slot logging.** The diary and the day view render each planned
  slot with its items; one tap logs the whole slot — per item, grams as
  staged, snapshot rule as ever, recipe items through the existing recipe
  path.Slots with no items log nothing but show what was planned.
- **Slot progress in the day view.** Planned vs eaten per slot (like the day
  totals vs plan), so "dinner is planned, not yet eaten" is visible without
  opening the plan.
- **`log_planned_meals` over MCP.** One new tool, shaped for Coach's loop:
  (date, meal name) → the slot's items are logged (retry-safe: a repeat
  replaces that date+slot's planned entry set, like `log_weight`). Refuses
  honestly when the plan has no such slot on that date. It joins the P15
  write contract (write, retryable, no confirm demand) — it arrives after
  P15, so the contract test must classify it.
- **Check-in accept/decline (weekly-engine).** The weekly check-in view gains
  an explicit decision on the engine's suggested targets: accept, decline, or
  decline with a plain-language reason. The decision is recorded (weekStart,
  decision, reason?, source `web`) — declined suggestions are history, and
  the next summary shows the last decision. Coach pushes plans exactly as
  today; the record gives the owner and Coach a shared answer to "we
  suggested X, owner said Y".
- **`targetProvenance` on pushes.** Plan pushes gain an optional field
  recording where the targets came from — `formula` / `measured` /
  `user_asserted` (Almanac's `TdeeSourceSchema` pattern, research S7) — so
  summary and history can say whether a number was computed from intake and
  weight trend, sanctioned by the owner, or asserted.

## Out of scope

Shopping lists, prep steps, recipe authoring (mealforge); auto-assembly of
meals by the engine or Coach (the plan's items are the author's choice);
changing plan ranking/push rules or the single-active-lifecycle; composite
portions on recipes (N8, parked); any new AI parsing.

## Impact

- **Specs:** `nutrition-plans` gains slot structure + one-tap logging +
  target provenance; `weekly-engine` gains the recorded check-in decision;
  `mcp-coach-surface` gains `log_planned_meals` (+ its P15 contract row).
- **Code:** `packages/shared/src/schemas/plans.ts` (meal slots, provenance),
  `features/plans/{service,router}.ts`, `features/diary/{service,router}.ts`
  (slot logging), `features/weekly/service.ts` (decisions),
  `apps/api/src/mcp/server.ts` (new tool + instructions block line),
  web `diary.tsx` + plan pages (slot rendering, one-tap, accept/decline
  controls); drizzle migration adds `plan_meals` (or a JSON column) +
  `checkin_decisions`.
- **Data:** additive — existing plans read as slot-less; decisions table keys
  on (weekStart) with latest-wins per week.

## Acceptance

Worked example (tests, no live calls): a plan pushed with breakfast slot
targets + items; one tap logs all items with snapshots captured; the slot
shows planned vs eaten; `log_planned_meals` twice for the same date+slot
leaves exactly one set of entries; a declined suggestion with a reason shows
in the following week's summary; a slot-less plan is byte-for-byte today's
behavior.

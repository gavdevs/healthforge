# Tasks: add-p16-plan-meal-structure

Fixture-driven; CI makes no live calls. Implements after P15 (its new tool
joins the P15 write contract the same session lands it).

## 1. Shared schema + storage

- [ ] `packages/shared/src/schemas/plans.ts`: `planMeals` schema — slot
      name, optional kcal/macro target, optional items
      (`{foodId, grams} | {recipeId, grams}`); `targetProvenance`
      (`formula | measured | user_asserted`).
- [ ] Slot-target validation: sum of slot targets ≤ the plan day's targets,
      failure names slot + day.
- [ ] Drizzle migration: plan meals storage (JSON column or `plan_meals`
      table — implementer's call, matching mealforge conventions);
      `checkin_decisions` (weekStart unique, decision, reason?, source,
      decidedAt) latest-wins.
- [ ] Old plans parse as slot-less; round-trip test through tRPC and MCP.

## 2. One-tap slot logging (web + slot progress)

- [ ] Diary/day view renders each planned slot: target, items, planned vs
      eaten state for the date.
- [ ] "Log slot" writes each item through the ordinary diary path
      (snapshots captured; recipe items via the mapped-recipe path).
- [ ] Unmapped recipe item: refuse with needs-mapping, log nothing.
- [ ] Unit tests: two-item slot → two snapshots; planned-only slot logs
      nothing but renders.

## 3. Check-in accept/decline

- [ ] Weekly check-in view: accept / decline / decline-with-reason controls
      on the engine suggestion; tRPC procedures storing the decision.
- [ ] `get_weekly_summary` (MCP + web) surfaces the most recent decision and
      the reason, and reports unreviewed suggestions as unreviewed.
- [ ] Accepting never writes a plan (Coach still pushes); tests for silence
      ≠ consent and reason round-trip.

## 4. MCP tool

- [ ] `log_planned_meals(date, meal)`: staged items logged via the diary
      service; retry-safe replace-by (date + slot); honest refusal listing
      actual slot names on a miss.
- [ ] P15 contract row (write, retry-safe, confirm: none) + instructions
      block gains the tool's idempotency line; tool-count pin updated (21).
- [ ] Tests: double-call replacement; absent-slot refusal; the Sunday-loop
      integration covers it.

## 5. Gates

- [ ] `nx run-many --target=test` no-cache; `biome check .`; `tsc --noEmit`
      api + web; `openspec validate --all --strict`; `kanban_request_review`.

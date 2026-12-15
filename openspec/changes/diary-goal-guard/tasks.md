## 1. Record why a plan was completed

- [x] 1.1 Add `nutrition_plans.completed_reason` (migration 0019) and the `PlanCompletionReason` type
      (`rollover | push | manual | mcp`) to the shared plan view.
- [x] 1.2 Write the reason from each surface: `push` on the archival inside `pushNutritionPlan`,
      `manual` from tRPC `plans.complete`, `mcp` from `complete_nutrition_plan`; read back only known
      values, `null` for rows completed before the trail existed.
- [x] 1.3 Add `getLastCompletedPlan` and expose `lastPlan` (name, week start, completion stamp, reason)
      on the diary day view.
- [x] 1.4 Show the completion line on the plans history card.

## 2. State a missing goal instead of drawing a zero

- [x] 2.1 `goalSource` becomes `plan | settings | none`, where `none` means no positive denominator from
      either source.
- [x] 2.2 Render one row — "No active goals — set them" — with the goals button when nothing states a
      target; draw no track, bar or axis.
- [x] 2.3 Name the last plan and its week beside the goal source whenever the day falls back off the plan.
- [x] 2.4 Cover a day with an active plan, the same day without one, and a completed plan keeping its
      completion reason.

## 3. Gates

- [x] 3.1 `pnpm exec vitest run` and `TZ=UTC pnpm exec vitest run`.
- [ ] 3.2 `pnpm exec tsc -p apps/web --noEmit`, `pnpm exec tsc -p apps/api --noEmit`.
- [ ] 3.3 `pnpm biome check .` (exit 0).
- [ ] 3.4 `npx -y @fission-ai/openspec validate --all --strict`.
- [ ] 3.5 Commit on `factory/diary-goal-guard`; report the 2026-12-14 completion evidence on the card.
      Do not push, merge or deploy — the conveyor lands it.

# Tasks

## 1. Recall and history reads (apps/api, test-first)

- [x] 1.1 RED: `apps/api/src/features/workouts/reads.test.ts` with a three-log fixture of one movement
      (oldest/middle/newest) plus a band performance — newest wins, an exercise never logged answers
      null, a 0-rep top set is skipped, a legacy log without set indices still recalls, an unknown id is
      refused, and the two-kind history fixture pins `mass`/`kg` and `band`/`J` separately.
- [x] 1.2 GREEN: `lastExercisePerformance(db, {exerciseId|name})` and `exerciseHistory(db, …)` in
      `apps/api/src/features/workouts/service.ts`, walking logs in pages (newest-first and oldest-first),
      reusing the stats' `exerciseIndex`/name-matching rule and `epley1RM`.
- [x] 1.3 Selector and view types in `packages/shared/src/schemas/workouts.ts`:
      `ExerciseSelectorSchema`, `LastPerformanceView`, `ExerciseHistoryPoint`, `ExerciseHistoryView`,
      with `EXERCISE_HISTORY_UNITS` as the single kind→unit mapping.
- [x] 1.4 tRPC reads `workouts.lastExercise` and `workouts.exerciseHistory` in the workouts router.
- [x] 1.5 MCP read `get_last_exercise` (read-only contract row, `docs/mcp-write-contract.md` table,
      pinned surface counts) — the Coach's last-time answer without a second implementation.
- [x] 1.6 Gates: `pnpm exec vitest run` (53 files, 494 passed, 3 skipped), `tsc -p apps/api`,
      `tsc -p apps/web`, `pnpm biome check .` (0 errors), plus a live-server smoke read of both tRPC
      procedures and the MCP tool against a scratch database.

## 2. Follow-ups (not this change)

- [ ] 2.1 `workouts.comparable` (plan §5.2) — reuses `setsComparable` from `packages/shared`, which
      lands with `add-per-set-band-capture`. Identity matching here is the id-first/name-fallback rule
      so that change can swap in the helper without touching these reads.
- [ ] 2.2 An MCP read for the history series, once the web exercise page (plan §4.6) fixes the shape it
      wants; this change keeps the Coach surface to the recall read.

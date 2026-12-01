# Tasks: add-p15-mcp-approval-contract

Contract-first: the table lands before the parameters. Fixture-driven; CI
makes no live calls and no model calls (MCP tools are exercised through
`@hono/mcp` client calls against test DBs, as today).

## 1. The contract table + doc

- [ ] `docs/mcp-write-contract.md`: one row per tool — effect class (read /
      write / destructive), confirmation demand (`none` / `dry_run` /
      `confirm: true`), idempotency + retry behavior, refusal boundaries
      (no invented kcal, no unmentioned dates, no history edits without
      confirmation, photos unreachable by design).
- [ ] Export the table from shared code (one array of tool-contract rows) so
      the instructions block renders from it; kill the hand-written
      idempotency/refusal paragraphs in `COACH_INSTRUCTIONS_BASE` in favor of
      the projection.
- [ ] Unit test: every registered tool has exactly one contract row (fail on
      an unclassified tool); block <2,000 chars; block states each destructive
      tool's `confirm` and each write tool's retry behavior.

## 2. `confirm` on the destructive tools

- [ ] `complete_nutrition_plan` / `complete_workout_plan`: required
      `confirm: true`; omission → `isError` naming the effect ("archives the
      active plan; history preserved"), no write.
- [ ] Tool-schema zod validation (`.describe()`-ed), same service calls
      underneath; tRPC equivalents unchanged (web UI keeps its own
      confirmation affordances).
- [ ] Tests: unconfirmed refusal (both tools), confirmed completion path,
      `isError` wording asserted.

## 3. `dry_run` on the plan pushes

- [ ] `push_nutrition_plan` / `push_workout_plan`: optional `dry_run: true`
      validates the payload, returns { wouldArchive: planId | null,
      incomingSummary: computed week dates + per-day targets, nextSequence },
      writes nothing.
- [ ] Real push behavior byte-identical to pre-P15 (existing tests pass
      unchanged).
- [ ] Tests: dry-run leaves both plan tables untouched; invalid payload
      fails identically dry and wet; dry-run names the exact plan the real
      push archives.

## 4. Instructions block + skill + tests

- [ ] `COACH_INSTRUCTIONS_BASE` renders from the contract table; budget unit
      test updated, still passing; content covers confirm/dry_run lines.
- [ ] `skills/health-coaching/SKILL.md`: the dry-run → propose → owner "yes"
      → push loop; `confirm: true` for completions; logging guidance
      unchanged.
- [ ] Update the pinned tool-count test (20) and any snapshot of tool
      descriptors; add the new parameter to `mcp.test.ts` coverage.

## 5. Gates

- [ ] `nx run-many --target=test` no-cache; `biome check .`; `tsc --noEmit`
      api + web; `openspec validate --all --strict`; `kanban_request_review`.

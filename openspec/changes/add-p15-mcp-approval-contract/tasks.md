# Tasks: add-p15-mcp-approval-contract

Contract-first: the table lands before the parameters. Fixture-driven; CI
makes no live calls and no model calls (MCP tools are exercised through
`@hono/mcp` client calls against test DBs, as today).

## 1. The contract table + doc

- [x] `docs/mcp-write-contract.md`: one row per tool — effect class (read /
      write / destructive), confirmation demand (`none` / `dry_run` /
      `confirm: true`), idempotency + retry behavior, refusal boundaries
      (no invented kcal, no unmentioned dates, no history edits without
      confirmation, photos unreachable by design).
- [x] Export the table from shared code (one array of tool-contract rows) so
      the instructions block renders from it; kill the hand-written
      idempotency/refusal paragraphs in `COACH_INSTRUCTIONS_BASE` in favor of
      the projection.
      _Note:_ the DATES/REFUSALS/BARCODES/REVIEW paragraphs remain fixed
      prose because they state cross-tool conventions, not per-tool rows;
      the per-tool IDEMPOTENCY paragraph is fully projected from the table.
- [x] Unit test: every registered tool has exactly one contract row (fail on
      an unclassified tool); block <2,000 chars; block states each destructive
      tool's `confirm` and each write tool's retry behavior.

## 2. `confirm` on the destructive tools

- [x] `complete_nutrition_plan` / `complete_workout_plan`: required
      `confirm: true`; omission → `isError` naming the effect ("archives the
      active plan; history preserved"), no write.
      _Deviation:_ the schema declares `confirm` as optional-with-`.describe()`
      and the refusal is enforced in the handler — a schema-_required_ boolean
      makes the SDK throw JSON-RPC `-32602` before the handler, so the client
      gets a protocol error instead of the spec's `isError` result naming the
      effect. Handler enforcement satisfies the spec's own scenario wording.
- [x] Tool-schema zod validation (`.describe()`-ed), same service calls
      underneath; tRPC equivalents unchanged (web UI keeps its own
      confirmation affordances).
- [x] Tests: unconfirmed refusal (both tools), confirmed completion path,
      `isError` wording asserted.

## 3. `dry_run` on the plan pushes

- [x] `push_nutrition_plan` / `push_workout_plan`: optional `dry_run: true`
      validates the payload, returns { wouldArchive: planId | null,
      incomingSummary: computed week dates + per-day targets, nextSequence },
      writes nothing.
- [x] Real push behavior byte-identical to pre-P15 (existing tests pass
      unchanged).
- [x] Tests: dry-run leaves both plan tables untouched; invalid payload
      fails identically dry and wet; dry-run names the exact plan the real
      push archives. (Includes the unknown-`exerciseId` dry/wet parity case
      via the newly exported `assertExerciseIds`.)

## 4. Instructions block + skill + tests

- [x] `COACH_INSTRUCTIONS_BASE` renders from the contract table; budget unit
      test updated, still passing; content covers confirm/dry_run lines.
- [x] `skills/health-coaching/SKILL.md`: the dry-run → propose → owner "yes"
      → push loop; `confirm: true` for completions; logging guidance
      unchanged.
- [x] Update the pinned tool-count test (20) and any snapshot of tool
      descriptors; add the new parameter to `mcp.test.ts` coverage.
      _Note:_ the surface stays 19 base tools (+2 bridge tools when
      MEALFORGE_URL is set) — P15 adds parameters, not tools; the 19-tool pin
      and the contract-row classification test both cover this.

## 5. Gates

- [x] `nx run-many --target=test` no-cache; `biome check .`; `tsc --noEmit`
      api + web; `openspec validate --all --strict`; `kanban_request_review`.
      _Gate results:_ nx no-cache 3/3 (api 188 passed/3 skipped, web 46,
      shared 93); `biome check` on the P15 files 0 errors (warnings all
      pre-existing at HEAD); `tsc --noEmit` api + web clean; openspec
      20 passed / 0 failed strict. `kanban_request_review` is issued by the
      owner's merge gate, not by the implementer.

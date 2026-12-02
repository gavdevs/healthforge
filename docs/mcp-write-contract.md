# The MCP write contract

**Status:** the spec of record for tool effects on the Coach MCP surface
(P15, D-v2-5 — confirm-only on destructive; logging deliberately ungated).
The `initialize` instructions block is **generated from the same table** this
doc renders (`TOOL_CONTRACTS` in
`packages/shared/src/schemas/mcp-contract.ts`): change a row and the block
follows without a separate edit — a unit test pins that every registered tool
has exactly one row, so an unclassified tool fails CI instead of shipping
unwritten.

## Effect classes

- **read** — never writes. Repeatable without thought.
- **write** — creates or updates rows the owner can undo from the web UI
  (snapshot-guarded; history is never rewritten).
- **destructive** — archives or closes the active something. History is
  preserved; the active state changes. Demands `confirm: true` — declared in
  the tool schema, enforced in the handler.

## Confirmation demands

- **none** — the call acts.
- **dry_run** — the tool accepts `dry_run: true`: validates the payload
  against the same schema a real push uses, reports what would be archived
  and what the incoming row would contain, and writes nothing.
- **confirm** — `confirm: true` is required behaviorally: a call omitting it
  (or passing false) is refused with `isError` naming the effect, writing
  nothing. The refusal is enforced in the tool handler rather than the schema
  parser, so the model sees a correctable error result instead of a
  protocol-level `-32602` validation error. The `confirm` parameter is
  declared in the tool schema with a `.describe()` note so clients discover
  the demand.

## Refusal boundaries (every tool, by law)

- Never invent kcal or macros — search first; if the food isn't there, say so.
- Never log a date the user did not mention — tools default to the server's
  `today`, the only "today" that exists.
- Never edit or delete history — completing archives; nothing is deleted.
- No medical advice — refer medical questions to a professional.
- Progress photos are unreachable over MCP by design (the P4 fence).

## The table

| Tool                      | Class       | Confirmation | Retry behavior                                                                                                                                                                              | Never does                                                                                        |
| ------------------------- | ----------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| get_app_info              | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never serves a photo URL — progress photos are unreachable over MCP by design                     |
| push_nutrition_plan       | write       | dry_run      | NOT retry-safe: a repeat archives the previous active plan and inserts a new row — push only on explicit confirmation; dry_run: true previews the archive + incoming row without writing    | never invents targets — the numbers come from the owner-confirmed proposal                        |
| get_active_nutrition_plan | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never fabricates a plan when none is active — it answers plan: null                               |
| get_nutrition_plans       | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never edits history — completed plans are read-only rows                                          |
| complete_nutrition_plan   | destructive | confirm      | requires confirm: true — a bare call refuses (it would archive the active plan; history preserved); a completed plan cannot be re-completed                                                 | never deletes a plan — completing archives the active one and preserves history                   |
| push_workout_plan         | write       | dry_run      | NOT retry-safe: a repeat archives the previous active block and inserts a new row — push only on explicit confirmation; dry_run: true previews the archive + incoming block without writing | never invents exercises or loads — an unknown exerciseId is refused, not guessed                  |
| get_active_workout_plan   | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never logs a session — actual sets are logged in the web app only                                 |
| complete_workout_plan     | destructive | confirm      | requires confirm: true — a bare call refuses (it would archive the active block; history preserved); a completed block cannot be re-completed                                               | never deletes a block — completing archives the active one and preserves history                  |
| get_weekly_summary        | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never pushes a number on insufficient data — it says so instead of estimating from a partial week |
| get_day_status            | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never invents totals — empty trackers answer zero, not a guess                                    |
| get_next_best_action      | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never infers onboarding state — it reports the next unmet step                                    |
| get_weight_trend          | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never interpolates a weigh-in that was never logged into the entries                              |
| log_weight                | write       | none         | retry-safe — one weigh-in per day, a repeat for the same date replaces it                                                                                                                   | never converts units — kg in, convert lb before calling; never logs an unmentioned date           |
| search_foods              | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never invents a food that isn't in the results                                                    |
| get_food                  | read        | none         | read-only — safe to repeat                                                                                                                                                                  | never invents per-100g values — the row carries what was sourced                                  |
| lookup_barcode            | read        | none         | read-only — safe to repeat (a cache hit answers the repeat)                                                                                                                                 | never guesses a label on a miss — found: false offers a custom food or quick entry instead        |
| log_food                  | write       | none         | NOT retry-safe — a repeat double-logs; confirm the amount first                                                                                                                             | never invents kcal or a quantity — no result, no number; a missing quantity refuses               |
| log_water                 | write       | none         | NOT retry-safe — a repeat adds another glass; confirm the amount first                                                                                                                      | never logs an unmentioned date — it defaults to the server's today                                |
| log_fast                  | write       | none         | start is idempotent — a repeat returns the running fast unchanged; end closes the open fast, and with none open it errors instead of inventing one                                          | never fabricates a fast — no open fast, no end result                                             |

### The mealforge bridge (only when MEALFORGE_URL is configured)

| Tool                    | Class | Confirmation | Retry behavior                                                                                                 | Never does                                                                                     |
| ----------------------- | ----- | ------------ | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| import_mealforge_recipe | write | none         | retry-safe — a repeat re-syncs the mirror in place (the owner's mapping and every logged entry stay untouched) | never guesses a mapping — an ingredient line maps only in the web Recipes section              |
| log_mealforge_recipe    | write | none         | NOT retry-safe — a repeat double-logs                                                                          | never logs an unmapped recipe — needs-mapping refuses with a pointer to the web mapping screen |

## The dry-run payload (`push_nutrition_plan` / `push_workout_plan`)

`dry_run: true` validates through the same Zod schema as a real push (an
invalid payload fails identically dry and wet) and returns, writing nothing:

- `wouldArchive` — the active plan's identity (`planId`, `name`,
  `weekStart`/`startDate`) or `null` ("no active plan").
- `incomingSummary` — the incoming row's computed content: the nutrition push
  returns the 7 week dates with each day's resolved targets (base + per-day
  override); the workout push returns the full session grid with each
  session's computed date.
- `nextSequence` — the id the real push's row will get (`max(id)+1`; plan
  rows are never deleted, so the sequence is dense).

The loop: `dry_run: true` → propose what it returned in chat → owner's
explicit yes → the real push. The real push archives exactly the plan the
dry run named.

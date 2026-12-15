# MCP write contract

HealthForge exposes 38 Coach tools, plus two when `MEALFORGE_URL` is set.
The tables below match the shared contract rows that supply the tool guidance in
`initialize`. Tests check both the registered surface and the table's contents.
`create_custom_food` is a documented alias of `create_food`: same schema and
service, kept so an existing coach profile keeps working; new callers use
`create_food`.

- **read**: does not write. **write**: may change stored state, including the food cache.
  **destructive**: archives the active plan, preserving its history and leaving no active plan.
- **none**: no tool-level confirmation parameter. Ordinary logging is unchanged.
  **dry_run**: optional preview; only a real push changes state.
  **confirm**: completion requires `confirm: true` after the owner agrees.
  Omission or `false` returns `isError` naming the effect and writes nothing.
  `confirm` is declared in the tool schema; the handler checks it so that
  omission produces the effect-specific error rather than a generic validation error.
- Never invent kcal, macros, or amounts; search or ask. Never log a date the
  owner did not mention (omission uses the app's local today). Never edit history
  without explicit confirmation. No medical advice. Progress photos are not
  accessible over MCP.

## Base tools

| Tool                      | Class       | Confirmation | Retry behavior                                                                                           | Never does                                                               |
| ------------------------- | ----------- | ------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| get_app_info              | read        | none         | safe to repeat                                                                                           | serves progress photos                                                   |
| push_nutrition_plan       | write       | dry_run      | preview without writing; propose, then push on an explicit yes. NOT retry-safe: a push inserts a row     | invents targets                                                          |
| get_active_nutrition_plan | read        | none         | safe to repeat                                                                                           | substitutes a completed plan when none is active                         |
| get_nutrition_plans       | read        | none         | safe to repeat                                                                                           | edits plan history                                                       |
| complete_nutrition_plan   | destructive | confirm      | archives the active plan, keeping history; a repeat refuses                                              | deletes plan history                                                     |
| push_workout_plan         | write       | dry_run      | preview without writing; propose, then push on an explicit yes. NOT retry-safe: a push inserts a row     | accepts an unknown exercise ID                                           |
| get_active_workout_plan   | read        | none         | safe to repeat                                                                                           | logs actual sets                                                         |
| get_last_exercise         | read        | none         | safe to repeat                                                                                           | fills a missing performance with a zero                                  |
| complete_workout_plan     | destructive | confirm      | archives the active plan, keeping history; a repeat refuses                                              | deletes block history                                                    |
| log_workout               | write       | confirm      | dry_run previews, then writes once; a repeat is no second session and an occupied slot is never replaced | invents reps, load, tempo or a force value                               |
| get_comparable_sets       | read        | none         | safe to repeat                                                                                           | falls back to another rig, another position, or the session you excluded |
| list_exercises            | read        | none         | safe to repeat                                                                                           | invents a movement, setup or equipment token                             |
| list_equipment            | read        | none         | safe to repeat                                                                                           | invents a stiffness for a band with no published rating                  |
| band_force                | read        | none         | safe to repeat                                                                                           | measures a band, extrapolates past 3× rest, or reports kg                |
| get_exercise              | read        | none         | safe to repeat                                                                                           | invents instructions, a demo link or a set                               |
| set_if_then_plan          | write       | confirm      | safe to repeat                                                                                           | touches a logged session, its sets or the plan                           |
| coach_note                | write       | confirm      | safe to repeat                                                                                           | overwrites a logged set                                                  |
| get_weekly_summary        | read        | none         | safe to repeat                                                                                           | suggests new targets on insufficient data                                |
| get_day_status            | read        | none         | safe to repeat                                                                                           | invents totals                                                           |
| get_next_best_action      | read        | none         | safe to repeat                                                                                           | advances onboarding state                                                |
| get_weight_trend          | read        | none         | safe to repeat                                                                                           | fabricates a weigh-in                                                    |
| log_weight                | write       | none         | retry-safe; same-day entry replaces                                                                      | converts lb to kg or guesses a date                                      |
| search_foods              | read        | none         | safe to repeat                                                                                           | logs a search result                                                     |
| get_food                  | read        | none         | safe to repeat                                                                                           | invents per-100g values                                                  |
| lookup_barcode            | write       | none         | retry-safe; live hits cache, repeats reuse it                                                            | guesses a label on a miss or logs a meal                                 |
| create_custom_food        | write       | none         | retry-safe by clientRef                                                                                  | invents per-100g values or micros                                        |
| create_food               | write       | none         | retry-safe by clientRef                                                                                  | invents per-100g values or micros                                        |
| update_food               | write       | none         | retry-safe                                                                                               | rewrites clientRef or drops a stored citation                            |
| list_foods                | read        | none         | safe to repeat                                                                                           | writes or fetches live sources                                           |
| set_food_favorite         | write       | none         | retry-safe                                                                                               | changes a food's nutrition                                               |
| get_food_portions         | read        | none         | safe to repeat                                                                                           | invents a portion size                                                   |
| log_food                  | write       | none         | NOT retry-safe; repeat double-logs, confirm amount first                                                 | guesses kcal or quantity                                                 |
| get_diary_day             | read        | none         | safe to repeat                                                                                           | sums the day without its entries                                         |
| delete_diary_entry        | destructive | confirm      | repeat deletes nothing                                                                                   | deletes a row the user has not seen                                      |
| log_water                 | write       | none         | NOT retry-safe; repeat adds a glass, confirm amount first                                                | guesses an amount or date                                                |
| log_fast                  | write       | none         | start is idempotent; end errors with none open                                                           | invents a fast to end                                                    |
| get_band_ladder           | read        | none         | safe to repeat                                                                                           | writes progression into a plan                                           |
| get_workout_session       | read        | none         | safe to repeat                                                                                           | invents a set, a load, or a duration the session never recorded          |

## The logged set

`log_workout` is the bulk path — one call logs a whole session — and it writes the session tables
through the same service the web logger and the phone use (`openSession` → one `upsertSet` per row →
`closeSession`). There is no JSON blob and no second write path: a coach-logged session is the same
kind of row a phone-logged session is, with the same positions, the same force snapshot and the same
refusals. `workout_logs` stays the migrated archive and is not written here.

A set carries `reps`, its load, and its rig:

- `kg` — the mass, 0 for a bodyweight set. It is **omitted on a band set**: a stack has no mass, and
  a stack plus a positive `kg` is refused rather than quietly merged.
- `romMm` — the rep's sweep, the basis of the force estimate. Bands with no `romMm` still record the
  rig and store **no** force, with `forceBasis: 'rom_missing'` saying why.
- `setup` — entered **once** for the set, never per band: `{ doubled, orientation, spacers,
  platformId, ropeLoops }`. Two of the same band is `doubled: true`, not a second band row.
- `bands` — the stack as `equipmentId`s. Order is reading order; the comparison treats it as a
  multiset.
- `attachments` — a **plural, ordered** list: a bar plus a door anchor is two entries
  (`bar`, `door_anchor`), with an optional catalog `equipmentId` and, for `other`, the owner's own
  `label`. The echo names the combination — `"bar + door anchor"`.
- `cadence` — the set's tempo in seconds, `{ downS, pauseS, upS }`, each phase independently optional
  and stored `null` when absent. Neither invented nor derived from the plan, a neighbouring set or
  the session's duration; a phase outside 0–30 s is refused by name. Cadence is not a comparability
  input, so `get_comparable_sets` never matches on it.

## Dry run, confirm, and the one write

- **`dry_run: true` writes nothing.** It returns `wouldWrite` (the ref, date, title, plan slot and
  every mapped set with its rig in words), `wouldReplace` (the session a real write would correct,
  or `null` on a first write), `refused` (the exact refusal text a real write would raise, when one
  would), `needsConfirm`, and the exact-setup history for each set. Proved by tests that count rows
  and compare `updated_at` before and after.
- **`confirm: true` writes once.** The session's identity is its `ref`: the caller may mint one
  (`sessionRef`), a planned slot derives `mcp:<plan>:<week>:<session>`, and a free session gets a
  minted ref (so a repeated free call without a ref is a second session — stated, not hidden). A
  repeat of the same call finds the stored session, recognises an identical payload and returns it
  with `alreadyWritten: true` and `wrote` all zeros. It can never add a second session or a second
  set row.
- **An occupied plan slot is refused by name.** If another session holds the slot — the owner is
  mid-session on the phone, or a migrated `legacy:` row fills it — the call fails and names that
  session. There is no whole-session replace anywhere in the rebuild, so this tool cannot be one; a
  logged set is corrected by update, never deleted.
- A session that is `complete` or `abandoned` is a receipt: it takes no new sets. Pass a new
  `sessionRef` to log a separate session, or correct the stored one through the session screen.

`get_workout_session` reads one session back by ref in the same shape (`null` for a ref that holds no
session), and `get_comparable_sets` answers the "how does this compare?" question from the same
tables: one exercise, one literal set position, and the whole rig — the stack as a multiset, the
set's single setup object, the ordered attachments and the sweep. With no rig stated it compares
against the newest stored attempt at that position and says so (`comparedFrom`). It never widens to
another rig, another position, or the session you excluded.

## Mealforge bridge

| Tool                    | Class | Confirmation | Retry behavior                     | Never does                                   |
| ----------------------- | ----- | ------------ | ---------------------------------- | -------------------------------------------- |
| import_mealforge_recipe | write | none         | retry-safe; re-syncs in place      | guesses a mapping or rewrites logged history |
| log_mealforge_recipe    | write | none         | NOT retry-safe; repeat double-logs | logs an unmapped recipe                      |

## The guide, the if-then plan and the notes

`get_exercise` is the library's teaching read: one movement by id or by name, with its setup
authority, the authored how-to (`instructionsMd` as a numbered markdown list, `cuesMd` as bullets),
the demo link and its provenance (`demoUrl`, `demoSource`, `demoMedia`), and the last logged
performance with its stored sets verbatim. The how-to is seeded at boot from
`apps/api/src/db/seeds/exercise-guides.ts` and the demo link is the clip the committed catalogue
captured. A field a row does not carry is `null` and is named in `guide.gaps`; `lastPerformance` is
`null` until the movement is logged. Neither is ever filled with a guess — say what is missing.

`set_if_then_plan` keeps the weekly ritual: one row per training day, keyed by (profile, day), so a
re-set replaces that day instead of stacking a second intention. `days` writes or replaces, `clear`
removes, and one call may do both. The response carries the whole week Monday-first plus the rows it
`replaced` and `cleared` — writing those prior rows back is the undo. It never touches a logged
session, its sets or the plan.

`coach_note` appends: a note about a logged session (it borrows that log's date and title), one
movement inside it, or a day with no session. There is no update or delete path on either surface, so
a note sits beside a logged set rather than rewriting it. A repeat call adds a second note; the
first stays exactly as written.

Both writes require `confirm: true` after the owner agrees, and both name the effect in the refusal.

## The band force model

`list_equipment` and `band_force` are the two reads behind a band number. The model is
`F(λ) = C·(λ − 1/λ²)` with `C` calibrated so `F(3.0)` equals the band's published rating
maximum — the extension ratio the band manual pins at 3× rest, _"Never stretch a band more than
3x its original length."_ `list_equipment` reports `C`, the stretch window (`lambdaHi`,
`lambdaLo`), how λ_lo was arrived at (`lambda_lo_basis`) and the modelled range, e.g. a White
band's est. 20–40 lbf.

`band_force` takes a stack (each band by `equipmentId` or by `label`, with its `doubled` flag),
`romIn` — the inches of band travel in one rep — and optionally `reps` and `topLambda`. It returns
each band's force at the bottom and top of the stroke, the stack's force at both ends, the
stroke's mean force, and work per set in in·lbf. A rep is a length, not a ratio: the stroke's top
is the band's ceiling and its bottom sits `romIn / restLengthIn` of λ earlier, so a 20 in rep on a
38 in band reads 32.0–40.0 lbf where the chart's full 2:1 range reads 20–40.

Three rules for quoting it. Say **est.** — these are derived from a rating, never measured, and
no manufacturer force curve exists. Refuse to extrapolate: anything past 3× rest comes back as an
error quoting the manual. And stay imperial — lbf and in·lbf, never kg or mm. λ_lo is the
half-force ratio (1.765) on every row today because no Harambe manual publishes the platform
height or hook offset a rig-derived value would need; the row says so in `lambda_lo_basis`.

## Plan previews

`push_nutrition_plan` and `push_workout_plan` with `dry_run: true` use the same
payload validation as a real push, including nutrition override dates and
workout exercise IDs. They return `dryRun: true`, plus:

- `wouldArchive`: the active plan's `planId`, `name`, and `weekStart` or
  `startDate`; `null` when none is active.
- `incomingSummary`: name and rationale, plus the seven nutrition dates and
  their resolved targets, protein floor and rate goal; or workout week start
  dates and the dated session grid with exercise prescriptions.
- `nextSequence`: the expected new plan ID. The preview neither advances the
  sequence nor changes any rows.

Preview → propose in chat → explicit yes → push the same payload with
`dry_run` omitted or `false`. A preview does not reserve an ID or lock the
active plan; a real push archives whatever is active at the time. If state
has changed, preview again before proposing the replacement. If the outcome of
an ID-less completion is uncertain, check the active plan rather than retrying
blindly: omitting `id` always selects the plan active at call time.

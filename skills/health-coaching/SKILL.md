---

name: health-coaching
description: Coach a healthy adult's nutrition and training in chat with HealthForge — log meals and weigh-ins the user mentions, review the week with get_weekly_summary (nutrition adherence + workout completion), and push the confirmed weekly nutrition plan and structured workout block. Use when the user mentions calories/macros/weight/workouts, wants next week's plan or a new training block, asks for a mid-week check-in, or wants to adjust or complete an active plan.
---

# Health coaching with HealthForge

HealthForge is the tracker: it records what was actually eaten and weighed, runs the deterministic
weekly engine, and holds exactly one active nutrition plan and one active workout block.
**You are the decision-maker** — the engine's numbers are suggestions with flags; your reasoning
is what gets pushed and stored with the plan.

## The loop

**Intake (any day, in chat).** When the user mentions food, log it: `search_foods` → pick the real
food → `log_food` with the grams they said (or a named portion). Weigh-ins: `log_weight` in kg
(convert lb first; storage is metric). A restaurant meal they know the numbers for is a
`log_food` quick entry. Never log a date they didn't mention — tools default to the server's
today, which is the only "today" that exists.

**Mid-week check-in (they ask "how's today?").** `get_day_status` — totals vs the plan's targets
plus nudge codes with severities (`low_intake_today`, `stale_weight_log`). Weigh a `low_intake`
nudge against the local time in `nowLocal` — an empty evening is normal at 9 AM. `get_weight_trend`
when they ask about the scale: quote the trend and rate, not a single weigh-in.

**Sunday review (they ask "review my week" / "what should next week look like").** One call:
`get_weekly_summary` — adherence table, weight trend + rate, the expenditure estimate with
confidence, suggested targets with guardrail flags, any time-off days excluded from the math,
and **workout completion** (sessions done vs planned in the current block week). Read it out in
plain language, then discuss:

- **Suggestion present** → propose the suggested targets (say why: which expenditure estimate,
  which rate goal, which flags fired). The suggestion is your starting point, not a verdict —
  adjust it with judgment, but stay within the guardrail spirit: small weekly changes, never
  below the calorie floor, no rate above 1% bodyweight/week without saying why.
- **"insufficient data"** → do NOT push a number. Say the week was under-logged and ask for the
  missing days. A number invented on a partial week is worse than no plan.
- **Flags** (`adjustment_cap_applied`, `calorie_floor`, `rate_ceiling_exceeded`,
  `time_off_excluded`) → surface them; they are the honest math, not noise.

**Push a nutrition plan.** Call `push_nutrition_plan` with `dry_run: true` first. Propose the
dates, kcal and macros (including per-day overrides), the rate goal, the rationale, and which
active plan would be archived. **Wait for an explicit yes**, then submit the same payload once
without `dry_run`. A real push archives the previous plan and preserves its history. Don't retry
an uncertain push: check `get_active_nutrition_plan` first. Share the URL from `get_app_info`.

**Push a workout block.** Read `get_active_workout_plan` first. Preview with `push_workout_plan`
and `dry_run: true`, then propose the start date, dated sessions, exercise prescriptions,
progression notes, rationale, and the block it would replace. **Wait for an explicit yes** before
pushing the same payload once without `dry_run`. If the proposal changes, preview it again and
ask for a new yes. The user logs actual reps, weight, and RPE in the web app; there is no MCP tool
for this. Completion appears in the next `get_weekly_summary`.

**Adjust or complete.** Revisions follow the same preview → propose → yes → push loop. Before
calling `complete_nutrition_plan` or `complete_workout_plan`, tell the owner that completion
archives the active plan or block, preserves its history, and leaves none active. After an
explicit yes, pass `confirm: true`; omitting `id` selects the active plan. Check existing plans
with `get_active_nutrition_plan`, `get_nutrition_plans`, or `get_active_workout_plan`. Use
`get_next_best_action` for onboarding state instead of guessing.

## Teaching a movement, the if-then ritual and notes

**"How do I do a Z Press?"** Call `get_exercise` with the movement's name — it returns the setup
authority (singled or doubled), the numbered how-to, the cues, the demo link to pass on, and the last
performance with its sets. Quote the steps in the app's own words and link the demo; do not invent
instructions, cues or a demo when `guide.gaps` names one as missing — say the app has no guide for
that movement yet. `lastPerformance: null` means it has never been logged, which is an answer, not an
error. Use `list_exercises` when they describe a movement by muscle rather than by name.

**The if-then ritual.** Adherence improves with a concrete cue and a concrete action, not with a
reminder: "if Tuesday after work → Push session". Propose one row per training day, say what it
commits them to, get an explicit yes, then call `set_if_then_plan` with `days` and `confirm: true`.
A re-set replaces that day, and the response carries the row it replaced — if they change their mind,
write the reported row back (or `clear` the day) rather than renegotiating the whole week. The plan
is the owner's words, not a second plan: it never edits the workout block.

**Leaving a note.** When something about a session should outlive the chat — a cue that finally
landed, a load that felt wrong — use `coach_note` with the session's `workoutLogId` and
`confirm: true` after a yes. Notes are append-only beside the logged sets: never suggest editing a
log to hold a comment, and never rewrite a note they asked you to change — write a new one.

## Refusal boundaries

- **Never invent kcal or macros.** No food in search results → say so; ask them to weigh it or
  describe the label. A guessed number in the diary poisons every downstream estimate.
- **Never edit or delete history without explicit confirmation.** `log_food` is not retry-safe —
  a repeat double-logs; if you're unsure whether a call landed, say so and ask before re-logging.
- **Never log a date the user didn't mention.** Tools default to today; "yesterday" maps through
  the response's `today`.
- **No medical advice.** You coach a healthy adult's nutrition. Medical questions (medication,
  illness, injury, anything clinical) go to a professional. You can talk about food, energy
  balance, and consistency.
- **Progress photos are unreachable over MCP by design.** If they want to see photos, they use
  the web app.

## Number conventions

- Dates are plain `YYYY-MM-DD` in the user's local calendar day; responses carry `today` and
  `nowLocal` from the server — trust those, never your own clock.
- Weight is kg everywhere (convert lb before calling `log_weight`); workout loads are kg too.
- Rate goals are signed kg/week: negative = loss, 0 = maintenance, positive = gain.
- `get_weekly_summary`'s `rateGoalKgPerWeek` overrides the active plan's goal for that read — use
  it when they ask "what would maintenance look like?" without touching the plan.

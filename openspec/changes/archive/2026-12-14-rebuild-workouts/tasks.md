# Tasks

Plan-only change. Nothing here is implemented; each block maps to one card in
`docs/plans/workouts-rebuild.md` §10. Synthetic fixtures and a **copy** of the owner database only —
never the live file, never an owner row in a document or a model.

Node 22: `export PATH="/usr/sbin:/usr/bin:$PATH"`. Every card ends with a commit and its own test run.

## 0. Preconditions (checked, not done here)

- [ ] 0.1 `t_730b7505` (band force model v2) is merged and its migration is on `main`; note the first
      free migration number for `0016_workout_sessions.sql`.
- [ ] 0.2 A copy of the owner database exists at a path the W1 card states; the copy is deleted after
      the digest proof.
- [ ] 0.3 The four approved mockups are on `main` (`docs/design/helios-web/*`, `docs/design/helios-lp3/*`);
      if they are not, copy them in first — they are the visual reference, not a dependency.
- [ ] 0.4 Confirm no other workout-tracking delta is applied or archived in the same window:
      `add-workout-instance-logging` and `redesign-healthforge-workflows` both MODIFY _Guided session
      logging_ with different text. `openspec validate` passes for each alone and says nothing about
      composition; W13 reconciles them after acceptance.

## 1. Data (W1)

- [ ] 1.1 `apps/api/src/db/migrations/0016_workout_sessions.sql`: the four tables and indexes from
      `docs/plans/workouts-rebuild.md` §8.2 — including `workout_sessions_ref` unique, the partial
      `workout_sessions_slot` unique (excludes `abandoned`), and `UNIQUE(session_exercise_id, position)`
      / `UNIQUE(set_id, equipment_id)`. Assert `workout_logs` is not mentioned in the file.
- [ ] 1.2 Bump the applied-count assertion in `apps/api/src/db/migrations.test.ts` by one; leave
      `user_version` alone (it is a backfill generation marker, see migration `0010`).
- [ ] 1.3 `apps/api/src/db/migrate-workout-logs.ts`: idempotent backfill (§8.5) — session per log,
      exercise per JSON exercise, set per JSON set, band per stack entry, `ref = 'legacy:<id>'`,
      `status='complete'`, `legacy_log_id=id`; force interval recomputed only when ROM + spec resolve.
- [ ] 1.4 Test `apps/api/src/db/migrate-workout-logs.test.ts` on a **synthetic** fixture that mirrors
      the real shapes (weight-only set, singles, doubled stack, setup with no ROM, legacy set without
      `setIndex`) plus the five/six production-shaped rows anonymised: digest equality, idempotence
      (second run writes 0), and `workout_logs` byte-identical after the run.
- [ ] 1.5 Run the same module against the **copy** of the owner DB and record: sessions = 5, sets with
      ≥ 1 band = 28, band rows = 28, digest equal, second run = 0 writes. Numbers go in the card's
      verdict, never the rows.
- [ ] 1.6 Commit `feat(db): normalized workout session tables and the additive history backfill`.

## 1b. Data reshape — setup at the set, attachments plural (W1b, §13)

- [ ] 1b.1 `apps/api/src/db/migrations/0018_workout_set_setup.sql`: add the stack-level setup to
      `workout_sets` (`doubled`, `orientation`, `spacers`, `platform_id`, `rope_loops`,
      `setup_variance`, `legacy_band_setup`), create `workout_set_attachments` (ordered,
      `unique(set_id, position)`, vocabulary `bar | handle | plate | foot | door_anchor | rope | other`
      with `label` for `other`), hoist the per-band values that agree, flag the ones that do not, then
      drop the four per-band setup columns. Do not rewrite 0017.
- [ ] 1b.2 `apps/api/src/db/migrate-workout-logs.ts`: `hoistSetup()` applies the same rule to logs
      migrated after 0018, writes the set-level setup and the one agreed attachment, and puts the
      original per-band setup verbatim in `legacy_band_setup` when the entries disagree.
- [ ] 1b.3 Tests: the upgrade path (0017 rows migrated, then 0018) and the production path (0017 →
      0018 → backfill) both end at the same rows; a disagreeing stack keeps its JSON byte for byte and
      the same answer the SQL hoist gives; two attachments read back in order as "bar + door anchor";
      `workout_set_bands` has no setup columns left; set and band counts are unchanged.

## 2. API (W2, W3)

- [ ] 2.1 `packages/shared/src/schemas/sessions.ts`: zod for session/exercise/set/band views and inputs,
      reusing `BandOrientationSchema` / `BandAttachmentSchema` / `CadenceSchema`; the one-kind-of-load
      refine; `force_basis` enum.
- [ ] 2.2 `apps/api/src/features/workouts/sessions.ts`: `openSession({ref, date, plan?, title})`,
      `upsertSet({ref, exercise, position, …})`, `closeSession({ref, version, feltRpe?})`,
      `pauseSession`, `abandonSession`. All writes go through one service; no whole-session replace.
- [ ] 2.3 CAS: a stale `version` on close/pause/abandon returns 409 with the current session; the client
      re-reads. Test: two closes, second is refused, no double `ended_at`.
- [x] 2.4 Reads: `today({date})` (plan slot, three doors, resume row, week strip, lapse), `session({ref})`,
      `history({filter?, limit})` (receipts + effort columns), `lastPerformance({exerciseId|name})`,
      `exerciseHistory` (mass / band-work / reps, never mixed). Missing data returns `null`, never 0.
      — `apps/api/src/features/workouts/session-reads.ts`, mounted as
      `workoutSessions.{today,session,history,lastPerformance,recentPerformances,exerciseHistory}`; the
      honest-duration rule (§5.4) is `medianDurationMin` / `estimatedDurationMin` in
      `packages/shared/src/utils/workouts.ts`. Fences in `session-reads.test.ts`.
- [ ] 2.5 Tests: a set write retried three times writes one row; a paused session resumes by `ref`;
      a set with `kg>0` and bands is refused; bands + no ROM stores null force with
      `force_basis='rom_missing'`; `abandoned` frees the plan slot so a new session can take it.
- [ ] 2.6 Commit `feat(api): session tree with idempotent set writes, resume and CAS`.

## 3. Web appliance (W4)

- [ ] 3.1 `apps/web/src/tl-work.css`: the token table from §4.2 as custom properties plus the row
      primitives (`.tl-row`, `.tl-label`, `.tl-value`, `.tl-door`, `.tl-rule`). Import once from
      `main.tsx`; do not touch `target-line.css`.
- [ ] 3.2 `apps/web/src/routes/__root.tsx`: replace the `/diary` boolean with a shell list
      (`/diary`, `/workouts*`) so the mast, nav and 1512 px/gutter container apply to both.
- [ ] 3.3 `apps/web/src/components/workout/Icon.tsx`: the 12 icons of Appendix B, one component, one
      switch, `aria-hidden`.
- [ ] 3.4 `apps/web/src/features/workouts/copy.ts` + `copy.test.ts`: the strings from Appendix C, the
      ≤ 10-word row budget and the ≤ 16-word page-statement budget, with the error-string exemptions.
- [ ] 3.5 `scripts/check-workout-tokens.mjs`: fails on any type/spacing/radius/row-height utility
      outside the table, any literal `border-radius`, any `text-[…]`. Wire it into the same place
      `check-web-corners.mjs` runs.
- [ ] 3.6 Measure in Chromium at 1440 and 390: content 1 309.8 / 358 px, `scrollWidth === clientWidth`,
      rows 46 / 52 px, touch targets ≥ 44 px at 390. Record the numbers in the card.
- [ ] 3.7 Commit `feat(web): the workout appliance — diary shell, token set, icons, copy module`.

## 4. Web screens (W5, W6, W7, W8)

- [x] 4.1 `routes/workouts.tsx`: Today per §5.1 — lapse line, three doors with honest durations,
      resume row that hides the doors, week strip with marks, if–then row, History/Equipment rows. No
      chart, no library list, no equipment form on this route. (Shipped as a leaf route rather than a
      layout + `index` pair: no parent `/workouts` layout exists, so `routes/workouts.tsx` is the page and
      the screen itself lives in `features/workouts/Today.tsx`, which the token gate polices. The old page
      moved to `/workouts/log` for W6 to replace and W12 to delete.)
- [x] 4.2 `routes/workouts.session.$ref.tsx`: Session per §5.2 — elapsed clock, honest time left,
      rest block with ±15 s, exercise groups with set rows, NEXT marker, per-row save state
      (`✓` / `kept here` / red `not saved`), close sheet with the felt 0–10 tap.
      (W6, `factory/w6-rebuild`: the screen is `features/workouts/SessionScreen.tsx` — the route
      files wrap it, with `/session/$ref` an index under a bare `$ref` layout so the set screen
      never renders inside the session's body. Reload-mid-way, the three estimate states and
      no-toast are asserted in `SessionScreen.test.tsx`.)
- [x] 4.3 `routes/workouts.session.$ref.set.$position.tsx`: Set per §5.3 and §13 — load kind, one
      **Stack setup** block above the band rows (doubled, routing, spacers, platform, ropes), band rows
      as identity only (which band, remove/reorder) so a second band adds no controls, attachments as an
      ordered list with a `+` (one row is the common case), ROM in inches (`mm stored` secondary —
      shipped as `mm remembered`, and nothing at all when the sweep is the model default, since a
      defaulted sweep is not a memory and §12 forbids saying it was), reps,
      RIR, collapsed tempo, three-state estimate line, pinned Save.
- [x] 4.4 `routes/workouts.history.tsx`, `routes/workouts.exercise.$exerciseId.tsx`,
      `routes/workouts.equipment.tsx` per §5 and the mockups, with one chart mode at a time.
      — `features/workouts/{HistoryScreen,ExerciseScreen,EquipmentScreen}.tsx` over
      `history.ts` / `exercise.ts` / `equipment.ts`; the three leaves are now thin. Receipts render
      straight from `workoutSessions.history` (a set row is reps · load · RIR · the stored interval, and a
      band set with no basis says which piece is missing); Exercise plots `series[mode]` only, with the
      mode's own unit in the caption; Equipment prints the modelled `est. 20–40 lbf` from
      `equipment.forceList` or `not rated`, and its form takes lbf and inches and stores N and mm.
      Tests: `history.test.ts`, `history.screen.test.tsx`, `exercise.test.ts`, `exercise.screen.test.tsx`,
      `equipment.test.ts`, `equipment.screen.test.tsx`. The effort calibration block (4.5) is W8's.
- [x] 4.5 `components/workout/EffortCalibration.tsx`: felt · strength est. · HR · device strain · Δ and
      the 28-day Δ line; `—` for missing; the words "calibration, not a score".
      — `features/workouts/EffortCalibration.tsx` (beside the W7 screens rather than under
      `components/workout/`, so the token gate's `features/workouts/**` scope covers it) over
      `features/workouts/effort.ts`: six columns — session, felt 0–10, `Strength · est. 0–100`,
      `HR · est. 0–100`, `Strain · device 0–21`, `Δ · calibration` — with one row per finished session
      and an em dash for every missing input, plus three note rows replacing the old paragraph and the
      `Δ · last 28 days` line (one series, a zero rule, withheld under five matched sessions with its
      count stated). The read behind it is new: `workoutSessions.effort` →
      `apps/api/src/features/workouts/effort-reads.ts`, one row per `status = 'complete'` session in the
      window, `felt_rpe` taken as the owner's rating only (never derived from per-set RIR), the two
      index halves from the shared model (`normalizedStrength`/`normalizedHr`/`calibrationDelta` in
      `packages/shared/src/utils/effort.ts`), and device strain copied verbatim. Tests:
      `effort.test.ts`, `effort.screen.test.tsx`, `effort-reads.test.ts`, plus the model's own cases in
      `packages/shared/src/utils/effort.test.ts`.
- [ ] 4.6 Component tests: doors ≤ 3 and fixed order; resume hides doors; week strip never renders
      "missed"; estimate line's three states; a reload mid-session restores the NEXT row; no toast
      component on the route; every row's accessible name carries its value.
- [ ] 4.7 Commit per screen, `feat(web): …`.

## 5. Phone (W9)

- [ ] 5.1 `helios` repo: Today, Session, Set, History on the ROW-SPEC of §7 — whole-unit heights, one
      scroll pane, status line outside it, three colours, 4 u commit rule.
- [ ] 5.2 Input: wheel turn scrolls (150 px/notch); **no action requires press or hold** — every action
      also reachable by touch; the camera key is inert on History.
- [ ] 5.3 Offline: draft persisted on every set, `kept here` / `unsent` before the server confirms, queue
      drains in order, replayed batch is not duplicated (assert `ref` + position).
- [ ] 5.4 JVM tests for the DTOs and the draft serialise/restore cycle; device evidence = screenshot
      **and** `uiautomator` XML for any geometry claim.
- [ ] 5.5 Commit in the `helios` repo; nothing pushed to `main` without the owner's word.

## 6. MCP (W10)

- [x] 6.1 `log_workout` writes the new tables through the same service (dry_run preview, `confirm: true`,
      refusal when the slot is occupied) — no second write path.
      — `apps/api/src/features/workouts/bulk-log.ts` orchestrates `openSession` → `upsertSet` per row →
      `closeSession` and writes nothing else; `workout_logs` is untouched. The input is the §13 shape
      (`setup` once per set, `bands` as identity, `attachments` as an ordered list). An occupied plan slot
      is refused by name; an identical repeat returns the stored session with `alreadyWritten: true`.
- [x] 6.2 `get_comparable_sets` and a sessions read return the new shape; tool count pinned in the test.
      — `apps/api/src/features/workouts/comparables.ts` compares the whole rig (bands as a multiset, the
      set's one setup object, the ordered attachments, the sweep) read through `sessionByRef`, and
      `get_workout_session` returns W3's session tree. The surface is 38 base / 40 with the bridge,
      pinned in `mcp.test.ts` (`V1_TOOLS`, `TOOL_CONTRACTS`), `recipes.test.ts` and `scripts/verify-mcp.sh`.
- [x] 6.3 Update `docs/mcp-write-contract.md` rows; tests for preview-writes-nothing and
      confirm-writes-once.
      — doc rows + the "dry run, confirm, and the one write" section updated; `mcp.test.ts` counts every
      table before and after the preview and re-counts after a repeat of the same call.
- [x] 6.4 The summary surfaces count the session tables, not the retired archive (follow-up card
      `t_3b88d2d8`): `workoutsSummaryBlock` / `activeWorkoutView` take done-keys from
      `workout_sessions` (status `complete`, by plan slot — unioned with the archive so migrated slots
      keep reading done), and the block gains the week's `setsDone`, `tonnageKg` and `bandWorkJ`, the
      last two null when no set carried that kind of load.
      — `apps/api/src/features/workouts/session-summary.ts`, fences in `session-summary.test.ts`; the web
      check-in shows sets logged plus tonnage/band work separately; `get_exercise`'s last performance
      reads the same tables (`logId` null for a live session, `sessionRef` always present); the same
      read is asserted live in `scripts/verify-mcp.sh` right after `log_workout`.
- [x] 6.5 The two equipment reads count the session tables, not the retired archive (follow-up card
      `t_61eb090d`): the ladder's current rung (`newestBandStack` behind `get_band_ladder` and the
      Equipment screen) reads the newest non-abandoned session's last logged band set from
      `workout_sets`/`workout_set_bands`, keeping the archive as the fallback for a stack that exists only
      there; the card's USED BY column counts logged tree sets (band rows plus a varianced set's
      `legacy_band_setup`) unioned with the archive, once per set.
      — `apps/api/src/features/equipment/ladder.ts` + `service.ts`, fences in `equipment-reads.test.ts`:
      a tree-only stack decides the rung with an empty archive, the recency order is date → end/creation →
      session → exercise position → set position (never an abandoned session), a varianced migrated set
      reports its per-band disagreement instead of hoisting one entry (so a mixed stack has no rung), the
      archive still decides a stack that exists only there, and the real backfill leaves both answers
      unchanged with no set counted twice. The ladder's math, the rung table and the card's layout are
      untouched; `workout_logs` stays readable (W12 retires the router, not the table).

## 7. Acceptance and retirement (W11, W12, W13)

- [x] 7.1 Cross-surface fixture: one disposable DB, a plan with a 3-exercise session, log it half on web,
      close, resume on the phone, finish; both surfaces read identical sets, reps, load, RIR and work.
      (W11, `factory/w11-rebuild`: walked on `lp3-w9` against a scratch API. Leg day opened on web, set 1
      logged and `Not today`, resumed on the phone, set 2 logged, `Finish` at felt 7. Both receipts read
      the same two sets — 8 reps, Light Green single, 2 RIR, est. 71–80 lbf, 804 J — and the same
      calibration row, felt 7.0 / strength 32 / Δ +3.8. The wire is the arbiter and agrees. The archive's
      98 seeded sets digest-equal the migrated tree on the same DB.)
- [x] 7.2 Gates: `nx run-many --target=test --all --skip-nx-cache`, `biome check .`, both `tsc --noEmit`,
      `check-workout-tokens.mjs`, `check-web-corners.mjs`, `openspec validate --all --strict`.
      (W11: vitest 1252 passed / 3 skipped in both TZs, tsc api + web clean, biome 0 errors / 113
      warnings, both scripts pass, design-guard clean, openspec 42 passed / 0 failed, JVM 108 passed.)
- [x] 7.3 Owner verdict, then — and only then — W12 deletes the old `/workouts` route and the old phone
      guided screens in their own card, after `t_70203bfb` has moved the tonnage/e1RM charts.
      (W12, `factory/w12-rebuild`, owner GO on card t_4158c2bc after 7.1/7.2 landed at `a4b28b7`.
      `t_70203bfb` closed **superseded**: tonnage and cross-movement e1RM move off Today by design and
      `/progress` carries no workout content, so nothing had to be re-homed before the route went.
      Deleted: `routes/workouts_.log.tsx` + its seven route tests, `components/workouts/{TodayPanel,
      HistoryRegion,EquipmentPanel,ExerciseDetail,DTable}.tsx`, `components/EffortComparison.tsx`,
      `lib/{workoutToday,workoutHistory,exerciseDetail}.ts`, `features/workouts/logSearch.ts`,
      `helios-workouts.css`; on the phone `WorkoutScreen.kt`, `WorkoutDraft.kt` (with `WorkoutKey`,
      `WorkoutDraft`, `WorkoutDrafts`, `RepsEdit`, `WorkoutLog`) and `HealthForgeClient.saveWorkoutReps`.
      On the API: `workouts.{log,logs,stats,comparable,lastExercise,exerciseHistory}` and every archive
      read behind them (`logWorkoutSession`, `logWorkoutReps`, `recentWorkoutLogs`, `workoutStats`,
      `comparableSets*`, `lastExercisePerformance`, `exerciseHistory`), the `log` receipt on the plan
      view (`flattenWeek`'s `logById`), and the tests that pinned them (`reads.test.ts`,
      `per-set-capture.test.ts`, most of `workouts.test.ts`/`band-equipment.test.ts`). The one-set door
      got the picker it needed (`exercises.list` inside Today; `workouts.sessions.open` with a
      client-minted ref, title `One set`, no plan slot) so no door links to a dead address.
      `workout_logs` is untouched: `workout_logs` has no tRPC or MCP caller left, and
      `apps/api/src/archive-fence.test.ts` pins the eight files allowed to touch it — the archive
      module + boot backfill, the archive fixture (test-only), the plan view's slot-column union, the
      equipment ladder/USED BY fallbacks, the Health Connect link column, and the coach note's log id.)
- [ ] 7.4 W13 archives the superseded change `add-lp3-guided-workouts` and updates
      `docs/design/helios-web/pages.md` to point at the shipped IA rather than the mockups.

# Tasks

These tasks are for a later implementation. Owner review of the three walkthrough profiles and the cutover decision is the gate; this milestone does not authorize applying the change.

## 1. Workouts prerequisites (independent foundations)

- [ ] 1.1 Integrate or confirm P15 on the implementation base; run the MCP preview/invalid payload/completion suite and prove dry-run leaves database rows and sequence unchanged.
- [ ] 1.2 Integrate the shared body-weight units hotfix and P12 preference once. Run canonical round-trip tests and web ↔ LP3 refresh checks before expanding training formatters.
- [ ] 1.3 Apply the separate LP3 guided-card spec against the compatible workouts API; verify ordered rows, 19/16/blank actuals, Back/resume, server-scoped draft and existing web viewer. Do not duplicate these cards here.

## 2. Workout evidence and prescriptions (requires 1.1; can parallel 1.2/1.3)

- [ ] 2.1 Add bounded workout context/history queries and owner-edited training inputs; document packet provenance. Exercise no plan, missing days, stale equipment, out-of-window actuals and archive joins with a synthetic Coach client.
- [ ] 2.2 Add ordered typed prescriptions and draft revisions with immutable activated content, preserving legacy JSON; verify a mixed legacy/typed block, setup and substitutions, null load, off-range day, and conflicting draft edits.
- [ ] 2.3 **Moved (W13) →** `add-workout-instance-logging` 2.1. Add stable set slots, outcomes, revision checks and durable save receipts to workout logging. Run API tests for nonadjacent slots, partial/skip/rest/late records, duplicate operation, conflicting edits, archived original session, and unchanged P18 estimates under unrelated edits.
- [ ] 2.4 **Moved (W13) →** `add-workout-instance-logging` 2.3. Add the extended weekly workout summary and documented legacy outcomes. Verify explicit completion and the denominator edge cases and assert nutrition outputs are identical with and without synthetic workout logs.

## 3. Review and activation (requires 2.1–2.4; new writes not public until 6.1)

- [ ] 3.1 Build pure preview and approval receipt paths. Test no-write preview, active/evidence/draft mismatch, first activation, transaction rollback, repeated approval after a subsequent activation, and simultaneous approval in both clients.
- [ ] 3.2 Expose Coach context and drafting only over MCP; update the write contract, instructions and repo skill without changing a live profile. Test classified tools, instruction budget, honest missingness and lack of an MCP activation path.
- [ ] 3.3 Implement workouts Plans/Check-in views and owner approval for desktop/narrow and LP3, including draft inbox, archived evidence, stale refresh and offline-disabled approval. Verify same draft revision and compare reasons in all three surfaces on the synthetic scenario.
- [ ] 3.4 Connect approved sessions to both guided logs, add receipt/recovery/conflict handling with originals preserved. Verify missing response, restart, server change, competing edit, plan replaced during offline capture and explicit archive save; show the same final actuals in web and LP3.

## 4. Cross-screen units gate (requires 1.2 and typed renderers from 2–3)

- [ ] 4.1 Extend the existing unit formatters over the inventory, including workout entry/error labels, chart titles/axes/tooltips/summaries, accessibility, all planned and archived prescription text, Check-in diagnostics and user-facing Data summaries. Snapshot Imperial with no kg or kgf and Metric with canonical-form display; inspect both clients.
- [ ] 4.2 Run the inventory form boundary vectors in both directions under device switching, server reset, offline stale preference and in-flight edit. Compare machine export and numerical results before/after each toggle; verify weighed recipe and diary grams and nutrient units stay unchanged.

## 5. Full-product navigation and daily capture (parallel with 3–4; release after units gate)

- [ ] 5.1 Move entry points per inventory, retain direct links and contextual Back, and keep all seven web jobs discoverable at desktop and 390 px. Walk dated Today, meal trace, coverage, Workouts, Plans, Check-in, Progress, Recipes and Data via both navigation and direct entry.
- [ ] 5.2 Retain LP3 Today/Log/Body/Plan with server/settings, captioned handoffs and stable scroll/focus. Walk food/recipe grams, water and weight, cache/empty states and preserved barcode fallback; verify pushed Back, wheel and camera claim on actual device before release.
- [ ] 5.3 Verify web-only admin and daily writes with a disposable dataset: recipe resync/weight basis, time off, fasting/water, private photo compare, export/restore and partial source failures. Check no photo bytes or user data enter Coach evidence.

## 6. Cutover and integration

- [ ] 6.1 After owner authorizes cutover and supported clients pass 3–5, atomically switch workout writes to approval/conditional logging; run legacy write refusals and unchanged P15 nutrition/complete behavior, then rehearse read-only rollback without reviving direct push.
- [ ] 6.2 Run all acceptance walkthroughs with one synthetic timeline end to end, actual-device LP3 interaction where applicable, `pnpm spec:validate`, and scoped package/API suites. Review final traces and save/approval receipts against the same server fixture; owner signs off before any production rollout.

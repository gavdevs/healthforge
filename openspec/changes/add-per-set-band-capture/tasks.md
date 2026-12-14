# Tasks

Implementation card. Synthetic fixtures only: no write to the owner's live
server, no import of real `~/Trainer` notes, no deployment. Node 22:
`PATH="/usr/sbin:/usr/bin:$PATH"`.

## 1. Shared contracts

- [x] 1.1 Extend `BandStackItemSchema` in `packages/shared/src/schemas/workouts.ts` with optional `orientation`, `attachment` and `spacers` (closed enums per design), keeping `doubled` as the single/doubled bit; make `BandStackSchema.romMm` optional/nullable; refuse a repeated `equipmentId` within one stack.
- [x] 1.2 Add optional `rir` (0–10) and optional `cadence` (`{downS?, pauseS?, upS?}`, each 0–30 s)
      to `LoggedSetSchema` beside `rpe`, and to the service's stored-set handling; keep `kg` required
      on the wire. Neither is derived from the other or from session duration.
- [x] 1.3 Add a pure `setupSignature(equipment)` / `setsComparable(a, b)` helper (sorted multiset of per-band fields, `romMm` null-matches-null, null orientation/attachment normalised to `unknown`) in the shared package with unit tests for: band order irrelevant, doubled vs single differ, orientation/attachment/spacers/ROM differ, weight set never matches a band set, legacy `{equipmentId,doubled}`-only items.

## 2. Service and tRPC

- [x] 2.1 Update `apps/api/src/features/workouts/service.ts`: the band snapshot key (`sameStack`/`keepsSetEquipment` equivalent) must include every per-band field and a null `romMm`; a set with a stack and no ROM stores `meanForceN`/`volumeJ` null (not zero, not refused); a set with ROM keeps the existing P18 estimate unchanged.
- [x] 2.2 Persist and read back `rir` and `cadence` without touching the reps-only patch path (a reps
      edit preserves stack, ROM, RIR, cadence and the pinned work-per-rep behaviour).
- [x] 2.3 Add `workouts.comparable` tRPC query: input `{ exerciseId?, name?, setIndex, equipment? }`, output the newest exact matches (date, reps, rir, rpe, logId, setIndex, equipment) and an explicit `none` with the differing field(s) when there is no match.
- [x] 2.4 Tests in `apps/api`: the two-set Floor Press fixture (set 1 White single 20 reps; set 2 White + Yellow doubled 17 reps) round-trips exactly, set 2 is not comparable to set 1, an earlier identical set 2 is, and v1/P18 stored payloads still read.

## 3. MCP surface

- [x] 3.1 Add `log_workout`: date, optional plan triple, sessionTitle, exercises with per-set reps/kg/rpe/rir/equipment; `dry_run` preview; refusal without `confirm: true` when a log already occupies the slot; writes through `logWorkoutSession`. Add `get_comparable_sets` (read-only) over the same comparison helper.
- [x] 3.2 Update `docs/mcp-write-contract.md` (both rows, class/confirmation/retry/never columns) and the `initialize` instructions block if it names the tool count or workout writes; update the pinned-tool-count test (16 → 18).
- [x] 3.3 MCP tests: preview writes nothing, occupied slot without confirm returns `isError` naming the log, unplanned session logs, stack+kg is refused, `get_comparable_sets` returns the exact-setup match only and explains a mismatch.
- [x] 3.4 Readback must exclude the write it follows: `comparableSets` takes `excludeLogId` (threaded through `workouts.comparable` and `get_comparable_sets`), `log_workout` returns the comparable history for the sets it wrote with its own log id already excluded, and a test proves the plain read still returns both logs while the excluded read returns only the older one.

## 4. Web per-set setup

- [x] 4.1 Remove the per-exercise `bands`/`stack`/`rom` draft state in `apps/web/src/routes/workouts.tsx`; each `SetDraft` owns `loadKind` (`weight` | `bands`), its own stack, optional ROM and RIR.
- [x] 4.2 Per-set band editor: add/remove bands from the catalog, per-band doubled toggle, orientation and attachment selects, spacer stepper (0–8), optional ROM, optional RIR and cadence, one-line collapsed summary ("White single · longways · door anchor"), "copy previous set's setup" as an editable copy.
- [x] 4.3 Saved rows render their own stored setup read-only; reopening a mixed session preserves each row's setup, and a row's preview shows a joule estimate only when ROM and all band specs resolve, otherwise "estimate unavailable — setup recorded".
- [x] 4.4 Web tests (React/Vitest as the route already uses): mixed-set reopen round-trip, copy applies to one row only, band↔weight kind switch does not silently rewrite another row's stored set, RIR field persists.

## 5. Verification

- [x] 5.1 Run the repo's checks for the touched packages (shared/api/web typecheck + unit tests, `biome`/lint as configured) and `npx -y @fission-ai/openspec validate add-per-set-band-capture --strict`.
- [x] 5.2 Exercise the web logger on a disposable/local database with a synthetic plan: log the two Floor Press sets, reload, read `workouts.comparable` and the `get_comparable_sets` MCP tool, and confirm the second set reports no comparable history while an identical earlier set matches. No owner data.
- [x] 5.3 Report in the verdict: exact files changed, the commands run with results, the two-set payload as stored, and anything left out (LP3 editor, force curves, `~/Trainer` import).

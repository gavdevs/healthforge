# Proposal: add-p15-mcp-approval-contract

**Status: draft — D-v2-5** (`docs/v2-decisions-2026-12-02.md`). Recommended
default: enforce on destructive tools only, keep logging ungated. If the owner
overrules toward the research's stronger `userConfirmed`-on-logging gate, this
proposal is amended before implementation.

## Why

The v1 surface's safety model is prose: the instructions block
(`apps/api/src/mcp/server.ts:70–88`) tells the coach to confirm before
pushing, to never edit history without confirmation, and which tools are
retry-safe — but no tool parameter *enforces* any of it, and
`complete_nutrition_plan` / `complete_workout_plan` archive the active plan
on a bare call. The app-landscape research found three independent projects
converged on a real enforcement primitive — Almanac's `confirm: true` on
deletes, nutrition-mcp's `userConfirmed` gate, openGym's `dry_run` preview —
and that nobody writes the whole contract down
(`docs/research/healthforge-app-research-2026-12-02.md` §5 Q7, S9, N6).
HealthForge's surface is already deliberately small and review-shaped; this
change keeps it small and makes its rules checkable instead of advisory.

## What Changes

- **`confirm: true` on the destructive tools.** `complete_nutrition_plan` and
  `complete_workout_plan` gain a required `confirm` boolean; a call without it
  fails with `isError` explaining exactly what a completion does (archives the
  active plan; history preserved). Deletion-flavored tools that arrive later
  start with the same parameter by law.
- **`dry_run` on the plan pushes.** `push_nutrition_plan` and
  `push_workout_plan` gain an optional `dry_run: true` that validates the
  payload and returns the machine-checkable half of the owner's two-step rule:
  what would be archived (the current active plan's identity) and what the
  new row would contain (targets, per-day overrides, rationale) — writing
  nothing. With `dry_run` absent or false, behavior is unchanged: the
  previously active plan is archived in-transaction, as today.
- **A written contract is the spec of record.** `docs/mcp-write-contract.md`
  names, for every tool on the surface, its effect class (read / write /
  destructive), the confirmation it demands, its idempotency/retry behavior,
  and what it never does (photos unreachable; no invented kcal; no unmentioned
  dates). The instructions block's idempotency/refusal lines are generated from
  the same table so the block, the contract doc and the tests cannot drift
  apart; the <2,000-char budget and its unit test remain.
- **Logging stays ungated — deliberately.** `log_food`, `log_weight`,
  `log_water`, `log_fast` keep their documented idempotency and refusal prose;
  their writes are snapshot-guarded and reversible from the UI. This is the
  D-v2-5 default; the owner can flip to a `userConfirmed` gate as an amendment.
- **Coach skill updated.** `skills/health-coaching/SKILL.md` teaches the
  dry-run → propose → confirm → push loop and the `confirm` discipline for
  completions, replacing the prose-only "two-step rule" description.

## Out of scope

New tools; changing the tool set's size or shape; plan-content changes (D-v2-3
rich plans is a separate fork); auth/OAuth (single-user v1 stands); the
`userConfirmed`-on-logging variant (amendment only, per D-v2-5).

## Impact

- **Specs:** `mcp-coach-surface` — the tool-surface and instructions-block
  requirements below are modified; the contract requirement is added.
- **Code:** `apps/api/src/mcp/server.ts` (tool schemas: `confirm`, `dry_run`;
  the shared contract table feeding both the instructions block and the doc),
  `apps/api/src/mcp/mcp.test.ts` (tool-count pin and new refusal scenarios),
  `packages/shared` if the contract table lives beside the schemas;
  `skills/health-coaching/SKILL.md`; `docs/mcp-write-contract.md` (new).
- **Data:** none.

## Acceptance

Failing calls refuse with `isError` and write nothing; a dry-run returns the
archive diff and leaves both plan tables byte-identical; the instructions
block still passes its budget test and states the contract faithfully; the
existing 20-tool pin test updated for the new parameters, not new tools.

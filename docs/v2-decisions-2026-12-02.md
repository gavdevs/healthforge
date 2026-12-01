# HealthForge v2 — owner decisions before the factory build

Written 2026-12-02 from the app-landscape research paper
(`docs/research/healthforge-app-research-2026-12-02.md`, committed `8ff6453`).
Each fork below is a real scope decision from the paper's §7. Everything else in
the paper's "steal" list is either already built (status map below) or specced
in the drafted changes on this branch.

Worktree: `healthforge-worktrees/v2-research-wave`, branch
`spec/v2-research-wave` (the shared checkout is in use by another agent;
nothing there was touched).

## Status map — research asks vs. what exists

| Research item | Status |
| --- | --- |
| S2 trigram FTS5 | **Built** — `food_fts_trigram`, migration 0002 |
| S4/S5 null ≠ 0, coverage counters | **Built** — nullable cores, key-absent micros; USDA adapter keeps true `0` and drops null (`foodapi/usda.ts`); CoveragePanel + `honestyNote` (P8 finishing it) |
| S6 portions = sourced multipliers | **Built** — P12; honest empty answer included |
| S8 composite read, one call | **Built** — `get_day_status` returns totals vs plan + nudge codes |
| S10 estimate_warning | Spec'd in the v1 spec's craft notes; nothing currently calls for it — nothing to do until a derived-number field exists |
| S13 progress photos, never over MCP | **Built** — P4; unreachable over MCP is tested law |
| S1/S3/N1/N2 offline index + barcode pack | **Drafted** — `add-p14-offline-food-index` (gated on D-v2-1) |
| S9/N6 write approval contract | **Drafted** — `add-p15-mcp-approval-contract` (D-v2-5) |
| N3 bands / N5 rich plans / per-field units / N7 LP plan view / N8 composite portions | **Deferred** — forks below |

## The forks — DECIDED 2026-12-02 (owner reply, verbatim intent)

> "I'm fine if we use usda as an api thats fine. because as it continually
> updates I need it up to date. so maybe we bundle it and then run a cron job
> to keep it up to date on the github actions. band modelling is fine to
> leave for another agent but lets create another worktree and have the
> factory work on it so we can create a separate spec there. agree with d3
> middle d4 yes per field units and yes confirm only for destructive."

- **D-v2-1 — bundle: YES, plus a freshness pipeline.** The owner wants the
  index current, so the bundle is paired with a scheduled GitHub Actions
  workflow that rebuilds the artifacts from USDA and publishes them as release
  assets; a small update script pulls verified artifacts at deploy time. A
  verified-but-old artifact still serves (age surfaced) — only absent/corrupt
  degrades. The repo's GitHub remote and `ci.yml` already exist, so no new
  owner step is required. Live API-first behavior (FatSecret first when
  online) is unchanged — the bundle is the offline + first-keystroke layer.
- **D-v2-2 — bands: SEPARATE WORKTREE + SEPARATE SPEC, factory-built.**
  Numbering: bands take **P18** to avoid cross-worktree `add-pN` collisions
  (P16 = rich plans, P17 = per-field units, both in this worktree). Worktree
  `healthforge-worktrees/v2-band-equipment`, branch `spec/v2-band-equipment`,
  built by its own hc implementer session pinned to a different model than
  the wave session.
- **D-v2-3 — rich plans: middle.** `add-p16-plan-meal-structure` below.
- **D-v2-4 — per-field units: YES** (energy kcal/kJ, water ml/fl oz/cup).
  `add-p17-per-field-units` below.
- **D-v2-5 — MCP writes: confirm-only on destructive.** `add-p15` proceeds
  as drafted; logging stays ungated.

## Dispatch plan (recorded before launch)

Wave worktree changes implement sequentially in this order — each is one hc
implementer session, reviewed before the next starts at the shared files they
touch (`mcp/server.ts`, web sheets): **p14 → p15 → p16 → p17**. Bands (p18)
runs in parallel in its own worktree on a different model id. Main-wave
sessions run on the OMP default main model (`syn:large:text` → DeepSeek-V4.1-Flash);
the bands session is pinned `hf:zai-org/GLM-5.3:high`, and effective model use
is verified from session events after startup per the OMP-route audit rule.

## Previous fork text (superseded above — kept for the record)


**D-v2-1 — bundle a USDA search index + barcode GTIN pack, or stay API-first?**
**Recommend: bundle.** This reverses v1's "no seed DB" call, but the world
changed since: the P11/F9 rank order made FatSecret the live primary (a source
that can never be bundled) and the P11 doc already wrote USDA's future role —
"the offline and fast path … the fallback that answers when the network does
not". The paper's evidence: the fast apps are fast because the first keystroke
never leaves the device (openCalory: ~7 ms median, 20 MiB FTS5 catalog), and a
generics-only USDA index is much smaller than that because Branded goes only
into the kcal-only barcode pack. Cost: one build pipeline + a 20–80 MiB
artifact; the pack is either of those separately licensed — we bundle USDA
(public domain) only, OFF stays request-time forever (ODbL), FatSecret can
never be bundled (Premier terms).

**D-v2-2 — do band/equipment modelling make this wave?**
**Recommend: no — defer.** It is the only unclaimed feature in the market (no
OSS reference exists), but it is also the most expensive item on the list and
touches data model + math + UI at once. If yes, it should be its own future
phase with its own estimate-basis disclosure. Not drafted here.

**D-v2-3 — how rich is a nutrition plan?**
**Recommend the paper's middle:** named meal slots with their own targets,
items optional, plain-language rationale, per-day shape, explicit
accept/decline at check-in. Carbon proves lean works; RP proves rich-but
brittle; the middle keeps mealforge owning food/recipes/shopping (the paper
explicitly assigns those to mealforge's lane) while killing the "empty macro
card" problem. Not drafted yet — the slot-model wants your eye before specs,
because it names the Coach loop, not just fields.

**D-v2-4 — per-field unit overrides (energy kcal/kJ, water fl-oz/mL/cups) or
one global preference?**
**Recommend: add the two, keep global for everything else.** P12 already
shipped one display preference + canonical storage + one formatter. The
Cronometer refinement is worth having exactly where quantity is genuinely
different in kind; the paper's warning stands — per-field *mass* units are
madness, don't. Small change, drafted after your reply.

**D-v2-5 — the MCP write contract.**
**Recommend: enforce, don't just prose.** Today the two-step rule, refusals
and idempotency live only in the instructions block prose
(`apps/api/src/mcp/server.ts:70–88`); no tool parameter enforces anything, and
`complete_*` archives a plan with no confirmation at all. The drafted
`add-p15-mcp-approval-contract` adopts the field's convergent primitive
(Almanac `confirm: true`, openGym `dry_run`) on the *destructive* tools, plus a
written contract doc naming every tool's effect class. Note: the paper also
recommends a `userConfirmed` gate on *logging*; the draft deliberately does
not — Coach's log writes are snapshot-guarded and reversible, and Quick logging
from chat is the product. Overrule if you want the stronger gate.

## Reply template (edit what you disagree with)

> v2: d1 bundle=yes, d2 bands=no, d3 middle plans, d4 add energy+water units,
> p15 confirm-only — build.

On reply: the fork choices get folded into the specs on this branch, the branch
is handed to the factory (one OMP session per change), and this doc is updated
with the recorded answers.

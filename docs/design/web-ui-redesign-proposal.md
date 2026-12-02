# HealthForge web UI — desktop-first redesign proposal

**Status:** proposal, no code changed · **Date:** 2026-12-02 · **Scope:** `apps/web` only
**Inputs:** `docs/healthforge-spec-2026-11-29.md`, `apps/web/src/routes/*`, `docs/research/healthforge-app-research-2026-12-02.md` (§4–§6), current token set in `apps/web/src/index.css`
**Constraint change:** the web UI is no longer a client for a phone. LP3 has a native app; the browser is the owner's desktop workbench. Mobile-web feature parity is explicitly dropped as a goal (see §8.4).

---

## 1. Thesis and the decisions that follow

**The app should stop being a dashboard and become a ledger with a plan attached.**

Every mobile tracker in the survey is a vertical stack of cards that answers "how am I doing today" (§4.3: MacroFactor "dashboard-heavy, phone-first but dense"; openCalory "still a 12-column dashboard on desktop"). HealthForge's loop is not daily — it is **weekly**: Coach pushes a plan, you log against it, Sunday the check-in proposes the next one. A dashboard cannot show a relationship between two documents. A ledger can: it puts **plan and actual in the same column, on the same row, for the same day**.

So the desktop organising unit is the **week**, not the day. The day becomes a group of rows inside it. That single move is what buys everything else: per-slot targets become column headers, adherence becomes a visible delta rather than a separate page, and the check-in becomes a decision you can make without leaving the evidence.

```mermaid
flowchart LR
  subgraph before["now: 7 peer pages, one column, 672px"]
    B1[Diary] --- B2[Check-in] --- B3[Workouts] --- B4[Plans] --- B5[Progress] --- B6[Recipes] --- B7[Data]
  end
  subgraph after["proposed: three zones, one canonical vector"]
    R[Rail<br/>8 surfaces, keyboard-addressed] --> C[Canvas<br/>the week / the ledger / the editor]
    C --> I[Inspector<br/>detail for the selected row]
  end
```

### 1.1 Load-bearing decisions

| # | Decision | Why (evidence) | Cost if wrong |
|---|---|---|---|
| D1 | **Week is the unit; day is a row-group inside it.** Diary route opens on the current week with today's column expanded. | The product's loop is weekly (§7 of spec, Q5 of research: accept/decline is the highest-leverage plan field). Nobody in the market shows plan and actual on one axis. | Medium — a second nav model if the owner actually thinks day-first. |
| D2 | **Three zones: rail (nav) · canvas (work) · inspector (detail).** No modal sheet in any primary flow. | Every current interaction is a `SheetFrame` (`FoodSearchSheet`, `EntryEditSheet`, `GoalsEditor`) — a phone pattern that destroys context on a 1440px screen. | Low — the inspector can be a drawer if width is tight. |
| D3 | **The macro vector is the application's spine type.** kcal · P · C · fiber · net carbs · fat, in that order, everywhere: ledger columns, plan cell, palette preview, recipe line editor, check-in deltas. | One column order removes the re-mapping cost every time the eye crosses a card boundary. Currently the totals card, the entry row and the plan card each order macros differently. | Low. |
| D4 | **Logging is a table with inline-editable cells**, not a form. Search is a command palette (⌘K), not a sheet. | Desktop logging is keyboard work: type, ↓, ⏎, tab, `220`, ⏎. The 10-tap budget in FR-1 becomes ~4 keystrokes. | Low. |
| D5 | **Derived values look derived.** Net carbs gets a dotted rule and no fill; %DV bars get a hollow outline. Measured values get solid treatment. | Net carbs is `carbs − fiber` (minus sugar alcohols where present). Presenting it identically to a lab-measured field is a small lie repeated 3×/day. | Trivial to add, expensive to retrofit after 10k rows. |
| D6 | **Missing ≠ zero, rendered as a hatch, counted at the top.** `NULL` → hatched cell + `—`; day header carries "22 of 33 tracked". | Cronometer's stated policy (research Q2); spec §2.6 already commits to coverage. Nobody aggregates it per day — N4 in §6 is the differentiator and it is a *design* decision, not a backend one. | Low. |
| D7 | **A plan is a slot×day grid with per-slot targets; check-in is a proposal object with accept/decline/edit.** | Q5's ranked fields: named slots (1), items (2), per-day shape (3), rationale (4), accept/decline (5), floors (6). The middle of the market's range — rich enough to log from, not RP-brittle. | Medium — this is new API surface (`plan.meals[]`, `checkin.proposal`). |
| D8 | **Diet style is a plan-level modifier, not a page.** It reweights the vector (keto: net carbs promoted, sugar collapsed), changes protein floor defaults, and filters swap suggestions. | Keto is a *constraint on the plan*, not a screen. A separate "keto mode" page would fork every surface. | Low. |
| D9 | **One chart per surface, with annotations.** No card grid of sparklines, no kcal ring. | Rings and sparkline grids are the mobile-dashboard tell. A single brushable chart with plan-start / check-in markers is the desktop-native version. | Low. |
| D10 | **Support floor 1100px.** Below that, the rail collapses to 56px and the inspector becomes an overlay; below 900px it degrades but is not a design target. | LP3 native app owns small screens. Half-supporting two form factors is what produced the current `max-w-2xl` compromise. | Low, reversible. |

### 1.2 What is being kept

Not a rewrite of the visual language — the palette is good and distinctive (warm paper/graphite, pulse-teal, ember). What changes is **density, structure, and interaction model**. Kept as-is: the token names in `index.css`, `ProvenanceBadge`, `CoveragePanel`/`MicroPanel` (restructured, not replaced), the units formatter (`lib/units`), the `formatWeightGrams` dual-unit readout, and every tRPC query shape where possible.

[OPINION] Keep the Georgia display face for page titles only, and go all-in on tabular monospace for every number. A serif title over a mono ledger reads as a *record book*, which is exactly the product's claim ("what you actually ate", snapshot rule). Dropping the serif and shipping Inter-everything would make this indistinguishable from Linear, which is not a compliment here — HealthForge should look like an instrument, not a SaaS.

---

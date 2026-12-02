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

## 2. Current state audit

Measured from source, not from memory.

| Surface | Current shape (source) | Desktop cost |
|---|---|---|
| `__root.tsx` | `mx-auto max-w-2xl` column, `fixed` bottom nav, 7 items, `pb-24` | 672px of content in a 1440px window — 53% of the screen is gutter. Bottom nav is thumb-reach ergonomics on a mouse device. |
| `diary.tsx` | Stack: date nav → totals card → water/fast cards → 4 meal sections → micro panel → coverage panel | Meal slots are 400px apart, so cross-slot scanning (the actual daily question: "what's left for dinner") is impossible without scrolling. Water and fasting occupy the second-most-valuable slot on the page. Totals card re-orders macros (P/C/F) vs. entry rows (`P… C… F…` inline) vs. plan card. |
| `diary.tsx` interactions | `FoodSearchSheet`, `EntryEditSheet`, `GoalsEditor` in `SheetFrame` | Three modal overlays for the three most frequent actions. No keyboard path. Each sheet is a full focus trap for a 2-field edit. |
| `checkin.tsx` | 7 stacked cards, all at `text-2xl` weight, no decision control | Everything is equally loud, so nothing leads. The **decision** (accept/decline a proposed plan) does not exist in the UI at all — the page is read-only evidence. |
| `plans.tsx` | Active plan card + adherence table + history list | Plan and adherence are on different pages from the diary, which is the only place adherence is actionable. |
| `progress.tsx` | H1 → weigh-in form → `LineChart` → photo timeline → two-date compare | The chart is the right spine. Photos as a linear timeline is a phone pattern; desktop has room for a calendar grid. |
| `recipes.tsx` | Chef list → local mirror → mapping screen of rows | The mapping screen is already the most desktop-shaped surface in the app (914 lines, per-line search). It needs a two-pane layout, not a redesign. |
| `workouts.tsx` | Today's session checklist → volume chart → rep-max chart → recent | Fine structure; needs the same shell and one annotation layer. |
| `data.tsx` | Export/import | Becomes a settings surface, not a peer nav item. |
| `components/` | 17 files; `FoodRows`, `QuantitySheet`, `ProvenanceBadge`, `MicroPanel`, `CoveragePanel`, `TrackerCards` | ~6 survive with edits, ~5 become inspector/palette internals, 3 (`SheetFrame`-based) are deleted. Inventory in §7.6. |

Three structural faults, in order of cost:

1. **Every page is an island.** No persistent object survives navigation. Selecting a row, opening a day, then opening the plan loses all three. The inspector (D2) is the fix.
2. **One weight for everything.** `text-xl` titles and `text-2xl` numbers appear 20+ times; the pages have no hierarchy between "this is the answer" and "this is support". The redesign assigns exactly three ranks (§3.6).
3. **The phone shapes are load-bearing in the data flow** — search-as-sheet is why `FoodSearchSheet` owns its own debounce, cache write and "recently used" state. Moving search to a palette forces that state up into a query layer, which is where it belonged.

**Good bones, keep:** token naming (`--paper/--card/--ink/--pulse/--ember`), the provenance badge with nutrient count, `formatWeightGrams`'s dual-unit readout (`3.5 lb (1,588 g)`), the snapshot rule's visibility in entry rows, and the fact that every number on screen already comes from one shared zod schema — the column contract in D3 has a type to attach to.

---

## 3. Shell, navigation, keyboard

### 3.1 The frame

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ ◆ HealthForge    ‹  Mon 1 – Sun 7 Dec  ›   [ today ]      ⌘K  Search or command   ◐ ⚙    │ 56px
├───────────┬──────────────────────────────────────────────────────────┬───────────────────┤
│ LEDGER  g l│  TODAY  ·  Wed 3 Dec                                     │ INSPECTOR         │
│ Plan    g p│  ┌────────────────────────────────────────────────────┐  │                   │
│ Training g t│  │ 1,842     368 left       P 142/180  C 168/210 …   │  │ Greek yoghurt     │
│ Body    g b│  └────────────────────────────────────────────────────┘  │ 200 g · lab · 22  │
│ Recipes g r│  BREAKFAST                                    512 kcal    │                   │
│ Check-in g c│  ● Greek yoghurt      200 g   118  12   6   4   lab·22 │  kcal   118       │
│           │  ● Rolled oats         80 g   304  10  54   6   lab·18 │  P       12   g   │
│           │  + log                                                │  C        6   g   │
│           │  LUNCH …                                               │  fiber    4   g   │
│           │                                                        │  net C    2   g   │
│ ─────────  │                                                        │  fat      4   g   │
│ Settings  │                                                        │ ──────────────    │
│ ● sources │                                                        │ [ edit ] [ dup ]  │
└───────────┴──────────────────────────────────────────────────────────┴───────────────────┘
   224px                              canvas (fluid)                        360px
```

Grid: `224px | minmax(0,1fr) | 360px`, gap 0, `--gutter` padding inside canvas (24px desktop / 16px compact). Max canvas content 1180px, centred, so a 2560px monitor doesn't stretch a 7-column table to 2000px of whitespace between numbers. Rule: **tables get a max width; charts do not.**

### 3.2 Zones and their contracts

| Zone | Owns | Never owns | Collapse behaviour |
|---|---|---|---|
| **Rail** | Navigation, ambient state (API health, active plan identity, current fast timer) | Content, filters | ⌘B → 56px icon rail; below 1100px auto-collapses |
| **Canvas** | The route's primary object (week ledger, plan grid, mapping editor, chart) | Object detail | Always present |
| **Inspector** | Detail for exactly one selected object + its actions | Lists, navigation | ⌘. → hidden; below 1100px becomes a 420px overlay from the right |
| **Top bar** | Period stepper, command palette trigger, plan identity chip, density toggle | Anything per-row | Fixed, 56px |

The **inspector is the load-bearing replacement for every sheet**. Selection is a first-class route-search param (`?sel=entry:412`), so an inspector state survives reload, back-button, and a deep link from Coach ("here's the entry I logged for you" is just a URL). That is the concrete win over `EntryEditSheet`: state that a bot can address.

### 3.3 Rail items

Six primary, two utility. Fasting/water stop being cards on the diary and become *ambient rail widgets* (a running fast is a timer badge on the rail; water is a one-click `+250 ml` in the day header). This is the direct fix for "water and fasting occupy the second-most-valuable slot on the page".

| Item | Route | Key | What the rail shows without navigating |
|---|---|---|---|
| Ledger | `/` (redirect from `/diary`) | `g l` | Today's kcal remaining as a 3px progress hairline under the label |
| Plan | `/plan` | `g p` | Week number + diet-style chip |
| Training | `/training` | `g t` | Today's session name, or "rest" |
| Body | `/body` | `g b` | Weight trend arrow + rate (e.g. `↓0.4 kg/wk`) |
| Recipes | `/recipes` | `g r` | Count of `needs-mapping` recipes as a count badge — the only badge in the app |
| Check-in | `/check-in` | `g c` | A dot when a proposal is pending acceptance |
| Settings | `/settings` | `g s` | — |
| Sources | `/settings#sources` | — | Health dot: green (local + live APIs), amber (one API down, local fine), red (local DB error) |

### 3.4 Command palette (⌘K)

One input, three query families, ranked by cost to answer:

| Rank | Family | Example | Behaviour |
|---|---|---|---|
| 1 | Actions | "log 200g greek yoghurt to lunch", "start fast", "export json" | Verb grammar, matched from the current period context |
| 2 | Foods | "chick", "cottage", `0123456789012` | Local FTS5 results render *instantly* (<16ms, no spinner); live USDA/OFF arrive as a second group below with a subtle "loading" shimmer that never moves the local rows |
| 3 | Navigate | "progress", "plan wk 2" | `g`-prefixed equivalents shown as key hints |

Palette result row = one line, the canonical vector, and the provenance badge: `Greek yoghurt, 2% — Fage   [lab·22]   118  12  6  4  2  4`. ⏎ logs the default portion to the *contextual* slot (the slot the cursor was in when ⌘K opened); ⌥⏎ opens the portion popover; → opens in inspector. A 8–14 digit numeric query short-circuits to a barcode lookup and shows the pack row with a `kcal only` badge (D6/§4.5).

[OPINION] Do not build a "recently used" strip *and* a palette. The palette's empty state is the recent list; a second surface for the same data is how mobile apps end up with three ways to log a coffee.

### 3.5 Keyboard map

| Key | Scope | Action |
|---|---|---|
| `⌘K` / `/` | global | Palette |
| `g` then `l p t b r c s` | global | Navigate |
| `←` `→` | top bar / week grid | Previous/next period |
| `t` | global | Today |
| `j` `k` | any list/table | Move selection (inspector follows, no click) |
| `⏎` | selected row | Primary action (edit grams / open) |
| `e` | selected entry | Focus grams cell → type → `⏎` commits, `esc` reverts |
| `⌫` | selected entry | Delete with 5s inline undo (never a confirm dialog) |
| `a` | meal slot header | Add to that slot (palette pre-scoped) |
| `⌘.` | global | Toggle inspector |
| `⌘B` | global | Toggle rail |
| `⌘⇧D` | global | Density: compact ↔ comfortable |
| `⌘Z` | global | Undo last mutation (optimistic, scoped to session) |

Undo is the design's answer to destructive-action dialogs: a 5-second inline `undo` chip in the row's place. `⌘Z` extends that to the last 20 mutations. Deletes already require `confirm: true` at the MCP boundary (§6 of spec) — the UI never needs to ask, because it can always take it back.

### 3.6 Type ranks, density, elevation

| Rank | Use | Spec |
|---|---|---|
| R1 | Page title; the one number that answers the page | Georgia 20px/1.2 `--ink`; figure in `--font-quant` 32px/1 `tabular-nums` |
| R2 | Section heads, every row value | 11px uppercase `tracking-[0.08em]` `--ink-soft`; values `--font-quant` 13px `tabular-nums` |
| R3 | Metadata, badges, footnotes | 11px `--ink-soft`, badges at 10px with `--line` border |

Nothing else. Today's pages have at least six sizes doing R1's job.

Density is two named modes, not a slider:

| Token | Compact | Comfortable |
|---|---|---|
| `--row-h` | 30px | 38px |
| `--gutter` | 16px | 24px |
| `--font-row` | 12px | 13px |
| `--pad-cell` | 4px 8px | 8px 12px |

Compact is the default at ≥1280px — a week of food fits on one screen at 30px rows, which is the whole point of D1. Elevation is two levels only: `0` = paper, `1` = card + `1px --line`; popovers and the palette get the single shadow in the system (`0 12px 32px -8px rgb(0 0 0 / .18)`), which is the only place it appears.

---

## 4. The ledger (diary)

### 4.1 Shape: week line + one expanded day

The week is the frame, the day is the expanded column inside it. Not a 7×4 meal matrix — that is a spreadsheet, and it makes every cell too small to read a food name. The week is present as a **ribbon** (actual vs. plan, one bar per day) and the ledger beneath is the day you're standing in.

```
┌────────────────────────────────  canvas  ─────────────────────────────────┐
│  MON 1     TUE 2     WED 3      THU 4     FRI 5     SAT 6     SUN 7       │
│  ▁▁▁▁      ▁▁▁▁▁     ████▁      ▁▁▁▁      ▁▁▁       ▁▁▁       ▁▁▁         │  week ribbon
│  2,104     2,388     1,842       ·          ·         ·         ·          │  actual kcal
│  ────      ─────     ─────                                                 │  plan target tick
│                                                                            │
│  ┌─ TOTALS ────────────────────────────────────────────────────────────┐   │
│  │  368      1,842 / 2,210      P 142/180   C 168/210   fib 24/30      │   │  macro band
│  │  left     kcal               net C 144  F 61/70      water 1.4/2.5L  │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│                                                                            │
│  BREAKFAST              512 / 600 kcal        ▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁ 85%      │
│    Greek yoghurt 2%   200 g   118   12    6    4    2    4   lab·22   ⋯    │
│    Rolled oats         80 g   304   10   54    6   48    6   lab·18   ⋯    │
│  ┌ add to breakfast ──────────────────────────────────────────────────┐    │
│  │ +  ⌘K                                                            │    │  inline add row
│  └────────────────────────────────────────────────────────────────────┘    │
│  LUNCH                  0 / 700 kcal                                       │
│    …                                                                       │
│  DINNER                 0 / 740 kcal   [ plan: chilli 412 g · one tap ⏎ ]  │
└────────────────────────────────────────────────────────────────────────────┘
```

The ribbon is the smallest possible version of D1: seven bars, each with the plan target as a 1px tick so "under by 400" and "at target" are distinguishable at a glance without reading a number. Bands: `--pulse` within ±10% of target, `--ink-soft` under, `--ember` over by >10% (not an alarm — it is a fact, and the check-in is where facts become decisions). Time-off days are hatched, matching the missing-data hatch so the vocabulary stays small (§7.3).

### 4.2 Column contract

One table, reused by the ledger, the plan grid cell, the palette row, and the recipe editor (§7.1). Widths are compact mode.

| Column | Align | Width | Format | Class |
|---|---|---|---|---|
| food (+ brand, snapshot marker) | left | `minmax(220px,1fr)` | text 13px; brand 11px `--ink-soft` | measured |
| qty | right | 84px | `200 g` / `1 chop · 151 g` | measured |
| kcal | right | 64px | integer | measured |
| P | right | 48px | integer | measured |
| C | right | 48px | integer | measured |
| fiber | right | 48px | integer | measured |
| **net carbs** | right | 56px | integer, `Σ` glyph in header | **derived** |
| fat | right | 48px | integer | measured |
| provenance | right | 72px | badge `lab·22` | metadata |
| actions | right | 28px | `⋯` on hover/selection only | — |

Header typography carries the measured/derived distinction with no extra chrome: **measured headers are uppercase tracked** (`PROTEIN`), **derived headers are lowercase with a dotted `text-decoration` underline** (`net carbs`). Values inherit the treatment (derived values at `.85` opacity). One glance tells you which number in the column is a measurement and which is arithmetic — the same distinction the spec makes between a 70-nutrient lab row and a 6-field label row.

On keto (D8) the two carb columns swap rank: `net carbs` becomes the solid, wider column and `C` moves to the muted treatment, with `sugar` appearing in the expanded inspector instead of the table.

### 4.3 The macro band

Not cards. One sticky band, four rules:

1. **Remaining is the large number, consumed is the fraction.** `368 left` at 32px, `1,842 / 2,210 kcal` at 13px beside it. The question is "what can I still eat", and every app in the survey answers the other one.
2. **The band's column order is the table's column order** (D3), so `P 142/180` sits directly above the P column, `net C 144` above net carbs. No re-mapping cost, and the band can be read as a column-sum of the table below it — because it is.
3. **Target provenance is visible and clickable.** `plan · wk 3 “Cut, −0.5 kg/wk”` or `settings goals` — the band is where you learn which document you're being measured against. Clicking opens the plan week in the inspector.
4. **Over-target is a left rule and an ember value**, not a red banner. A day can be over; the check-in handles it.

Fiber and net carbs sit inside a visually inset sub-group (a 1px `--line` left border) that only appears when diet style is keto/low-carb or the owner pins it in settings — otherwise fiber appears inline and net carbs is collapsed into the C cell's tooltip. Rationale: for a balanced plan, net carbs is noise; for keto, it is *the* number. The band should not spend width on the wrong question.

### 4.4 Inline editing semantics

| Gesture | Behaviour | Data consequence |
|---|---|---|
| Click grams cell / `e` | Cell becomes a 56px input, value selected, row highlighted, band and all subtotals update per keystroke | None until commit |
| `⏎` / blur | Commit, optimistic (`diary.updateEntry`), recompute from the **stored snapshot** | History-safe: the food's per-100g never gets re-read |
| `esc` | Revert | None |
| Portion chip (`1 chop`) | Popover listing sourced portions + grams; choosing rewrites `portionName` + `grams` | Same snapshot, different multiplier |
| Swap food (`s`) | Palette in "replace" mode; picking a new food **re-snapshots** the row and keeps grams | Entry keeps `source` and a revision note in the inspector footer |
| `⌫` | Row collapses to a 5s `undo` chip, list closes the gap | Soft delete, hard delete after timeout |
| Drag handle | Reorder within a slot | `sortIndex` |

The snapshot rule is the reason edits are cheap: re-typing grams never re-resolves the food, so a log from six months ago can be corrected without inheriting today's USDA revision. The inspector shows `snapshot 2026-11-30 · lab·22` so that is visible rather than assumed.

### 4.5 Search states inside the ledger

Typing in the add row *is* the palette, scoped to the slot. Three states must be visually distinct because they mean different things:

| State | Rendering | Meaning |
|---|---|---|
| Local hit | Row appears at 0ms, no animation | From your cache — always works, no network |
| Live hit pending | Skeleton group below local, header `USDA · searching` | Network round trip in flight |
| Live hit failed | Header `OFF · unavailable` in `--ink-soft`, no rows | API down; local is unaffected (NFR-8) |
| Barcode pack row | Full row, macro cells hatched, badge `kcal only` | GTIN pack resolved name/brand/kcal and nothing else — D6 in practice |
| No portion data | Qty cell shows `no portions · type g` | Sourced-portions rule (research Q3): say it, don't guess |

The barcode-pack row is the honest version of what Chompass ships silently. It logs fine; it just refuses to look complete.

### 4.6 Micronutrient panel

Collapsed by default to a single 40px strip: `22 of 33 tracked · 11 not reported by any food · 5 under 50% DV` with a 33-cell micro-bar showing coverage per nutrient as 1px columns (solid = has data, hatch = none, fill height = %DV). That strip is the day-level honesty panel (research N4) and it is more informative than today's `MicroPanel` + `CoveragePanel` stacked.

Expanded (⌘E or click), it becomes a matrix: 33 rows in 3 columns of 11, **sorted ascending by %DV** so gaps are at the top, each row `name · value · %DV` plus a 2px bar. At or above 100% DV the bar switches to `--pulse`; below 50% it stays `--ink-soft`; not reported is hatched with `—`. No zeros anywhere that mean "unknown".

### 4.7 Slot headers, plan logging, and the empty state

A slot header is a small object, not a heading: `BREAKFAST · 512 / 600 kcal · 85% bar · [+ add] [⋯ copy to tomorrow]`. When the active plan defines items for that slot, the header carries the plan affordance: `plan: oats + yoghurt · ⏎ log`. One keystroke writes the whole slot as entries (snapshot-copied, then editable) — the desktop form of research S12 ("saved meals loggable in one tap").

Empty slot = an active add row, not `nothing logged` in a dashed box. An empty state that is also the input is one fewer click and one fewer thing to learn.

---

## 5. Plan and check-in

### 5.1 The plan is a grid, and that grid is the answer to "rich"

Slot × day. Rows are meal slots, columns are days, cells hold that slot's target for that day. The weekly total sits in a pinned right column, the plan's constraints sit in a pinned bottom strip.

```
┌──────────────────────────────────────── canvas ────────────────────────────────────────┐
│  PLAN · “Cut, −0.5 kg/wk” · wk 3 of 6   [keto]  [pushed by coach · 30 Nov]  [history ▸] │
│                                                                                        │
│              MON      TUE      WED      THU      FRI      SAT      SUN        WEEK     │
│  Breakfast   520      520      520      520      520      620      620       3,840     │
│              P38      P38 …                                                    P270    │
│  Lunch       700      700      700      700      700      800      800       5,100     │
│  Dinner      740      740      740      740      740      900      900       5,500     │
│  Snack       250      250      250      250      250        —        —        1,500     │
│  ───────────────────────────────────────────────────────────────────────────────────── │
│  Day total  2,210    2,210    2,210    2,210    2,210    2,320    2,320     15,940     │
│  Shape            ── even ──                    ── +110 on training days ──             │
│  ───────────────────────────────────────────────────────────────────────────────────── │
│  floor 1,600 · protein floor 150 g · rate cap 1.0 %/wk · net carbs ≤ 30 g/day (keto)   │
│                                                                                        │
│  Rationale  “Hold protein at 180 g while the deficit comes out of fat; carbs cluster   │
│              around Thu/Sat sessions. Weekend +110 because you train at 09:00 Sat.”    │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

Why this shape and not a richer one: research Q5 ranks the fields that make a plan feel substantive — named slots with targets (1), items (2), per-day shape (3), rationale (4), accept/decline (5), floors (6). The grid delivers 1, 3 and 6 structurally, puts 2 and 4 directly under it, and 5 on the next surface (§5.4). RP's per-meal *food* templates are deliberately not modelled — that rigidity is its documented failure mode, and mealforge already owns recipe composition.

Interactions on the grid:

| Gesture | Behaviour |
|---|---|
| Click a cell | Inline edit kcal for that slot/day; P/C/F redistribute by the plan's split rule, shown as a live delta |
| Hover a cell | `⏎ log` — writes the slot's planned items to the ledger for that day |
| Drag a cell's right edge | Copy value across consecutive days (the "weekend is higher" edit) |
| `[keto]` chip | Opens the diet-style popover, which is a *plan modifier*, not a page (§5.2) |
| `history ▸` | Inspector lists previous weeks with adherence % and the reason each closed |

### 5.2 Diet style as a plan modifier

| Style | Vector change | Defaults it moves | Search/swap effect |
|---|---|---|---|
| Balanced | none | protein 1.6 g/kg, fat 25–30% | none |
| Keto | net carbs promoted to primary carb column; sugar moved to inspector | net carbs ≤ 30 g/day, fat ↑, protein floor held | swap suggestions prefer low-net-carb foods; recipe mapping warns when a line pushes net carbs over slot budget |
| Low-carb | carbs demoted to secondary, net carbs inline | net carbs ≤ 75 g/day | same, softer |
| High-protein | protein column emphasised, floor raised | 2.0–2.2 g/kg | swap prefers P-dense |
| Custom | any vector rank order | free | none |

The style never changes what is *stored* — entries always carry carbs, fiber and sugar. It changes column rank, threshold defaults, and the swap heuristic. This is why it's a chip on the plan, not a route: a second app mode would fork every surface and every test.

### 5.3 Plan history

A week list in the inspector: `wk 1 · 92% adherence · closed · engine: −180 kcal applied` / `wk 2 · 61% · closed · declined proposal ("travel")`. Two facts per week — what happened, and what the plan did about it. That is the entire history surface; no chart of plan versions.

### 5.4 Check-in is a decision, not a report

Two panes, one screen, no scroll at 1440×900. Left: the evidence the engine used. Right: the proposal, and the three buttons.

```
┌─────────────────────── canvas ────────────────────────┬────────── right pane ──────────┐
│  CHECK-IN · wk 3 → wk 4 · window 24 Nov – 30 Nov       │  PROPOSAL                      │
│                                                        │                                │
│  ADHERENCE                                             │  kcal   2,210 → 2,030   −180   │
│  Mon 2,140 / 2,210  −70   ·                            │  P       180 →  180      0     │
│  Tue 2,410 / 2,210  +200                               │  C       210 →  190     −20    │
│  Wed 1,840 / 2,210  −370                               │  F        70 →   66      −4    │
│  Thu   —   / 2,210   not logged                        │                                │
│  …  completeness 5 / 7 days (71 %)                     │  guardrails                    │
│                                                        │  · change capped at 300 ✓      │
│  WEIGHT TREND              ┌──────────────────────┐    │  · floor 1,600 ✓               │
│  78.4 → 78.1 kg  −0.43 /wk │      ╱╲    ╱         │    │  · protein held ✓              │
│  ─────────── window ───────│────╱──╲──╱──────────│    │                                │
│                            └──────────────────────┘    │  “Intake averaged 2,180 with a │
│                                                        │   0.43 kg/wk drop — expenditure │
│  EXPENDITURE  2,610 kcal/day ± 120 (2,490–2,730)       │   is ~2,610, so −180 keeps the  │
│  measured · 6 of 14 days complete · confidence medium   │   rate at −0.5 without moving   │
│                                                        │   protein.”                     │
│  [ mark time off ]                                     │                                │
│                                                        │  [ accept ]  [ decline ]  [ edit ]│
└────────────────────────────────────────────────────────┴────────────────────────────────┘
```

Rules that make this a decision surface rather than a dashboard:

1. **The evidence pane is the audit trail.** Every number the right pane used is on the left, with its provenance (`measured` vs `formula`, per research S7). If the owner disagrees with the proposal, he can always see which input he disagrees with.
2. **Deltas, not absolutes.** The proposal is a diff against the current plan. `2,210 → 2,030 −180` is the whole argument in six characters.
3. **Guardrail hits are shown even when they didn't bind**, with a ✓ or a clamped value (`+300 (capped from +480)`). A guardrail you can't see is indistinguishable from a bug.
4. **`decline` requires one word.** A 1-line reason field, stored on the decision object, surfaced in week history. Decline is not a cancel — it is a recorded judgement, which is what makes the next proposal better.
5. **`edit` enters the same inline cell editor as the plan grid**, then accept. Edit-then-accept is one path, not a separate "custom plan" flow.

### 5.5 Proposal state machine

```mermaid
stateDiagram-v2
  [*] --> proposed: engine + coach push
  proposed --> accepted: owner accepts (or edits→accept)
  proposed --> declined: owner declines + reason
  proposed --> superseded: coach pushes a newer proposal
  proposed --> expired: window closes with no decision
  accepted --> active: becomes the week's plan (previous → completed)
  declined --> archived: plan unchanged, decision recorded
  superseded --> archived
  expired --> archived: plan unchanged, flagged "no decision"
  active --> [*]: next check-in
```

`proposed` is a persisted object with its own id — not a UI state. That matters because Coach pushes it over MCP: the same proposal must render identically whether it arrived through the bot or `pushedBy: manual`, and the accept action must be idempotent if two clients (web tab, chat) act on it.

### 5.6 Insufficient data is a first-class state

When the completeness gate fails (<80% of window days logged), the right pane does not show a proposal. It shows **what is missing and what would unblock it**: `4 of 14 days logged · no proposal this week`, plus the two actions that help (`log missing days`, `mark time off`). The engine's refusal is a designed state, not an empty card — and it is the state that proves the app isn't making numbers up.

---

## 6. The other surfaces

### 6.1 Training

```
┌──────────────────────────────── canvas ─────────────────────────────────┐
│  LOWER B · wk 3 · Thu   [rest timer 01:42 ▓▓▓▓░░░░]    [ finish session ]│
│  ───────────────────────────────────────────────────────────────────────│
│  EXERCISE            SET   TARGET     REPS   kg     RPE    VOL    ✓     │
│  Back squat          1     5 × 100    5     100    8      500    ●     │
│                      2     5 × 100    5     100    8.5    500    ●     │
│                      3     5 × 100    [ 5 ] [  100] [ 8 ]  —      ○     │
│  + add set                                                              │
│  RDL                 1     8 × 80     8      80    7      640    ●     │
│  …                                                                      │
│  ───────────────────────────────────────────────────────────────────────│
│  Planned 14 sets · done 7 · volume 4,280 kg · last week lower-B 5,110   │
└─────────────────────────────────────────────────────────────────────────┘
```

Sets are rows, not cards — a session is 14–20 rows and the whole point is comparing rep 3 to rep 2. The last session's value for the same set is ghosted in the input's right edge (`100 ← 97.5`), which is the entire progression UX: you see what you did last time while you type. `⏎` on a row's RPE commits and starts the rest timer; the timer decorates the session header, never a floating widget.

History keeps two charts (volume by muscle group, Epley rep-max per exercise) but they move into the inspector as **the selected exercise's** chart — one chart per surface (D9), filtered by what you selected rather than a page-level chart grid. Bands, if they ever land, slot in as a per-set `band_stack + rom` sub-row under the weight cell (research N3) without changing this table.

### 6.2 Body

One main chart, full canvas width, full height: raw scale dots at 20% opacity, trend line at 2px `--pulse`, trailing-14-day rate as a right-edge label, and an annotation layer for plan starts, check-ins, and time-off bands. Range brush at the bottom (30 d / 90 d / 1 y / all). A `+ weigh-in` inline field in the chart header, prefilled with today, takes the display unit and converts at submit (unchanged behaviour from `progress.tsx`).

Photos move from a timeline to a **calendar grid**: 7 columns of weeks × N rows of days, each cell a day (thumbnail if it has one, empty dot if not), so "I take one a month" is visible as gaps rather than hidden in a scroll. Compare mode pins two cells into a fixed 2×3 grid (front/side/back per date) in the inspector — no carousel, no swipe.

### 6.3 Recipes — the mapping editor

This is the one surface where the desktop version is not an improvement but a different product. Today it is a vertical list of rows with a search box each; on desktop it becomes an **editor with a live nutrition consequence pane**.

```
┌────────────────────────────── canvas ────────────────────────────────┬── consequence ──┐
│  CHILLI CON CARNE · chef recipe 1482 · 4 servings · [cooked weight]  │ PER 100 g  ▸    │
│  ─────────────────────────────────────────────────────────────────── │                 │
│  2 lbs chicken thighs   →  [Chicken thigh, raw        ▾]  907 g  ✓   │  kcal    148    │
│  1 can kidney beans     →  [Kidney beans, canned      ▾]  425 g  ✓   │  P      14.2    │
│  2 tbsp olive oil       →  [Oil, olive               ▾]   27 g  ✓   │  C       6.1    │
│  1 onion                →  [no match — search        ▾]    —   !     │  fiber   1.8    │
│  3 cloves garlic        →  [Garlic, raw              ▾]   12 g  ✓   │  net C   4.3    │
│  … 11 lines                                                          │  fat     5.9    │
│  ─────────────────────────────────────────────────────────────────── │                 │
│  9 mapped · 1 needs a food · 1 skipped      per-portion 1,182 kcal   │  ▓▓▓▓▓▓▓░░░     │
│  [ save mapping ]   reconciliation vs manual log: −14 kcal (−1.2 %)  │  P 38% C 21% F 41%│
└──────────────────────────────────────────────────────────────────────┴─────────────────┘
```

| Line state | Rendering | Action |
|---|---|---|
| Mapped | Food chip + grams, `✓` | edit either inline |
| Suggested, unconfirmed | Food chip with a dotted outline + `tab` hint | `⏎` confirms; all rows confirm at once with `⌘⏎` |
| No match | Empty chip, `!` | `s` search; `⌫` = skip line (recorded as skipped, not zero) |
| Skipped | Struck through, excluded from nutrition, still visible | `u` unskip |

The right pane is the point: every edit to a line moves per-100 g, per-portion, and the macro split bars. Removing a line is `⌫` with the same 5s undo as the ledger. "Remove line" and "swap food" from the brief are the same two keystrokes as everywhere else in the app — that consistency is the redesign's main gift to this screen. Cooked weight sits in the header as a single field; entering it flips the whole pane from per-portion to per-cooked-gram, with a one-line note of which basis is active.

### 6.4 Settings, data, and the offline artifacts

`/settings` holds what used to be `/data` plus what was scattered: units (`display: us|metric` + per-field energy kcal/kJ and water fl oz/mL/cups — research Q6), density, check-in day, engine tunables (read-only display of the constants in force, since they're tunables not claims), export/import, and **Sources**.

Sources is the surface that makes the two offline artifacts legible (research S3) instead of conflating them:

| Artifact | Shows | Job |
|---|---|---|
| Local cache | `4,212 foods · 183 recipes · 96 MB` | Everything you've ever picked — always searched first, works offline |
| USDA search index (optional bundle) | `130k foods · built 2026-11 · 22 MB` | Text → food, ~10 ms, no network |
| Barcode pack (optional) | `461k GTINs · 41 MB` | GTIN → `name, brand, kcal` only — labelled as such on every row it produces |
| Live APIs | USDA `ok · 412 ms` / OFF `degraded · 503` | Fallback for foods not in any bundle |

Each artifact has its own install/remove control and its own size. A single "offline data" toggle would recreate exactly the confusion the research note spends a page correcting.

---

## 7. Component and token spec

### 7.1 The spine: `MacroVector`

One component, five variants, one column contract. This is the thing that keeps eight surfaces from drifting apart.

```tsx
type MacroVector = { kcal: number; proteinG: number; carbsG: number; fiberG: number;
                     netCarbsG: number | null; fatG: number };            // all nullable in practice

<MacroVector variant="cell"    />  // ledger/clip row — fixed widths, derived dimmed
<MacroVector variant="band"    />  // day totals — remaining-first, targets inline
<MacroVector variant="delta"   />  // check-in — old → new with sign
<MacroVector variant="compact" />  // palette row, one line
<MacroVector variant="bars"    />  // recipe consequence pane, share-of-kcal bars
```

`netCarbsG` is `number | null` **by design**: null when fiber is unknown, because `carbs − unknown ≠ carbs`. That single type decision makes D5/D6 unrepresentable otherwise, and it propagates to the check-in (a plan with unknown fiber can't claim a net-carb target).

### 7.2 Cell states

| State | Visual | Applies to |
|---|---|---|
| measured | `--ink`, tabular | kcal/P/C/fiber/fat |
| derived | `.85` opacity, dotted header underline | net carbs, subtotals, %DV |
| missing | hatch (`repeating-linear-gradient(45°, --line 0 1px, transparent 1px 4px)`), `—` | any nutrient not reported |
| over target | `--ember` value + 2px left rule | kcal, any macro |
| stale | `--ink-soft` + `snapshot` glyph in inspector only | entries older than the food's last revision |
| pending | value at `.6` + 120ms `opacity` transition | optimistic mutation in flight |

Six states, one of which (pending) is transient. Anything else is a variant of these — resist adding an `error` *cell* state; mutation errors belong in the row's undo slot, not in the number.

### 7.3 The two reserved patterns

**Hatch = "no data exists."** One texture, used for: missing nutrients, time-off days, barcode-pack macro cells, and days with no entries in the ribbon. It is the only non-solid fill in the system, so it reads as "absent" everywhere it appears.

**Dot = "derived by arithmetic."** A `·` prefix in mono (`· 144`) marks computed values in prose contexts. In tables the dotted underline does the job.

### 7.4 Token additions

Append to `index.css` (namespaced, no palette change):

| Token | Values | Purpose |
|---|---|---|
| `--rail-w` | `224px` / `56px` | rail width, transition 140ms |
| `--inspector-w` | `360px` | inspector |
| `--row-h` | `30px` / `38px` | density |
| `--gutter` | `16px` / `24px` | canvas padding |
| `--pad-cell` | `4px 8px` / `8px 12px` | cell padding |
| `--cell-num-w` | `48px` / `56px` | numeric column widths |
| `--hatch` | the gradient above | the missing-data texture |
| `--shadow-pop` | `0 12px 32px -8px rgb(0 0 0/.18)` | palette, popovers — only shadow in the system |
| `--focus` | `2px solid var(--pulse)` + `2px offset` | visible on *every* focusable, no exceptions |

Keep `@media (prefers-color-scheme: dark)` as-is; every new surface must be checked in both. The hatch needs a dark variant (`--line` on `--card` is already low-contrast enough).

### 7.5 States that pages must implement

| State | Rule |
|---|---|
| Loading | Skeleton rows at `--row-h` with the real column widths. No spinners, no layout shift when data lands. |
| Empty | The input is the empty state (§4.7). If it must be text, it names the one action. |
| Offline | A single 24px bar under the top bar: `local data · live search unavailable`. Never a modal. |
| Mutation error | Inline in the row's action slot, with `retry`; the optimistic value reverts. |
| No plan | The ledger still works; the macro band says `settings goals` and the plan route offers `waiting for coach · push one manually`. |

### 7.6 Component inventory

| Current | Fate |
|---|---|
| `ProvenanceBadge` | Keep; add `kcal only` variant |
| `MicroPanel`, `CoveragePanel` | Merge into `MicroStrip` (collapsed) + `MicroMatrix` (expanded) |
| `FoodRows` | Becomes `MacroVector variant="cell"` + row shell |
| `QuantitySheet` | Becomes `PortionPopover` (anchored, not modal) |
| `FoodSearchSheet` | Delete; replaced by `CommandPalette` + `SearchGroup` |
| `EntryEditSheet` | Delete; replaced by inspector + inline cells |
| `SheetFrame` | Delete with the above |
| `QuickAddForm`, `CustomFoodForm`, `GoalsEditor` | Move into inspector / popovers, keep the form state modules |
| `TrackerCards` | Delete; fast/water become rail ambient + day-header control |
| `BarcodeScanSheet` | Keep for the phone-web path only, out of the desktop shell |
| `DataSourcesNote` | Absorbed into `/settings#sources` |

### 7.7 Accessibility

`role="grid"` on the ledger with real row/column indices so screen readers announce "protein, 12 grams, row 3, breakfast". Selection is `aria-selected`, and the inspector is `aria-live="polite"` on selection change only — not on keystrokes inside an editor. The palette is a `role="listbox"` with `aria-activedescendant`. Every keyboard shortcut is discoverable in a `?` sheet, because a keyboard-first app that hides its keys is a keyboard-only app for the one person who wrote it.

---

## 8. Delivery

### 8.1 What this design requires from the API

The UI proposal is mostly renderable against today's tRPC shapes. Four additions are genuinely new and should be specced before S3/S4 build:

| Shape | Needed by | Note |
|---|---|---|
| `plan.meals[]` — slot key, per-day kcal + macro targets, optional items | Plan grid (§5.1) | Today `nutrition_plans.targets` is one flat target |
| `checkin.proposal` — persisted object: id, deltas, guardrail trace, rationale, state | Check-in (§5.4/5.5) | Today `weekly.summary` returns a suggestion with no lifecycle |
| `diary.entries.sortIndex` + reorder mutation | Ledger drag (§4.4) | — |
| `foods.searchBundle(src)` — `local` / `usda-index` / `barcode-pack` source tags on results | Search states (§4.5) | Needed to render `kcal only` and offline groups honestly |

Everything else (inline grams edit, undo, inspector selection, sources panel) is derivable from existing queries.

### 8.2 Phases

| Phase | Scope | Done when | Risk |
|---|---|---|---|
| **S0 — tokens + shell** | `index.css` additions, rail, top bar, inspector frame, density toggle, router restructure (`/` `/plan` `/training` `/body` `/check-in` `/recipes` `/settings`, redirects from old paths) | Every existing page renders inside the shell with no functional change | Low. Route renames break any bookmarked `?date=` links — keep them as redirects |
| **S1 — ledger** | Week ribbon, macro band, slot headers, `MacroVector cell`, inline grams edit, portion popover, food swap, undo, micro strip/matrix | A full day logs and edits with keyboard only; totals never disagree with row sums in a snapshot test | Medium. Optimistic totals vs. server totals can drift — assert the band is computed from the same reducer as the API |
| **S2 — palette** | ⌘K, three families, barcode short-circuit, `EntryEditSheet`/`FoodSearchSheet` deletion | Logging a new food is ≤4 keystrokes; a cached food is 0 network calls | Medium. Search state moves out of the sheet — one owner for debounce/cache-write or it will double-write |
| **S3 — plan grid** | Slot×day grid, inline cell edit, diet-style chip, `plan.meals[]` | Editing a slot target updates the ledger band within one refresh | Medium — API shape above |
| **S4 — check-in** | Evidence/proposal split, guardrail trace, accept/decline/edit, proposal state machine, insufficient-data state | Accept and decline both persist a decision record and leave week history correct; a failed completeness gate renders the blocked state, not a proposal | High — the most new domain logic in the redesign |
| **S5 — recipes** | Two-pane mapping editor, line states, consequence pane, cooked-weight basis switch | A 11-line recipe maps with ⌘⏎ and reconciles within 2% of the manual log (FR-11 acceptance) | Low; the hard part exists |
| **S6 — body + training** | Chart annotations/brush, photo calendar, set rows with ghost values, inspector charts | — | Low |
| **S7 — settings/sources** | Units per-field, artifact install/remove, export | — | Low |

S0–S2 is one continuous piece of work; stopping after S2 already fixes the two worst faults (gutter, modals). S3–S4 are the reason to do this at all.

### 8.3 Performance notes

- The ledger re-renders per keystroke during a grams edit. Keep the edited vector in local state and reconcile once on commit; do not invalidate `diary.getDay` per character.
- Virtualise only above ~150 entries in a day — below that, DOM cost is noise and virtualisation costs scroll fidelity.
- Charts: aggregate in the query layer (weekly buckets beyond 90 d), never in Recharts.
- Route-level code splitting already implied by TanStack Router; the palette's food-search module must **not** be in the ledger's initial chunk if it pulls the WASM/FTS layer.

### 8.4 Explicit non-goals

Mobile-web parity (D10). Touch-first gestures. Themes beyond the existing light/dark pair. Any new gamification (streaks, badges, rings — research I4). A separate "keto mode" route (D8). Onboarding flows: single user, single install.

### 8.5 Open questions for the owner

1. **Week-first vs day-first default.** Should `/` land on *today with the ribbon above it* (proposed) or on a full week ledger with today's rows expanded? The second is a bigger commitment to D1 and better for Sunday review; the first is less disruptive.
2. **Slot names are data or config?** Plan grid rows are `breakfast/lunch/dinner/snack` today (`MEAL_TYPES`). A 5th "post-training" slot is one line of config or a schema change — which?
3. **Does `edit` at check-in mutate the proposal or create a `manual` plan?** Proposed: mutate the proposal, keep `pushedBy: coach`, record `editedBy: owner`. Cheaper, but it blurs the authority split the spec is careful about.
4. **Photo grid density.** One month per screen (≈5 rows) or a year at a glance (52 rows, thumbnails unreadable)? Proposed: month, with a year strip for navigation.
5. **Barcode-pack rows in the ledger:** allowed to log with hatched macros (proposed), or blocked until a full-vector food is chosen? Blocking is safer and worse; the research says never block, the honesty argument says never pretend.

### 8.6 One paragraph, if the rest is skimmed

Rail, canvas, inspector. The ledger's column order *is* the macro panel's column order, and it's one component. Missing data is hatched and counted; derived data is dotted and dimmed. The plan is a slot×day grid whose cells you can log from, and the check-in is a diff with three buttons — accept, decline with a reason, or edit then accept — persisted as a decision, not a screen. Search is ⌘K with local results that never wait on a network. Recipes get the two-pane editor they already deserved. Nothing is a card, nothing is a ring, and every destructive action is undoable rather than confirmed.

---

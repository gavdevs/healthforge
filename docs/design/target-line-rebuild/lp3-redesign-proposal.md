# HealthForge on the Light Phone III — redesign & UX workflow proposal

**Status:** draft for owner review · **Date:** 2026-12-02 · **Branch:** `spec/v2-design`
**Subject:** `apps/light-phone` (`com.loosewire.healthforge`), pinned SDK `gavdevs/light-sdk@251237e`
**Companion doc:** [`label-scan-food-capture-spec.md`](./label-scan-food-capture-spec.md)

---

## 1. What exists now, and what is actually wrong

Five bottom-bar sections, one store, one wheel-scrolled pane per section
(`ui.kt` `Frame`, `Sections.kt`). The owner's complaint — "UX is weak" — is not vague; the code
shows four specific faults.

| # | Fault | Evidence | Cost on the device |
|---|-------|----------|--------------------|
| F1 | **Three sections answer the same question.** Today renders plan goals, workout block and weight; Coach renders plan *and* the same workout block; Quick renders water, which Today also renders. | `Sections.kt:29–99` (Today), `:150–190` (Quick), `:262–360` (Coach); `HealthForgeStore` fetches `plans.active` + `workouts.active` for both screens | The owner scrolls the same numbers twice and can never be sure which pane is authoritative. 5 icons spend 411 dp of bottom bar on 3 jobs. |
| F2 | **The day reads as a form, not a label.** Six `MetricLine` rows + meters + water + weight + workouts in one scroll. | `Sections.kt:33–60` | Nothing is glanceable in the 2 s the owner actually gives it. Numbers have no common right edge; goals and values are glued into one string (`"1,240 / 2,300 kcal"`). |
| F3 | **Micronutrients exist server-side and never reach the phone.** `DiaryDay.totals` is `MacroTotals` (kcal/P/C/F/fiber/sugar/sodium) — `Models.kt:11–20`. The server has the full vector: `coverage.day` returns 25 FDA DV rows with a per-row `carried` honesty flag (`apps/api/src/features/coverage/service.ts`, `packages/shared/src/utils/dailyValues.ts`). | grep: no `coverage` call in the client | The homepage the owner likes is missing the half of it he asked for. |
| F4 | **Add-food has three entry points and no shared front door.** "Search" row, "Scan a barcode" row, camera key from home, "Type a barcode" row — four ways in, each with its own first screen. | `Sections.kt:104–110`, `HealthForgeHomeScreen.kt:120–160` | A label photo (the new feature) would become a fifth. |

What is *right* and must survive: cache-first render with a one-line staleness note
(`HealthForgeStore.renderCache`/`fetch`), the grams-first amount screen (`AmountScreen.kt` — the
scale is the only honest quantity), the barcode miss → typed-label ladder (`BarcodeScreen.kt`), and
the camera key claimed on every screen (27 + 80, `ui.kt:84–101`).

---

## 2. Non-negotiable constraints (restated, because the proposal is judged against them)

| Constraint | Consequence for this design |
|---|---|
| `#FFF` / `#BBB` on `#000`, 15 dp grid | Two text colours only. Any "emphasis" is a type variant or a 1 dp rule, never a fill or a box. |
| No fills, no boxes; alignment + 1 dp rules separate | The nutrition label is a *typographic* label: right-aligned numeric columns + one 1 dp rule per group. No thick label rule, no rounded chrome. |
| "Tool, not toy; glance, don't glow" | No spinners. No animation. No percentages-bar per nutrient (a wall of meters is glow). One line of status when something is in flight. |
| Nothing enumerable in a grid or a dropdown | 25 nutrient rows = one wheel-scrolled list. 4 meals = one pill row. No menus. |
| `LightBottomBar` (4 u = 61 dp) + `LightBarButton.LightIcon` (1.5f); SDK top bar 3 u = 45.7 dp, both untouched | 4 icons, `sizeUnits = 1.5f`, `contentDescription` = section name. Never fight either SDK bar's height — both are fixed by the SDK, not by this app. |
| Camera key claims 27 **and** 80 on every screen | Keep `CameraKey.CLAIMED`. Home acts on 27; every pushed screen consumes both and does nothing. |
| Nothing polls while dark | All fetches on `onStart`/`willShow`; queue flush on `willShow` only. |
| Cache-first; stale in secondary colour, never hidden | Label body renders last snapshot at `#BBB` with `"Updated 12 min ago"` in the footer. |
| `LightCodeScanner` decodes grocery symbologies only | A label photo is a *different* camera affordance — see the companion spec §3 for the honest capability answer. |

### 2.1 Panel arithmetic (the budget every screen is designed against)

| Fact | Value | Source |
|---|---|---|
| Panel | 1080 × 1240 px @ 420 dpi = **411.4 × 472.4 dp** | `light-phone-iii-apps` skill (LP3-shaped AVD) + arithmetic |
| One grid unit | **15.24 dp** | SDK `Float.gridUnitsAsDp()` = `screenWidthDp / LightGrid.WIDTH` = 411.4 / 27; `LightGrid.kt` |
| Top bar | 45.7 dp (3 u), SDK-owned — do not resize | `LightTopBar.kt` `TOPBAR_HEIGHT_UNITS = 3f` |
| Bottom bar | **61.0 dp (4 u), SDK-owned** | `LightBottomBar.kt` `BOTTOMBAR_HEIGHT_UNITS = 4f` — **verified** against pinned `gavdevs/light-sdk@251237e` |
| Body column | **365.7 dp ≈ 24 u** tall (472.4 − 45.7 − 61.0), **411 dp ≈ 27 u** wide; 0.25 u side insets → **403 dp content** | arithmetic |
| Left column (nutrient name) | 403 − 76 (amount) − 38 (%col) − 8 (gaps) = **281 dp ≈ 18.5 u** | this proposal |
| Rows per screenful (tappable) | **8** at the 44 dp touch minimum — 365.7 / 44 = 8.31, so eight rows fit with 13.7 dp to spare (was 29.3 dp at 381) | arithmetic |
| Read-only label rows | 24 dp rows: 365.7 / 24 = **15.2**, but the header, kcal hero, captions, rules and pinned footer take ≈ 173 dp on the HTML sheet, so the drawn window carries **the hero plus 8 nutrient rows** | arithmetic |

**Correction (verified against the SDK).** An earlier draft of this section carried the bottom bar as
~45.7 dp, flagged UNVERIFIED, inferred from the icon size. The pinned SDK does not do that: `sdk/ui/…/LightBottomBar.kt`
sets `BOTTOMBAR_HEIGHT_UNITS = 4f` and `barHeight = BOTTOMBAR_HEIGHT_UNITS.gridUnitsAsDp()`, and
`LightGrid.kt` resolves one unit as `screenWidthDp / 27` → 4 × 15.237 = **60.95 ≈ 61 dp**. So the body is
**365.7 dp, not 381**: 15.3 dp — two thirds of a 24 dp row, a third of a 44 dp target — belongs to the bar.
The HTML sheets use a rounded 411 × 472 canvas: Today draws a 60.96 dp bar and 365.3 dp body;
pushed Label Check has no bottom bar and a 426.3 dp body. These are design dimensions, not device measurements.

**Consequence:** Today shows the calorie hero plus five plan rows and three DV rows on opening. The
remaining 22 of the 25 DV rows and the Water / Weight / Workout lines are below the fold; the update
notice is pinned. The 44 dp capacity above is a bare-body budget for tappable lists, not Today’s layout.
The HTML sheet is a static first viewport, not a working wheel-scroll demo.

---

## 3. New information architecture: 4 sections, one job each

| Section | Job | Icon (`LightIcons`) | Absorbs |
|---|---|---|---|
| **Today** | *"How is the day going?"* — the nutrition-label homepage: kcal + macros vs plan, then the DV block. Water/weight read out as two footer lines, not their own screens. | `HOME` | today's Quick water/weight lines, Today's workout *summary line* |
| **Log** | *"What did I just eat?"* — one capture front door (search · barcode · label photo), recents, and what is already in the day. | `SEARCH` | Log, plus the capture entry points currently scattered in `Today`/`Quick` |
| **Body** | *"Am I on track?"* — weight series + trend, water detail with the three glass buttons, workout week completion. | `LIST` | Quick, Today's weight block, Coach's workout block |
| **Plan** | *"What has Coach asked of me?"* — active nutrition plan (targets, floor, rate, rationale) and the workout block, read-only. | `COMPOSE_MESSAGE` | Coach |

Dropping from 5 to 4 icons is deliberate: 411 dp / 4 = 102 dp per target versus 82 dp at five, and the
removed section was a duplicate (§1 F1). [OPINION] Five is still legal; four is honest.

```mermaid
graph TD
  S[Server setup<br/>first run only] --> T[Today · label]
  T -->|icon| L[Log]
  T -->|icon| B[Body]
  T -->|icon| P[Plan]
  T -->|camera key 27| C[Capture]
  L -->|row| C
  C -->|mode: barcode| SC[Scanner<br/>LightCodeScanner]
  C -->|mode: label| LC[Label photo<br/>camera + confirm]
  SC -->|found| A[Amount · grams + meal]
  SC -->|miss| BD[Barcode miss<br/>photo · typed label · rescan]
  BD -->|photo| LC
  BD -->|typed| DR[Draft food<br/>per-100g, typed]
  LC -->|confirm| A
  DR -->|save| A
  A -->|log| T
  L -->|search hit| A
  T -->|Server text button| S
```

Everything still ends in exactly one place: **AmountScreen** (grams, then meal, then log). No new
screen may create a food and log it without passing through it — that is what keeps "1 portion"
honest.

### 3.1 Screen inventory after the change

| Screen | Type | Wheel-scrolled | Camera key 27 | Notes |
|---|---|---|---|---|
| Today (label) | section | yes | opens Capture | the only screen where 27 *acts* |
| Log | section | yes | opens Capture | search text field is a `TapRow` → `TextEditorScreen` |
| Body | section | yes | consumed, no-op | |
| Plan | section | yes | consumed, no-op | |
| Capture | pushed | no (3 rows) | consumed | mode pill: Barcode / Label |
| Scanner | pushed | no | **re-opens nothing** — consumed | full-screen `LightCodeScanner`, pops with a code |
| Barcode miss | pushed | yes | consumed | ladder: label photo → typed per-100g → rescan |
| Label photo | pushed | yes | consumed | see companion spec §4–5 |
| Amount | pushed | yes | consumed | grams + meal pill row |
| Server setup | pushed | yes | consumed | unchanged |

---

## 4. Today: the nutrition-label homepage

The owner likes the totals homepage; the redesign keeps it and makes it *read* like the printed label
he already knows how to parse. Three rules govern it:

1. **One right edge per numeric column.** Values right-align in a 5 u column, percentages in a 2.5 u
   column. A row is `name ......... value  pct`. Nothing is glued into a sentence.
2. **Two bases, labelled once each.** Energy + macros compare against **the plan** (that is the
   question the owner asks); micronutrients compare against **the FDA Daily Value** (that is the only
   reference the data can honestly support — `DAILY_VALUES` is exactly that table). Each group carries
   one caption line stating its basis, in `#BBB`.
3. **`null` is a word, never a zero.** A nutrient that no logged food carried reports `not tracked`;
   a nutrient with a plan target but no intake reports `—`. This is upstream policy
   (`COVERAGE_HONESTY_NOTE`, `coverage/service.ts`) and it is the single thing that makes the block
   trustworthy enough to look at daily. The count of untracked rows is stated once, never per row.

### 4.1 Wireframe (411 × 472 dp, drawn to scale in grid units)

```
┌ 45.7 dp SDK top bar (3 u) ──────────────────────┐  ← owned by LightTopBar, untouched
│ TODAY                              [Server]     │
├─────────────────────────────────────────────────┤  body 365.7 dp
│ NUTRITION · WED 2 DEC                           │  Heading (Detail, #BBB, upper)
│                                                 │
│ Calories                        1,240  54%      │  Heading variant, #FFF
│                                  2,300 plan     │  Detail, #BBB
│ ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬░░░░░░░░░░░░░░░░░░     │  1 dp Meter — the only meter here
│                                   540 left      │  Detail, #BBB
│ ─────────────────────────────────────────────── │  1 dp Rule
│ % OF PLAN                                       │  caption, Detail, #BBB
│ Protein                            42 g   84%   │  24 dp row (read-only)
│ Carbohydrate                      120 g   44%   │
│   Fiber                             9 g   32%   │  indented 1 u
│   Sugars                           28 g    —    │
│ Fat                                38 g    —    │
│ ─────────────────────────────────────────────── │
│ % OF DAILY VALUE · 14 of 25 tracked             │  caption with the honesty count
│ Sodium                          1,850 mg   80%  │
│   Saturated fat                    11 g   55%   │
│   Cholesterol                       —   not tr. │  #BBB, em dash in the value column
│                                                │  below fold: remaining DV rows, then Water / Weight / Workout
│ Updated 4 min ago                                │  footer notice, #BBB
└─────────────────────────────────────────────────┘
│  [HOME]      [SEARCH]      [LIST]      [COMPOSE] │  61 dp LightBottomBar (4 u), icons 1.5f
└─────────────────────────────────────────────────┘
```

### 4.2 Column and type spec

| Element | Width | Variant | Colour | Rule |
|---|---|---|---|---|
| Nutrient name | `weight(1f)` (≈281 dp) | `ParagraphWide` | `#FFF` | one line, ellipsis; sub-nutrients prefixed with 2 spaces, not a bullet |
| Value | 5 u = 76 dp, `TextAlign.End` | `ParagraphWide` | `#FFF` | number + unit, unit in `Detail`/`#BBB` so digits dominate |
| Percent / status | 2.5 u = 38 dp, `TextAlign.End` | `Detail` | `#FFF` when carried, `#BBB` when not | `84%` · `—` · `not tr.` |
| Group caption | full | `Detail`, uppercase | `#BBB` | exactly one per basis group |
| Row height | — | — | — | read-only rows `heightIn(min = 23.dp)`; **no** 44 dp minimum because nothing is tappable. Tappable rows (Log list, Body) keep 44 dp. |

Percent formatting: `Math.round(pct)` with a `%`; below 1 % show `<1%`; limits (sodium, saturated fat,
cholesterol) get no cap-style emphasis — a limit at 55 % is not "good" and the app must not colour it.

**Rejected:** a 2 dp "label" rule under Calories. It reads as a fill and it fights "1 dp rule only".
[OPINION] The 1 dp rule plus 0.5 u of air separates the kcal block just as clearly.

### 4.3 Row order (the 8-row window is the argument)

| # | Row | Why here |
|---|---|---|
| 1 | Calories vs plan + remaining | the only number the owner checks in a doorway |
| 2 | Protein | the plan's binding constraint (protein floor is a first-class plan field, `NutritionPlan.proteinFloorG`) |
| 3 | Carbohydrate, Fiber, Sugars | label order; fibre is the one carb sub-row with a DV |
| 4 | Fat (+ Saturated fat) | label order; saturated is a *limit* and belongs with sodium |
| 5 | Sodium | the only limit the owner can actually move in a day |
| 6 | Calcium, Iron, Potassium, Vitamin C, Vitamin D | the five micros that change a food choice |
| 7 | remaining 19 DV rows | completeness, not the glance |
| 8 | Water · Weight · Workout · footer | "everything else", three read-only lines, never sections |

### 4.4 Data contract (server work this needs)

| Need | Source today | Change |
|---|---|---|
| kcal, macros, goals | `diary.getDay` → `DiaryDay.totals` / `goals` | none |
| 25 DV rows + per-row `carried` | `coverage.day` (`apps/api/src/features/coverage/router.ts`) — **already exists, tRPC, no MCP exposure by design** | none server-side; **new client read** |
| one-line workout completion | `workouts.active` → `WorkoutView.completion` | none |
| water / weight | `trackers.waterDay`, `weight.series` | none |

So the homepage is a client change plus one new cached read: `ReadCache` gains a `coverage:<date>` route
alongside `todayRoute`, written in the same `fetch()` pass so the label never renders half-fresh. The
client model is a new `CoverageDay` (`rows: List<CoverageRow>`, `carriedCount`, `referenceCount`,
`honestyNote`) mirroring `CoveragePayload`. No `@Serializable` field may be required — the server may
add rows.

### 4.5 States

| State | Render |
|---|---|
| Cache exists, network in flight | full label in `#FFF` + footer `Updating…`; numbers are not dimmed for a routine refresh |
| Fetch failed, cache exists | full label + footer `Offline · last read 09:12`. Never an error block. |
| No cache, fetch failed | `No data — check the server and network` in the body, one line, plus `Server` still reachable from the top bar |
| Day has no entries | label renders with `0` kcal and every row `not tracked`; a single line under the caption: `Nothing logged yet — camera key to add the first food` |
| Plan absent | `% OF PLAN` caption replaced by `% OF DAILY VALUE` for macros too, and the kcal line reads `1,240 kcal` with `Goals from settings` |

---

## 5. Log: one capture front door

Today the four ways in are four different first screens. Replace them with a single **Capture** screen
— a two-option pill row and nothing else — reached from the camera key (27) anywhere, or from the top
of Log.

```
Capture                               (top bar: "Add food", Back)
──────────────────────────────────────
[ BARCODE ]        [ LABEL PHOTO ]        ← PillRow, 44 dp, 1 dp border, filled selected
Search by name                      ›     ← TapRow → TextEditorScreen (the 4th path, unchanged)
Type a barcode                      ›     ← TapRow, digits only, skips the camera
```

| Path | Cost to the owner | Accuracy | Honesty gate |
|---|---|---|---|
| Search + grams | 3 taps + a keyboard | typed entry with a stated portion ≈ 90 % within ±20 % of true kcal (Chompass benchmark, research §Q3) | none needed — the portion is the accuracy |
| Barcode → cached food | 1 key press | exact when the row is right; label-tier rows carry only what the label carried | provenance badge + `nutrientCount` shown on Amount |
| **Label photo** | 1 key press + review | between typed and photo-only; see companion spec §1 | **always a confirm screen, never auto-commit** |
| Typed per-100 g (existing Draft) | a keyboard, six fields | as good as the owner types | the barcode is kept against the row |

Rationale for a *screen* rather than two buttons: the camera key is the only hardware affordance the
owner has while standing in a kitchen, and a mode must be chosen *before* the preview opens — the
scanner cannot tell a nutrition panel from a barcode and will sit there not decoding. Choosing the mode
first is what keeps the "one line of status, no spinner" promise.

[OPINION] The mode pill is the only place in the app where a pill row selects *a modality* rather than
a filter; it earns its place because the alternative is a hidden long-press or a second camera screen.

---

## 6. Body: the three tracker jobs, one pane

| Block | Row shape | Notes |
|---|---|---|
| Weight | `Weigh in · 82.4 kg` `TapRow` → editor; then the last 4 entries as `KeyValueRow` | trend line `−0.3 kg/week` in `#BBB` under the latest; weight is the only field that takes the display unit and converts at submit (units rule, research §Q6) |
| Water | `Today 1.25 / 2 L` + the existing 1 dp `Meter` + three glass buttons | the 250 / 500 / 750 buttons stay equal-weight in one row, 44 dp — they are the one place large targets are correct because they are *not* enumerable data |
| Workout | plan name + `2 of 4 done` + the next two sessions, `✓`/`·` prefixed | the full session list and exercises live in Plan; Body shows only what is due |

Nothing here is new data — it is the existing Quick + Today-weight + Coach-workout code moved, with the
duplication deleted. `Meter` stays a 1 dp rule with a filled segment; no ring, no card.

---

## 7. Plan: read-only, and say so

| Row | Content |
|---|---|
| Plan identity | `plan.name` (one line, ellipsis) · `weekStart` |
| Targets | `2,300 kcal · 180 P · 230 C · 70 F` — one line, `Heading` variant |
| Floors / rate | `Protein floor 160 g` · `Rate goal −0.4 kg/week`, each only if present |
| Rationale | `Diagnosis` paragraph, `#BBB`, full text — Coach's own words, never paraphrased |
| Workout block | plan name, `week 3 · 2 of 4 done`, sessions with date + title + exercise summary |
| Footer | `Coach writes in BrightHermes. This pane reads what he pushed.` |

No accept/decline: the plan is pushed, not proposed (research §Q5 ranks accept/decline as the
highest-leverage plan field, but adding it here would need a server mutation that does not exist —
flag it as a v2 candidate, do not fake it with a local button).

---

## 8. Interaction contract (unchanged rules, restated as a checklist)

| Rule | Where it lives now | Keep / change |
|---|---|---|
| Camera key 27 + 80 claimed on every screen | `ui.kt` `CameraKey` + `NativeScreen.onKeyDown/onKeyUp` | **keep verbatim** |
| Only Today acts on 27; a pushed screen consumes both and does nothing | `HealthForgeHomeScreen.willShow` sets `cameraKeyAction` | keep — but Today now opens **Capture**, not the scanner |
| Wheel notch → the pane's `ScrollState`, per-screen scroll map | `NativeScreen.scrolls` | keep; label, Log, Body, Plan each keep their own offset |
| Screen state in class-level `private var … by mutableStateOf`, never `remember` | `BarcodeScreen`, `AmountScreen` | mandatory for the new Label screen — the confirm screen pushes the text editor per field |
| No spinner; one line of status | `FooterNotice`, `TodayState.status` | keep; the label photo's upload state is a footer line, not a progress bar |
| Nothing polls while dark | `willShow`/`willHide`/`onAppPause` | keep; the offline label queue flushes only in `willShow` |

---

## 9. Code deltas (shape, not implementation)

| File | Change |
|---|---|
| `Sections.kt` | split into `TodayLabelSection.kt` (new, ~200 lines), `LogSection`, `BodySection`, `PlanSection`; delete `QuickSection` and the duplicate workout block |
| `ui.kt` | add `LabelRow(name, value, pct, carried, indent)` and `GroupCaption(basis, tracked, total)`; `MainSection` enum → 4 entries; `MainNavigation` → 4 icons |
| `Models.kt` | add `CoverageDay`, `CoverageRow` (all fields defaulted) |
| `ReadCache.kt` | add the `coverage:<date>` route + serializer |
| `HealthForgeStore.kt` | one more `attempt(...)` in `fetch()`; `TodayState.coverage`; expose `untrackedCount` for the caption |
| `CaptureScreen.kt` (new) | pill row + two `TapRow`s; no state |
| `ScanScreen.kt` | unchanged except the title and that it is reached from Capture |
| `LabelScanScreen.kt` + `LabelConfirmScreen.kt` (new) | companion spec §4–5 |

Estimated net: −300 lines of duplicated section code, +450 lines of new screens. No new Gradle
dependency (see companion spec §3.2 — the *only* place a dependency question arises is the camera
capture, and the answer there is "inside the SDK", not "in the app").

---

## 10. Phasing

| Phase | Scope | Why this order |
|---|---|---|
| **P1** | 4-section IA; label homepage with macros + `coverage.day`; Body/Plan consolidation | pure client, no server change, immediately fixes F1–F3 |
| **P2** | Capture screen; camera key → Capture; Barcode-miss ladder gains "photograph the label" | one screen, sets up the feature |
| **P3** | Label photo end-to-end (SDK capture capability + server extraction + confirm) | the companion spec; gated on §3.2 option A |
| **P4** | MCP `create_custom_food` from a confirmed label draft | secondary path, no device work |

---

## 11. Acceptance criteria (testable on device; none of these were run for this document)

| AC | Check | Evidence |
|---|---|---|
| AC1 | 4 icons, `sizeUnits = 1.5f`, each with a section `contentDescription`, no wrapped labels | screenshot + `uiautomator dump` bounds (icon bounds are the 48 dp target — measure white-pixel extents, per the skill) |
| AC2 | Label rows share one right edge for value and percent columns across all 25 rows | parse the XML: every `percent` node's `right` is identical ±1 px |
| AC3 | `not tracked` appears for a nutrient no logged food carried; never `0%` | seed a day with one label-tier food, read the caption count |
| AC4 | Body column is symmetric: main sections 0.25 u each side, detail screens 1 u each side; top bar reads 45.7 dp and bottom bar 61 dp on device | XML bounds, main body / top bar / bottom bar measured separately |
| AC5 | Camera key on Body and Plan does nothing visible and never opens LightOS's camera | keyevent 27 on each section |
| AC6 | Airplane mode with a warm cache renders the full label + `Offline · last read` | screenshot |
| AC7 | Wheel scrolls only the active pane; section switch preserves each pane's offset | manual, real hardware (stock AVD cannot inject 317/318) |
| AC8 | No new declared Gradle dependency in `:app` | `:app:lightSdkValidateDependencies --rerun-tasks` throws on violations |

---

## 12. Risks and open questions

| # | Risk | Mitigation |
|---|---|---|
| R1 | `coverage.day` walks every diary snapshot in the window on each call (`coverage/service.ts` `assemble`) — fine at 10–20 entries/day [UNVERIFIED: no measurement] | cache the payload per date in `ReadCache`; it only changes on a write |
| R2 | Two bases (`% plan`, `% DV`) could confuse | the captions are explicit and appear once per group; if the owner finds it noisy, collapse the macro group to `% plan` only and hide the DV caption [OPINION] |
| R3 | Four sections vs the owner's five | reversible: the IA is an enum and a list of four icons |
| R4 | The label photo path depends on an SDK capability that does not exist yet | companion spec §3.2 presents three options and the cost of each; P1–P2 ship without it |
| Q1 | Should `Water` stay on Today or move wholly to Body? (currently proposed: one read-only line on Today, logging in Body) | owner |
| Q2 | Is 25 DV rows wanted, or the 12 that matter? | owner — the full list is one scroll and honest; 12 is faster |
| Q3 | Show label `%DV` as printed on a product, or HealthForge's own DV table? | **recommend never importing a product's printed %DV** — labels use the 2016 table with added-sugars; mixing two references is how a diary lies |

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
| `LightBottomBar` + `LightBarButton.LightIcon` (1.5f), SDK top bar 3 units ≈ 45.7 dp untouched | 4 icons, `sizeUnits = 1.5f`, `contentDescription` = section name. Never fight the top bar's height. |
| Camera key claims 27 **and** 80 on every screen | Keep `CameraKey.CLAIMED`. Home acts on 27; every pushed screen consumes both and does nothing. |
| Nothing polls while dark | All fetches on `onStart`/`willShow`; queue flush on `willShow` only. |
| Cache-first; stale in secondary colour, never hidden | Label body renders last snapshot at `#BBB` with `"Updated 12 min ago"` in the footer. |
| `LightCodeScanner` decodes grocery symbologies only | A label photo is a *different* camera affordance — see the companion spec §3 for the honest capability answer. |

### 2.1 Panel arithmetic (the budget every screen is designed against)

| Fact | Value | Source |
|---|---|---|
| Panel | 1080 × 1240 px @ 420 dpi = **411.4 × 472.4 dp** | `light-phone-iii-apps` skill (LP3-shaped AVD) + arithmetic |
| One grid unit | **15.24 dp** (3 u = 45.72 dp) | SDK top bar = 3 units ≈ 45.7 dp at 420 dpi (skill) |
| Top bar | 45.7 dp (3 u), SDK-owned | skill — do not resize |
| Bottom bar | ~45.7 dp [UNVERIFIED — `LightBottomBar` height not measured here] | inferred from icon 1.5 u + vertical padding |
| Body column | **≈ 381 dp ≈ 25 u** tall, **411 dp ≈ 27 u** wide; 0.25 u side insets → **403 dp content** | arithmetic |
| Left column (nutrient name) | 403 − 76 (amount) − 38 (%col) − 8 (gaps) = **281 dp ≈ 18.5 u** | this proposal |
| Rows per screenful | ~8 at the 44 dp touch minimum | 381 / 44 |

**Consequence:** the homepage is an 8-row window onto a 25-row label. That is fine *only* if the
first 8 rows are the ones that matter and the rest is a predictable scroll. Ordering is therefore a
design decision, not a data-dump — §4.3.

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

<!-- section:end -->


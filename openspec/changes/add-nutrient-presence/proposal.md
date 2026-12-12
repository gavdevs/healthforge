# add-nutrient-presence

Status: draft — owner directive 2026-12-11. Verified on `main` (`a9acc94`): quick-add totals sum
`?? 0` for sugar and sodium (`diary/service.ts:542`), `MacroTotals` carries plain numbers
(`:251`), and only the single-entry detail distinguishes "reported" sodium (`sodiumReportedMg`) from
a default zero. So a dinner of four vendor panels that publish four macros reports **0 mg sodium for
the day** — a measured-looking zero for a nutrient nobody measured.

## Why

An unknown read as a zero is the one nutrition error that compounds: sodium and sugar are the numbers
a plan is adjusted against, and the app currently cannot tell "this vendor did not publish sodium"
from "this food has no sodium". The same conflation exists for sugar alcohol, which for a
xylitol-sweetened dessert is the difference between 12 g of carbohydrate and 2 g of net carbohydrate —
today it survives only because the owner writes the arithmetic into the entry's name string.

The data model already knows the answer for macros: `knownNutrition` counts how many entries
contributed to each total (`{amount, count}`). This change extends that idea to every reported
nutrient, at every aggregation level, and stops every `?? 0` on the write path.

## What Changes

- **Polyols are a first-class food nutrient.** `foods.sugar_alcohol_g` (nullable) joins the per-100g
  core, is counted in `nutrientCount`, is carried in entry snapshots, and scales with grams like any
  other value. The polyol micro key stays readable for older rows (precedence: the column wins).
- **Absent means unknown, everywhere.** `QuickAddSchema` loses its `sugarG: 0` default; quick and
  food snapshots record presence per nutrient; `sugarG ?? 0` and `sodiumMg ?? 0` disappear from the
  diary service.
- **Totals carry their coverage.** The day, meal and entry totals SHALL report, for every nutrient,
  `{ value, knownCount, entryCount }` — `value: null` when no entry reported it — so the honesty panel
  is computed from the same numbers the API returns instead of a separate client-side guess.
- **Every surface reads the same coverage**: the web diary (partial-known panel), MCP
  (`get_diary_day`, `get_day_status`), and the device contract (`device.days`) as additive fields.
- **Device contract stays backward compatible.** New fields are additive and optional; the contract
  revision moves once, and an older client that ignores them keeps today's behaviour.

## Out of scope

- Re-deriving micros for rows already logged (no source to recover).
- Energy-from-macros recomputation or Atwater checks.
- A new units model; values stay canonical (g, mg).
- Light Phone UI work beyond rendering the coverage it already receives (tracked in the LP3 repo).

## Impact

- `packages/shared`: `Per100gSchema` + `sugarAlcoholG`; `MacroTotals`/coverage types;
  `QuickAddSchema` default removal.
- `apps/api`: additive migration `foods.sugar_alcohol_g`; `diary/service.ts` aggregation, snapshot
  builders, `getEntryDetail`; `device` contract mapping; `mcp` `get_day_status` and `log_food`.
- `apps/web`: partial-known panel reads the coverage object.
- Risk: this is the only change in the set that touches the device contract. It is additive by
  construction and pinned by a contract test.

## Acceptance worked example

Four vendor-panel quick entries (macros only) plus one Menchie's Carbolite row (polyols 12 g,
potassium 210 mg). `get_diary_day` reports `sodiumMg: {value: null, knownCount: 0, entryCount: 5}`,
`sugarAlcoholG: {value: 12, knownCount: 1, entryCount: 5}` and a net-carb figure that subtracts the
polyols. The web panel says "sodium: not published by 5 of 5 entries" instead of 0. `device.days`
carries the same coverage and an older Light Phone build still renders kcal and macros unchanged.

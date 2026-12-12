# add-custom-food-micros

Status: draft — owner, 2026-12-11: _"the custom added food from HealthForge [should] show all of the
data"_.

## Why

Measured on the live server: today's four dinner rows come back from `device.days` as
`quantityKind: "quick"` with `kcal` only and `micros: 0`. They were logged as quick adds, and a quick
add in HealthForge carries seven numbers and nothing else — so there is no micronutrient data to show
on the phone, and no amount of phone work can invent it. The phone shows kcal and macros for these
rows and correctly reports nothing else.

The fix is upstream of the phone: a custom food logged in HealthForge should be a **food** with a
full nutrient vector, logged as a food-backed entry, so the device contract carries the micros the
owner entered.

## What changes

- `CustomFoodInputSchema` (and `foods.createCustom`) accept an optional `micros` vector in the
  existing `MicroVector` shape, in addition to the five core values it takes today.
- A custom food logged to the diary produces an entry whose `snapshot` keeps the whole vector, so
  `device.days` returns `micros` for it exactly as it already does for broccoli (58 keys).
- The MCP `create_custom_food` tool takes the same optional vector, so Coach can create one.
- Provenance stays `user`; nothing is deduplicated against USDA or OFF.

## Out of scope

- Any change to quick add: a quick add is still seven numbers, and still has no micros. That is
  honest, not a bug.
- Backfilling micros onto existing quick-add rows — there is nothing to backfill from.
- Recipes, photos, label OCR.

## Worked example

A custom food "Mo' Bettahs Pūlehu Chicken, 4 oz" is created with kcal 150, protein 26, carbs 0, fat 6
and a micro vector containing sodium, potassium and cholesterol. It is logged to dinner. `device.days`
for that date returns the entry with `quantityKind: "grams"`, the totals, and those three micros.
Lightfare renders them on the entry's detail panel.

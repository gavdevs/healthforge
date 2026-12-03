# Rebuild HealthForge web dashboard and Light Phone III

## Why

Use the selected dark Target Line desktop prototype and the roomier
nutrition-label Light Phone III design as the implementation references.

## What changes

- Replace the web dashboard presentation, keeping existing routes and actions.
- Rebuild LP3 Today and section navigation around existing logging, body and
  plan functions; preserve existing server settings and barcode scan workflows.
- Extend carbohydrate read data additively. Web day and selected meal summary
  net carbs use displayed Total carbs minus displayed Fiber, with no deduction
  for sugar alcohols. Light Phone and per-food calculations are unchanged.
- Reference snapshots are in `docs/design/target-line-rebuild/`.
- The web dashboard uses additive reported subtotals and per-field counts.
  LP3 Today reads the same diary endpoint but continues to use the strict
  `reportedTotals` and `carbDetails`, so mixed days may still show blanks on
  the phone. It ignores the additive fields; no LP3 code or cache changes.

## Out of scope

Label-photo capture and OCR, SDK changes, unrelated desktop pages, publishing,
deployment, installation on a physical phone, and production-data migrations
that fabricate or rewrite nutrient values.

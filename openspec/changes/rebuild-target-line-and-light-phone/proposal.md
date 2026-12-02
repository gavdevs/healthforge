# Rebuild HealthForge web dashboard and Light Phone III

## Why

Use the selected dark Target Line desktop prototype and the roomier
nutrition-label Light Phone III design as the implementation references.

## What changes

- Replace the web dashboard presentation, keeping existing routes and actions.
- Rebuild LP3 Today and section navigation around existing logging, body and
  plan functions; preserve existing server settings and barcode scan workflows.
- Share carbohydrate rules and extend nutrition data additively if needed.
- Reference snapshots are in `docs/design/target-line-rebuild/`.

## Out of scope

Label-photo capture and OCR, SDK changes, unrelated desktop pages, publishing,
deployment, installation on a physical phone, and production-data migrations
that fabricate or rewrite nutrient values.

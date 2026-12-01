# Proposal: add-p17-per-field-units

**Status: owner-approved 2026-12-02 — D-v2-4** (`docs/v2-decisions-2026-12-02.md`):
per-field unit overrides for exactly two fields — energy (kcal/kJ) and water
(ml/fl oz/cup) — on top of the P12 single display preference. Mass stays
global; the research's warning stands ("per-field mass units are madness").

## Why

P12 shipped one display preference (`us` | `metric`) with canonical storage
and one formatter module. The Cronometer refinement (research §Q6, S-set) is
worth having only where the quantity is genuinely different in kind: a
lifter reads energy in kcal while a physicist wants kJ; a cook thinks in
cups while the water goal is ml. Two fields, two small overrides — pinned to
the existing formatter so no screen does its own arithmetic and the two
preferences can never disagree at rest (storage stays kcal and ml).

## What Changes

- **`units` gains two per-field rows**: `energy: 'kcal' | 'kj'` (default
  `kcal`) and `water: 'ml' | 'floz' | 'cup'` (default derives from the
  display preference: `us` → `floz`, `metric` → `ml`) in settings, exposed as
  procedures beside `getUnitsDisplay`, set from the Progress page's units
  block. `cup` is the US legal cup already in P12's constants (236.6 ml).
- **`units.ts` gains two formatters** (`formatEnergyKcal`, `formatWaterPref`)
  honoring the overrides; every energy readout (day totals, plan cards,
  weekly summary lines) and every water surface (card, goal, history) uses
  them. The secondary-exact-value convention of P12 continues:
  "500 kcal (2,093 kJ)" when the override says kJ.
- **Weigh-in, tape, grams, cooked-weight inputs: nothing.** Canonical
  storage unchanged; no input anywhere is converted by a preference; the
  LP3-light-second-number rule stays.

## Out of scope

Per-field mass units (explicitly rejected); auto-detection from locale
(research I6: nobody credible does it); changing kcal storage or the engine
(all math stays kcal internally); LP3 client work.

## Impact

- **Code:** `packages/shared/src/utils/units.ts` (+ tests),
  `packages/shared/src/schemas/settings.ts`,
  `apps/api/src/features/settings/{service,router}.ts`,
  `apps/web/src/lib/{units,trackers}.ts`, diary + progress + weekly web
  surfaces for the two readouts.
- **Data:** no schema change — the `units` settings row grows two fields; a
  pre-P17 `{display, weight}` row still parses (defaults derive).
- **Tests:** formatter units for the six display combinations; settings
  round-trip; a logged day renders identically modulo the two fields under
  every combination.

## Acceptance

Switching water to `cup` renders "3 cups (710 ml)" on the card while the
underlying goal stays ml and the PWA logs grams untouched; switching energy
to `kJ` renders day totals in kJ with the exact kcal secondary while the
engine, plan pushes and MCP payloads stay kcal.

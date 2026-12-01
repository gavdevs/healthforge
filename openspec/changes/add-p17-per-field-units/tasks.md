# Tasks: add-p17-per-field-units

Small; no API shape changes beyond the two settings fields.

## 1. Shared

- [ ] `schemas/settings.ts`: `unitsEnergy` (`kcal`|`kj`, default `kcal`),
      `unitsWater` (`ml`|`floz`|`cup`, default from display) in the `units`
      row; pre-P17 rows parse with derived defaults.
- [ ] `units.ts`: `formatEnergyKcal` (kJ = kcal × 4.184, exact-rate secondary),
      `formatWaterPref` (cup = 236.5882365 ml per P12 constants); tests for
      all six preference combinations.

## 2. Settings procedures + web

- [ ] `settings.get/setUnitsFields` tRPC procedures; Progress page units block
      gains the two selects.
- [ ] All energy readouts (day totals, plan cards, weekly summary lines) and
      water surfaces (card, goal, history) go through the two formatters;
      no screen-local arithmetic.
- [ ] `useUnitsFields()` react-query hook mirroring `useUnitsDisplay()`.

## 3. Honesty tests

- [ ] Identical logged day renders identically under every combination of
      (display, energy, water) except the two overridden fields.
- [ ] Storage probes: entries/goal rows byte-identical across preference
      flips.

## 4. Gates

- [ ] `nx run-many --target=test` no-cache; `biome check .`; `tsc --noEmit`
      api + web; `openspec validate --all --strict`; `kanban_request_review`.

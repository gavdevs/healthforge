# Tasks — add-nutrient-presence

Implementation card. Synthetic fixtures only: no write to the owner's live server. Node 22:
`PATH="/usr/sbin:/usr/bin:$PATH"`.

Risk note: this is the only change in the set that touches the device contract. Additive only —
new optional fields, no renamed or removed keys.

## 1. Shared contracts

- [ ] 1.1 `Per100gSchema` gains `sugarAlcoholG` (nullable, non-negative); `FoodCardSchema` and the
      food detail carry it; `nutrientCount` includes it when present.
- [ ] 1.2 Introduce the coverage type (`{ value: number | null, knownCount: number, entryCount:
      number }`) and the `NutrientCoverage` record used by day, meal and entry payloads.
- [ ] 1.3 `QuickAddSchema`: remove `sugarG: 0` and `sodiumMg` defaults; omission stays omission.
      Search the repo for every `?? 0` on a nutrition field and justify each survivor in the card
      summary.

## 2. Storage and service

- [ ] 2.1 Additive migration `foods.sugar_alcohol_g` (nullable real); legacy polyol micro key stays
      readable, column wins on conflict.
- [ ] 2.2 Snapshot builders (`logFood`, `logQuickAdd`, relink) record polyols from the food column or
      the quick payload, and record presence for every reported nutrient.
- [ ] 2.3 `diary/service.ts`: aggregation returns coverage at entry, meal and day level; net carbs
      subtract known polyols only, and an unresolved basis is flagged rather than assumed.
- [ ] 2.4 `scaling` path (`scalePer100g`) carries `sugarAlcoholG` with the other core values.

## 3. Device contract

- [ ] 3.1 `device.days` and `device.push` payloads gain optional `sugarAlcoholG` and per-nutrient
      `coverage`; the contract revision increments once and the doc (`docs/device-sync.md`) states the
      compatibility rule.
- [ ] 3.2 Contract test: a payload from before this change still parses; a new payload round-trips
      coverage; an older reader ignoring the new keys yields today's numbers.

## 4. Surfaces

- [ ] 4.1 MCP: `get_day_status` and `get_diary_day` return coverage; `log_food` quick path passes
      polyols and presence through.
- [ ] 4.2 Web: the partial-known panel renders from the coverage object, naming how many entries
      reported each nutrient.
- [ ] 4.3 LP3: file the client-side rendering note in the LP3 repo; no client code in this card.

## 5. Tests

- [ ] 5.1 Four macro-only quick entries ⇒ sodium `value: null, knownCount: 0, entryCount: 4`.
- [ ] 5.2 Explicit `sodiumMg: 0` ⇒ `value: 0, knownCount: 1` (distinct from unknown).
- [ ] 5.3 Mixed 3-of-5 reporting ⇒ correct sum and counts.
- [ ] 5.4 Polyol food scaled to 150 g ⇒ 12 g at 8 g/100 g; net carbs subtract it.
- [ ] 5.5 Legacy snapshot with polyols in `micros` reads unchanged.
- [ ] 5.6 Device contract: old payload parses, new payload round-trips, revision bumped once.

## 6. Gates

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm tsc -p apps/api --noEmit
npx -y @fission-ai/openspec@latest validate add-nutrient-presence --strict
```

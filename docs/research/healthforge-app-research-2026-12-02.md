# Research note — fitness app landscape, v2 input (2026-12-02)

**Pointer.** Full paper: `~/Projects/healthforge-app-research-2026-12-02.md` (~60 KB, 9,100 words,
46 numbered sources, every one cited in the body). This note is the summary and the repo-side index
entry; it is not a copy.

**Scope.** How 16 fitness/health apps (8 closed, 8 open-source) handle the 14 dimensions HealthForge v1
already touches or v2 will, with an 11-app side-by-side matrix. Answers Q1–Q8 (search speed, missing-nutrient
honesty, serving vs grams, bands, plan richness, units, MCP state, fork/study/ignore). Research window: 2026-11-30.

## The findings that change v2

1. **Search speed is a local index, not a fast network.** openCalory ships a 20.17 MiB SQLite FTS5
   catalog (130,362 foods) queried on-device at ~7 ms median; network is the fallback. SQLite's trigram
   tokenizer is the documented fuzzy-match primitive.
2. **"Offline food data" is two artifacts, not one.** Chompass's downloadable packs are _barcode_
   packs (461,802 US GTINs) carrying only name/brand/kcal — not searchable, not macro-bearing. The
   ~20 MiB searchable-catalog figure belongs to openCalory. Design both artifacts and label them.
3. **Null ≠ 0, and never block.** Cronometer's stated policy: no value when none reported, 0 only for a
   true 0; branded rows carry only the 14 label-mandated nutrients. Copy this wholesale, and add the
   thing nobody has: a per-day "nutrients not reported by any logged food" count.
4. **Portions are already source data.** USDA `FoodPortion` carries `portionDescription` + `gramWeight`.
   P12's grams-canonical + sourced-portion + explicit "no portions" answer is _better_ than anything
   found in the market. Don't build a portion guesser.
5. **Band logging and calibration are separate.** Current Harambe marketing mentions geometry
   inputs and integrated volume, while older developer notes confirm approximate selected-stack
   force and recording doubled selection. Neither supplies a verified curve for the original Plate.
   The [Harambe setup evidence matrix](harambe-setup-evidence.md) separates historical features,
   current claims, owner-reported equipment and the P18 baseline.
6. **Plan richness = structure + a review loop**, not prose: named meal slots with targets, items with
   portions, per-day shape, rationale, accept/decline, calorie floor. Carbon proves the lean version
   works; RP proves the rich version is brittle.
7. **MCP is real but unstandardised**: Almanac (~70 tools, `confirm: true` deletes), openGym (scoped
   read/change tokens + `dry_run`), nutrition-mcp (`userConfirmed: true`), weight-mcp (OAuth 2.1+PKCE+
   DCR). No shared schema, no shared approval primitive, no idempotency contract. v1's small
   review-shaped surface is the right bet.
8. **Licence traps:** OFF is ODbL (redistribution is share-alike); USDA FDC is public domain (bundle
   this one); wger's data and openGym's exercise media are separately licensed and not open.

## Verdicts (Q8)

Fork carries copyleft: **Chompass** is GPL-3.0-or-later (the F-Droid listing and the fork's own README
agree; MIT covers only the upstream Fud AI portions). Study: **openCalory** (search architecture; MIT code,
ODbL catalog), **Almanac** (MCP craft; BSD-2),
**openGym** (permission model; AGPL, media non-reusable), **wger** (progression rules; AGPL),
**Waistline** (minimal offline diary; GPL-3.0). Ignore as code: openScale, FitTrackee, and all closed
apps.

## Open owner decisions

1. Bundle a USDA-derived search index (offline, ~7 ms) or stay API-first?
2. Do bands make v2 (own phase, own estimate-basis disclosure)?
3. Plan shape: macro card + check-in, or meals with items and portions, or the recommended middle?
4. Per-field unit overrides (energy, water) as well as the one display preference?
5. Adopt a written MCP write contract (`confirm` on deletes, `userConfirmed` on logs, per-tool
   idempotency)?

## Evidence quality

Vendor docs, project READMEs, government data documentation and SQLite's docs only; third-party
comparisons used for positioning, never numbers, and marked `[third-party]` in the paper. One
SEO-style "food database error rate" table was excluded as unverifiable and is named in the paper as a
thing not to quote. No closed-source app was installed or logged into.

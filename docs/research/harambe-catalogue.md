# The Harambe System site as a source — full catalogue capture

Captured 2026-12-12 from <https://harambesystem.com>. The vendor sells a band-and-bar home
gym and publishes its movement library, band ladder, hardware specs and a free beginner
program. All of it is now in [`harambe-catalogue/`](harambe-catalogue/README.md) as one
normalised JSON plus per-domain files.

Provenance: **read-only crawl** of sitemap-discovered public pages, the public Shopify
product feed, product pages and the public PDF manuals (OCR). The store's `/agents.md`
explicitly permits reading public HTML, product pages, collections and sitemap pages; no
cart, checkout, account or locale-mirror requests were made. This is vendor marketing copy,
not measurement — see [harambe-setup-evidence.md](harambe-setup-evidence.md) for the
distinction between published copy and observed app behaviour.

**Units: imperial throughout** (inches, pounds, pounds-force). Where the manufacturer states
a metric figure, the inch value is given and the published metric kept in a note.

## Coverage

| Surface | Available | Captured |
| --- | --- | --- |
| Sitemap pages | 19 | 19 (12 carry real content; the rest are policies/opt-outs) |
| Products | 28 | 28 product pages + 28 product JSON records |
| Collections | 13 | 13 pages (membership not scraped on purpose) |
| PDF manuals | 8 | 8 (4 image-only, recovered with OCR) |
| Blog | 1 blog, 0 articles | 0 — the blog renders empty |
| Exercise demos | 58 cards | 58, with name/setup/equipment/muscles/video URL |
| Band stacking chart | 127 combinations | 127 |

## What the dataset holds that matters

**Bands.** Seven 38 in colours with length, width, thickness, latex layer count and the
published resistance range. Orange 1/4 in wide (12 layers), Yellow 1/4 in, White 1/2 in,
Light Green 1 in, Heavy Green 2 in, Black 2 1/2 in, Blue Kong 4 in — every one 1/4 in thick
except the Orange at 1/8 in. The ranges are additive across a stack, and doubled is exactly
twice singled — checked on all 127 ladder rows, so our `stackForceCurve` algebra (curves
summed, a doubled band contributing twice) matches how the vendor's own chart is built.

The 34 in "deficit" line repeats the same five colour ranges in a shorter loop: more tension
earlier, no separate numbers published.

**Hardware specs** a workout app can legitimately use: CyberBar Standard 35 1/4 in long,
32 in grip, 11 lb; CyberBar Travel 27 3/4 in, 24 in grip, 5 1/2 lb; Arm Bar 35 1/4 in,
11.2 lb; all three 1.18 in diameter (published as 30 mm) with UHMWPE pulleys. One Handle is
8 in wide, 500 lb per side. CyberPlate: 12 rollers (4 main, 8 side), 1,000 lb. Rods fit
4 in and 2 1/2 in bands; a spacer shortens one loop by **1/2 in** (four per set); ropes come
in **5, 6, 12 1/2 and 29 in** knot-to-tail.

**A published physical limit we did not have:** the band manual states *never stretch a band
more than 3x its original length*. For a 38 in band that is a hard ceiling of **114 in**
(2,895.6 mm) — exactly the provisional endpoint in the owner inventory, so the number is now
citable instead of a guess. A 38 in band therefore has at most 76 in of usable travel, and
that is the bound to validate `maxElongation` against.

**Gorilla Gains** is a two-workout, three-day-cycle beginner program: 1 set per exercise to
fatigue, 15–30 reps, 1–3 min between exercises, six weeks, then a 7-day cycle. The page
publishes both sessions in **two kit variants** — bar kit and handles kit — with per-exercise
doubled/singled tags and optional flags. It maps onto `PushWorkoutPlanSchema` with no schema
change (`repTarget` "15-30", `loadScheme` carrying the band step).

**58 exercise cards / 51 movements** with the vendor's muscle tags, its finer muscle text,
equipment tokens (`bar`, `platform`, `handles`, `arm-bar`, `door-anchor`, `bodyweight`) and
demo video/thumb URLs. Setup, equipment and muscle tags come from the card's own attributes,
not from scraping rendered text.

## Muscle taxonomy: extended to fine tags with a family roll-up

Decided with the owner: **extend past the legacy nine.** The catalogue now carries:

- **14 canonical tags** — chest, back, front delts, side delts, rear delts, biceps, triceps,
  forearms, core, glutes, quads, hamstrings, calves, adductors.
- **6 families** for roll-up totals — chest, back, shoulders, arms, core, legs. Shoulders =
  the three delt heads; arms = biceps + triceps + forearms; legs = glutes + quads + hamstrings
  + calves + adductors.
- **An explicit `legacy_nine` map** so existing rows and `volumeByMuscleGroup` history stay
  comparable. Three tags had no home in the nine — forearms, calves, adductors — and are
  marked `null` rather than force-fitted into a neighbouring group.

Every exercise carries `muscle_groups` (fine), `muscle_families`, and the vendor's raw list
preserved as `muscle_groups_vendor`. Coverage in the capture: shoulders 29, arms 27, back 21,
legs 19, core 11, chest 4 (a movement counts in each tag it trains). One card —
`Standing Band Adduction` — ships an empty vendor tag list, so its `adductors` tag is derived
from the vendor's own muscle text and flagged `muscle_groups_derived: true`.

## Plates: the owner's hardware, not only the store's

The store now sells only the CyberPlate, but the owner owns the **original Plate** and the
**T Plate**. Both are first-class `platform` records in the catalogue, sourced from their
manuals because their product pages are gone:

- **Original Plate** — thick flat slab with beveled edges; bands route through **curved notches
  at both short ends**, no rollers. 1,000 lb working load. Stop if you feel flexing; never
  step off under tension; a Cork/foam block is recommended so the bar cannot smash the feet.
- **T Plate** — waisted slab with one main band channel running **underneath** the platform,
  elevated on small feet (the manual's render shows roller-like supports; its text makes no
  claim about rollers). 1,000 lb. Always lift with **two feet on the platform** when the band
  runs through the main channel; minor deformation over time is expected by the manufacturer.

Neither plate publishes dimensions, so none are invented here — the catalogue records load,
routing and handling rules only.

## Design consequences, stated plainly

1. **Do not seed a band force spec from the ratings.** Our spec defines the minimum force as
   *force at rest*; a band at rest pulls roughly nothing, and the chart's bounds are not tied
   to any stated elongation. Writing 5/10 lbf in as min/max would encode a curve the vendor
   never published and break the "owner-measured estimate basis" rule in
   [band-equipment.md](../band-equipment.md). The ladder is for picker order, step labels and
   progression; the curve stays measured.
2. **The `setup` field is per-movement authority.** The vendor's one-line waist rule is
   contradicted by its own cards (Bench Press doubled; Front Squat, Good Morning, Zercher
   singled). Never derive setup from exercise category.
3. **Fine tags make the volume report more useful and more fragile.** `volumeByMuscleGroup`
   gains real resolution (a curl is no longer "biceps or nothing"), but totals must roll up
   through families or they stop being comparable with history. Migrating existing logged
   sets needs the `legacy_nine` map applied once, not guessed per row.
4. **A structured band ladder is the missing progression primitive.** `loadScheme` is prose
   today, so nothing can compute "next step" or show which rung the owner is on. The 127-row
   ladder is that table; a 1/2 in spacer is the sub-step below a band change.
5. **LP3 gets the compact card, not the media.** Name, muscles, doubled/singled, equipment —
   four lines that fit e-ink and replace the video demo. The 58 MP4s have no place on the
   phone.

## Fences

- **Media licensing is an owner decision.** The demos and thumbnails are the vendor's
  copyrighted assets; the capture records URLs only. Movement names, muscle facts and
  equipment requirements are the reusable part.
- **No force curve, no range of motion, no geometry** is published anywhere on the site —
  including the "Science" page, which argues roller-vs-edge friction and cites one 2025
  stretch-vs-squeeze trial, not equations.
- **The catalogue is storefront content, not the HarambeFit schema.** harambe.fit is a
  separate authenticated product and was not touched.
- Collection membership was deliberately not scraped: the grid paginates at 16 and empty
  collections render an unrelated "you may also like" block.

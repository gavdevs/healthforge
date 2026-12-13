# Harambe System catalogue — captured dataset

Everything the public store publishes that describes its exercise movements, resistance
bands, hardware and beginner program, normalised into one JSON file. Captured 2026-12-12.

Read [`../harambe-catalogue.md`](../harambe-catalogue.md) first: it explains what is usable,
what is not, and the fences (media licensing, no published force curve).

## Files

| File | Rows | What it holds |
| --- | --- | --- |
| `catalogue.json` | — | Everything below in one document, plus provenance and coverage |
| `bands_38in.json` | 7 | Band colours: length, width, thickness, latex layers, published lbf range singled and doubled |
| `hardware.json` | 16 | Bars, arm bar, handle, CyberPlate, original Plate, T Plate, rods, spacers, wedges, foam block, four rope sizes — with published specs |
| `exercises.json` | 58 | One row per demonstration card: setup, equipment, fine muscle tags + vendor list, vendor muscle text, demo video/thumb URL |
| `programs.json` | 1 | Gorilla Gains: phases, rules, and both Push/Pull sessions in both kit variants |
| `band_ladder.json` | 127 | The Band Stacking Chart as ranges in lbf, singled and doubled |
| `product_text/` | 28 | Clean product copy (no storefront chrome) for searching |
| `text/` | 33 | Page bodies (19) and manual text (14 files: 8 manuals, OCR or embedded) |
| `capture/` | 3 | The scripts that produced the dataset — re-runnable |

## `catalogue.json` shape

```
meta            vendor, retrieval date, method, policy, caveat, counts
coverage        sitemap totals vs what was captured (19 pages, 28 products, 13 collections, 8 manuals, 0 blog articles)
bands_38in[]    {id, label, length_in, width_in, thickness_in, layers, lbf_singled[2], lbf_doubled[2], price_usd, product_url, source}
bands_deficit_34in {id, length_in, bands[{label, dims, lbf_singled, lbf_doubled}], note}
hardware[]      {id, label, kind, product_type, price_usd[], specs{}, note, product_url, manual_pdf, source}
                kind=platform covers CyberPlate and the two plates the owner owns (plate-original, plate-t)
muscle_taxonomy {canonical{tag:{label, family, legacy_nine, note}}, families[6], rollup{}, legacy_nine[9], legacy_note}
accessories[]   9 products that are kits/consumables/gift cards, with a one-line summary
collections_index[]  13 collection URLs (membership deliberately not extracted — see collections_note)
legacy_items[]  discontinued or unlisted items that still have manuals or exercise demos
band_ladder[]   {combo, lbf_singled[2], lbf_doubled[2]}
exercises[]     {id, name, base_movement, setup, equipment[], muscle_groups[] (fine), muscle_families[],
                 muscle_groups_vendor[], muscles_detail, in_gorilla_gains, video_url, thumb_url, source}
programs[]      {id, name, phase_1, phase_2, sessions[{title, focus, instructions, variants[{kit, exercises[{name, setup, optional, video_url}]}]}], rules}
mechanics       stretch limit, spacer effect, rope lengths, doubling, stacking, wear, load limits, safety
text_corpus[]   every page and manual with its URL and local file
raw_artefacts[] every captured HTML/PDF/JSON with bytes and the URL it came from
```

## Verified properties

Checked against the full dataset, not sampled:

- **58 cards = 51 movements.** Equipment variants collapse onto one movement (`Shrugs · Bar`
  and `Shrugs · Handles`; `Tricep Extensions` has three).
- **The band ladder is additive.** All 127 rows: `singled == Σ member ranges`, and
  `doubled == exactly 2 × singled`. Highest rung 415–830 lbf singled, 830–1660 lbf doubled.
- **The 34in deficit bands repeat the same five colour ranges** as the 38in line; they are
  shorter, so the force arrives earlier in the range, but no separate numbers are published.
- **The published "doubled below the waist, singled above" rule is a teaching heuristic, not
  a data rule** — e.g. Bench Press is doubled, Front Squat and Good Morning are singled. Use
  the per-exercise `setup` value; never derive it.
- **Every vendor muscle tag maps to a fine canonical tag** (no unmapped strings), and one card
  that ships an empty tag list is derived from the vendor's own muscle text and flagged.

## Units

Imperial — inches, pounds, pounds-force — everywhere. A manufacturer metric figure appears
only as a note beside its inch value (bar diameter: 1.18 in, published as 30 mm). The band
stretch ceiling is recorded as 3x rest length, worked out for a 38 in band as 114 in.

## Re-running

```
python3 capture/crawl.py            # sitemap pages -> raw HTML + text + JSON-LD (polite, 0.3s)
bash    capture/ocr.sh              # pdftoppm + tesseract over the image-only manuals
python3 capture/build_catalogue.py  # raw -> out/catalogue.json
```

Practical notes from the capture:

1. **Direct HTTP from a script gets rate-limited** (`429 local_rate_limited`) after roughly
   twenty requests, and the block outlasts a `Retry-After: 60`. A real browser session on the
   same IP kept working, so the bulk captures were driven through Chromium
   (`fetch` + `Browser.setDownloadBehavior`), which is also the read-only path the store's
   `/agents.md` allows. Keep the pacing, do not parallelise.
2. **If a future re-capture does get throttled at the IP level**, the owner has a second
   lever: switching the Tailscale Mullvad exit node changes the apparent IP. That is a
   network change to make deliberately (and to switch back afterwards), not something a
   capture script should do on its own. It was not needed for this capture.
3. **The product feed is the durable product source**: `/collections/all/products.json`
   returns all 28 products with `body_html`. The product HTML pages add no spec tables
   beyond that copy — checked, zero `<table>` elements.

## What is not here

- **No media files.** The 58 demo MP4s and thumbnails are the vendor's copyrighted assets on
  their CDN; only URLs are recorded. Copying them into an app needs the owner's decision.
- **No force curve or ROM.** Nothing on the site states force at a given elongation, and the
  lbf ranges are ratings, not curve points. Rest/max lengths stay owner-measured.
- **No collection membership** (paginated grid + fallback blocks make scraping it wrong).
- **No HarambeFit app data** (harambe.fit is a separate product with its own auth).

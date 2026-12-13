#!/usr/bin/env python3
"""Normalise the captured Harambe System site into one machine-readable catalogue.

Inputs (all captured read-only in ./raw): products_all.json (Shopify collection feed),
pages__*.html/.txt (sitemap pages), pdf__*.ocr.txt (manuals, OCR'd), sitemap_*.xml.
Outputs: catalogue.json + per-domain JSON + manifest.json in ./out.
Every value keeps a `source` pointer. Nothing here is a measurement.
"""
import json
import os
import re
import glob

ROOT = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(ROOT, "raw")
OUT = os.path.join(ROOT, "out")
os.makedirs(OUT, exist_ok=True)
B = "https://harambesystem.com"

import html as H


def html_text(h):
    h = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", h, flags=re.S)
    h = re.sub(r"<br\s*/?>", "\n", h)
    h = re.sub(r"</(p|div|li|h\d|tr)>", "\n", h)
    h = re.sub(r"<[^>]+>", "", h)
    h = H.unescape(h)
    lines = [ln.strip() for ln in h.splitlines()]
    return "\n".join(ln for ln in lines if ln)


def num(s):
    return float(re.sub(r"[^\d.]", "", s))


def frac(s):
    """'2 1/2' -> 2.5, '1/4' -> 0.25, '2' -> 2.0"""
    s = s.strip()
    total = 0.0
    for part in s.split():
        if "/" in part:
            a, b = part.split("/")
            total += float(a) / float(b)
        else:
            total += float(part)
    return round(total, 4)


# ---------------------------------------------------------------- products
products = {p["handle"]: p for p in json.load(open(f"{RAW}/products_all.json"))["products"]}

BAND_IDS = {
    "38-orange-band": "orange",
    "38-yellow-band": "yellow",
    "38-white-band": "white",
    "38-light-green-band": "light-green",
    "38-heavy-green-band": "heavy-green",
    "38-black-band": "black",
    "blue-kong-38": "blue-kong",
}

bands = []
for handle, bid in BAND_IDS.items():
    p = products[handle]
    t = html_text(p["body_html"]).replace("—", "-")
    dims = re.search(r"([\d.]+)\s*in\.?\s*long,?\s*([\d/ .]+?)\s*in\.?\s*wide,?\s*(?:and\s*)?([\d/ .]+?)\s*in\.?\s*thick", t)
    layers = re.search(r"(\d+)\+?\s*continuous layers", t)
    sing = re.search(r"([\d]+)\s*-\s*([\d]+)\s*lbs of resistance while singled", t)
    doub = re.search(r"([\d]+)\s*-\s*([\d]+)\s*lbs of resistance when doubled", t)
    if not (dims and sing and doub):
        raise SystemExit(f"band parse failed: {handle}")
    bands.append({
        "id": bid,
        "label": re.sub(r'^(38"\s*)|(\s*\(38"\))|(\s*Band$)', "", p["title"]).strip(),
        "length_in": num(dims.group(1)),
        "width_in": frac(dims.group(2)),
        "thickness_in": frac(dims.group(3)),
        "layers": int(layers.group(1)) if layers else None,
        "lbf_singled": [int(sing.group(1)), int(sing.group(2))],
        "lbf_doubled": [int(doub.group(1)), int(doub.group(2))],
        "price_usd": num(p["variants"][0]["price"]),
        "product_url": f"{B}/products/{handle}",
        "source": f"products/{handle} body_html (manufacturer spec bullets)",
    })

# the 34in deficit variant carries the same five colour ranges
defc = html_text(products["deficit-band-bundle"]["body_html"].replace("\u2002", " "))
deficit_bands = []
for c, dims, a, b, x, y in re.findall(
        r"^(Orange|Yellow|White|Light Green|Heavy Green)\s*[\u2014-]\s*([^\n]+)\n"
        r"(\d+)\s*[\u2013-]\s*(\d+) lbs singled\s*\|\s*(\d+)\s*[\u2013-]\s*(\d+) lbs doubled",
        defc, re.M):
    deficit_bands.append({"label": c, "dims": dims.strip(), "lbf_singled": [int(a), int(b)],
                          "lbf_doubled": [int(x), int(y)]})
deficit = {
    "id": "deficit-bundle",
    "length_in": 34,
    "product_url": f"{B}/products/deficit-band-bundle",
    "bands": deficit_bands,
    "note": "Shorter loop than the 38in line: more tension earlier in the range. Same five colour "
            "ranges, no Black/Blue Kong.",
    "source": "products/deficit-band-bundle body_html",
}

# ---------------------------------------------------------------- hardware
def spec_bullets(handle):
    return [ln for ln in html_text(products[handle]["body_html"]).splitlines() if ln]


hardware = []


def hw(hid, handle, kind, specs, note=None):
    p = products[handle]
    hardware.append({
        "id": hid,
        "label": p["title"],
        "kind": kind,
        "product_type": p["product_type"] or None,
        "price_usd": [{"variant": v["title"], "price": num(v["price"])} for v in p["variants"]],
        "specs": specs,
        "note": note,
        "product_url": f"{B}/products/{handle}",
        "manual_pdf": None,
        "source": f"products/{handle} body_html",
    })


hw("cyberbar-standard", "the-bar-no-slings", "bar", {
    "overall_length_in": 35.25, "grip_space_in": 32, "center_section_in": 13,
    "diameter_in": 1.18, "diameter_note": "manufacturer states 30 mm", "weight_lb": 11,
    "material": "stainless steel + UHMWPE pulleys",
    "working_load_lb": 1000, "knurling": "volcano",
}, note="CyberBar Standard variant; formerly the Manhattan Bar. Recommended 5'10\" and up.")
hardware[-1]["manual_pdf"] = f"{B}/cdn/shop/files/barmanualv1.pdf"
hardware[-1]["label"] = "CyberBar Standard"

hw("cyberbar-travel", "the-bar-no-slings", "bar", {
    "overall_length_in": 27.75, "grip_space_in": 24, "center_section_in": 10,
    "diameter_in": 1.18, "diameter_note": "manufacturer states 30 mm", "weight_lb": 5.5,
    "material": "stainless steel + UHMWPE pulleys",
    "working_load_lb": 1000, "knurling": "volcano",
}, note="CyberBar Travel variant: shorter, half the weight.")
hardware[-1]["label"] = "CyberBar Travel"

hw("arm-bar", "the-arm-bar", "bar", {
    "overall_length_in": 35.25, "grip_space_in": 32, "diameter_in": 1.18,
    "diameter_note": "manufacturer states 30 mm", "weight_lb": 11.2,
    "material": "solid stainless steel", "working_load_lb": 1000,
    "shape": "curved EZ-style", "knurling": "volcano",
}, note="Curved bar for curls, tricep extensions, narrow bench.")

hw("handle", "the-handle", "handle", {
    "width_in": 8, "diameter_in": 1.18, "material": "stainless steel + UHMWPE pulleys",
    "working_load_lb_per_handle": 500, "knurling": "volcano",
}, note="Sold singly; pair product is 2x-handle. Slings/rope sold separately.")
hardware[-1]["manual_pdf"] = f"{B}/cdn/shop/files/barmanualv1.pdf"

hw("cyberplate", "cyberplate", "platform", {
    "rollers": 12, "main_rollers": 4, "side_rollers": 8, "frame": "solid stainless steel",
    "bearing_surface": "UHMWPE", "max_resistance_lb": 1000, "screw_locations": 8,
}, note="Rollers remove edge friction; band contacts only spinning rollers.")
hardware[-1]["manual_pdf"] = f"{B}/cdn/shop/files/cyberplatemanual.pdf"

hw("rods", "rods", "rod", {"material": "solid stainless steel", "max_band_width_in": 4},
   note="Pair of rods, pre-set with rope, for quick tension changes.")
hw("travel-rods", "travel-rods", "rod", {"material": "solid stainless steel", "max_band_width_in": 2.5},
   note="Narrower, cheaper rods.")
hw("spacers", "spacers-1", "spacer", {"pieces_per_set": 4, "shortens_per_spacer_in": 0.5},
   note="Slides between knot and rod; shortens one loop 0.5in. Stackable - the micro-progression step.")
hw("wedges", "wedges", "wedge", {"material": "non-toxic rubber", "stackable": True},
   note="Heel elevation for squat/ROM setup.")
hw("foam-block", "the-foam-block", "block", {"dimensions_in": [9, 3.5, 6], "material": "high-density EVA foam", "grooves": 2},
   note="Holds the bar during standing movements and bench press; replaces the older Cork Block.")
hw("rope-black", "rope-1", "rope", {"variant": "Black (standard)", "knot_to_tail_in": 5, "loops_per_set": 4,
                                    "tensile_lb": 4000, "core": "UHMWPE", "jacket": "nylon"})
hardware[-1]["label"] = "Rope Black (standard)"
hw("rope-yellow", "rope-1", "rope", {"variant": "Yellow (medium)", "knot_to_tail_in": 6, "loops_per_set": 4,
                                     "tensile_lb": 4000})
hardware[-1]["note"] = "Pairs with two sets of spacers for progressive overload."
hardware[-1]["label"] = "Rope Yellow (medium)"
hw("rope-white", "rope-1", "rope", {"variant": "White (X-Large)", "knot_to_tail_in": 12.5, "loops_per_set": 4,
                                    "tensile_lb": 4000})
hardware[-1]["note"] = "Front squats with singled bands on the K Bar."
hardware[-1]["label"] = "Rope White (X-Large)"
hw("rope-blue", "rope-1", "rope", {"variant": "Blue (XX-Large)", "knot_to_tail_in": 29, "loops_per_set": 4,
                                   "tensile_lb": 4000})
hardware[-1]["note"] = "Back squats with doubled bands."
hardware[-1]["label"] = "Rope Blue (XX-Large)"

# products that are not equipment records: accessories, kits, legacy items
MODELLED = set(BAND_IDS) | {"deficit-band-bundle", "the-bar-no-slings", "the-arm-bar", "the-handle",
                            "2x-handle", "cyberplate", "rods", "travel-rods", "spacers-1", "wedges",
                            "the-foam-block", "rope-1"}
accessories = []
for handle, p in sorted(products.items()):
    if handle in MODELLED:
        continue
    accessories.append({
        "handle": handle,
        "title": p["title"],
        "product_type": p["product_type"] or None,
        "price_usd": [{"variant": v["title"], "price": num(v["price"])} for v in p["variants"]],
        "product_url": f"{B}/products/{handle}",
        "summary": " ".join(html_text(p["body_html"]).split())[:300] or None,
    })

legacy = [
    {"item": "Split Squat Belt", "status": "discontinued, manual kept for owners",
     "manual_pdf": f"{B}/cdn/shop/files/Belt_Manual.pdf"},
    {"item": "Door Anchor", "status": "no current product listing; three exercise demos still use it",
     "manual_pdf": f"{B}/cdn/shop/files/door_anchor_manual.pdf"},
    {"item": "Original Plate (not CyberPlate)", "status": "superseded by CyberPlate, manual kept",
     "manual_pdf": f"{B}/cdn/shop/files/PlateManualv1.pdf"},
    {"item": "Travel Plate (T-Plate)", "status": "manual kept",
     "manual_pdf": f"{B}/cdn/shop/files/TPlateManualv1.pdf"},
    {"item": "K Bar / Light Bar", "status": "named in the bar manual (700 lb Light Bar limit); not on the current store",
     "manual_pdf": f"{B}/cdn/shop/files/barmanualv1.pdf"},
    {"item": "41in latex bands", "status": "older length referenced by the bar manual and by product copy ('greater force than 41\" bands')",
     "manual_pdf": None},
]

# ---------------------------------------------------------------- exercises
exhtml = open(f"{RAW}/pages__exercises.html", encoding="utf-8", errors="replace").read()
cards = re.findall(r'<div class="hs-ex2__card"(.*?)</div>\s*</article>', exhtml, re.S)
exercises = []
for c in cards:
    attrs = dict(re.findall(r'data-([a-z]+)="([^"]*)"', c.split(">", 1)[0]))
    name = re.search(r'class="hs-ex2__name">(.*?)<span', c, re.S)
    muscles_detail = re.search(r'class="hs-ex2__muscles">(.*?)</p>', c, re.S)
    groups = re.findall(r'class="hs-ex2__groups">(?:<span>.*?</span>)+', c, re.S)
    gl = re.findall(r"<span>([^<]+)</span>", groups[0]) if groups else []
    equip = re.findall(r'class="hs-ex2__equip">.*?</p>', c, re.S)
    el = [x for x in re.findall(r"<span>([^<]+)</span>", equip[0]) if x.strip() != "Equipment:"] if equip else []
    video = re.search(r'href="(https://cdn\.shopify\.com/videos/[^"]+)"', c)
    thumb = re.search(r'<img src="([^"]+)"', c)
    name_txt = H.unescape(re.sub(r"<[^>]+>", "", name.group(1)).strip()) if name else attrs.get("name")
    base = re.sub(r"\s*[·†]\s*.*$", "", name_txt).strip()
    exercises.append({
        "id": re.sub(r"[^a-z0-9]+", "-", name_txt.lower()).strip("-"),
        "name": name_txt,
        "base_movement": base,
        "setup": attrs.get("setup") or None,
        "equipment": attrs.get("equipment", "").split(),
        "muscle_groups": gl,
        "muscles_detail": H.unescape(re.sub(r"<[^>]+>", "", muscles_detail.group(1)).strip()) if muscles_detail else None,
        "in_gorilla_gains": "hs-ex2__badge" in c,
        "video_url": video.group(1) if video else None,
        "thumb_url": thumb.group(1) if thumb else None,
        "source": "pages/exercises card attributes",
    })

# ---------------------------------------------------------------- gorilla gains
gg = open(f"{RAW}/pages__gorillagainsworkout.html", encoding="utf-8", errors="replace").read()
sessions = []
for block in re.split(r'<div class="hs-gg2__workout-body">', gg)[1:]:
    title = re.search(r'class="hs-gg2__h3">(.*?)</h3>', block, re.S)
    focus = re.search(r'class="hs-gg2__muscles">(.*?)</p>', block, re.S)
    instr = re.search(r'class="hs-gg2__instr">(.*?)</p>', block, re.S)
    variants = []
    for ol in re.findall(r'<ol class="hs-gg2__moves"([^>]*)>(.*?)</ol>', block, re.S):
        kit = re.search(r'data-hs-gg-kit="([^"]+)"', ol[0])
        items = []
        for attrs, body in re.findall(r"<li([^>]*)>(.*?)</li>", ol[1], re.S):
            nm = re.search(r'data-title="([^"]+)"', body)
            st = re.search(r'class="hs-gg2__setuptag">([^<]+)<', block.replace("\n", " "))
            st = re.search(r'class="hs-gg2__setuptag">([^<]+)<', body)
            items.append({
                "name": H.unescape(nm.group(1)) if nm else None,
                "setup": st.group(1).strip().lower() if st else None,
                "optional": "is-optional" in attrs,
                "video_url": (re.search(r'href="(https://cdn[^"]+)"', body) or [None, None])[1],
            })
        variants.append({"kit": kit.group(1) if kit else None, "exercises": items})
    sessions.append({
        "title": H.unescape(re.sub(r"<[^>]+>", "", title.group(1))).strip() if title else None,
        "focus": H.unescape(re.sub(r"<[^>]+>", " ", focus.group(1))).strip() if focus else None,
        "instructions": H.unescape(re.sub(r"<[^>]+>", "", instr.group(1))).strip() if instr else None,
        "variants": variants,
    })

program = {
    "id": "gorilla-gains",
    "name": "Gorilla Gains",
    "cost": "free (web page + HarambeFit app)",
    "audience": "beginner",
    "session_minutes": "10-20",
    "phase_1": {"weeks": "1-6", "cycle": ["Medium Push", "Medium Pull", "Rest Day"],
                "note": "Rotate the three-day cycle for six weeks; every session 15-30 reps."},
    "phase_2": {"weeks": "7+", "name": "The Evolution", "cycle_days": 7,
                "note": "Page names a 7-day cycle but does not list its days."},
    "sessions": sessions,
    "rules": {
        "sets": "one set per exercise, to fatigue",
        "fatigue_definition": "controlled reps until the next would be a real struggle or form slips",
        "rest_between_exercises": "1-3 minutes",
        "start_load": "Orange band or bare bar",
        "progression": "beat the top of the rep range -> add the next band step or a Spacer",
        "rep_range_reference": "15-30 (page example: 'more than 30 on a Medium day')",
    },
    "pro_paid_programs": ["HaramBro", "PPL", "Gorilla Power"],
    "source": f"{B}/pages/gorillagainsworkout",
}

# ---------------------------------------------------------------- band ladder
ladder_src = json.load(open(f"{RAW}/band_ladder_dom.json"))
ladder = [{"combo": r["combo"], "lbf_singled": r["singled_lb"], "lbf_doubled": r["doubled_lb"]} for r in ladder_src]

# ---------------------------------------------------------------- mechanics
mechanics = {
    "band_stretch_limit": {"value": 3, "unit": "x original length",
                           "statement": "Never stretch a band more than 3x its original length.",
                           "worked_example_in": {"band_rest_in": 38, "max_in": 114},
                           "worked_example_note": "a 38 in band tops out at 114 in (2,895.6 mm), so it has "
                                                  "76 in of stretch travel beyond rest"},
    "spacer": {"shortens_per_spacer_in": 0.5, "pieces_per_set": 4, "effect": "more force (shortens rope)"},
    "rope_length": {"effect": "longer rope = less force", "knot_to_tail_in": {"black": 5, "yellow": 6, "white": 12.5, "blue": 29}},
    "doubling": {"effect": "doubled band = twice the singled range", "verified_on_ladder_rows": len(ladder)},
    "stacking": "lay bands side by side to keep tension even",
    "wear": "rotate the band every 3 sets in high-volume work (CyberPlate not needed)",
    "load_limits_lb": {"bars_and_handles": 1000, "light_bar": 700, "plate": 1000, "handle_single": 500},
    "safety": ["inspect bands/rope/pulleys before every use", "eye protection recommended",
               "never step off the plate under tension", "do not undo the machine-set knots"],
}


# ---------------------------------------------------------------- muscle taxonomy
# Fine-grained canonical tags, each with a family roll-up. The vendor's own coarse
# tags are kept verbatim in `muscle_groups_vendor`; `muscle_groups` carries the
# normalised fine tags. `legacy_nine` maps onto HealthForge's pre-existing nine.
MUSCLES = {
    "chest":       {"label": "Chest",        "family": "chest",    "legacy_nine": "chest"},
    "back":        {"label": "Back",         "family": "back",     "legacy_nine": "back",
                    "covers": "lats, rhomboids, trapezius, spinal erectors"},
    "front-delts": {"label": "Front Delts",  "family": "shoulders", "legacy_nine": "shoulders"},
    "side-delts":  {"label": "Side Delts",   "family": "shoulders", "legacy_nine": "shoulders"},
    "rear-delts":  {"label": "Rear Delts",   "family": "shoulders", "legacy_nine": "shoulders"},
    "biceps":      {"label": "Biceps",       "family": "arms",      "legacy_nine": "biceps"},
    "triceps":     {"label": "Triceps",      "family": "arms",      "legacy_nine": "triceps"},
    "forearms":    {"label": "Forearms",     "family": "arms",      "legacy_nine": None,
                    "note": "no home in the legacy nine; absorbed by the fine taxonomy"},
    "core":        {"label": "Core",         "family": "core",      "legacy_nine": "core"},
    "glutes":      {"label": "Glutes",       "family": "legs",      "legacy_nine": "glutes"},
    "quads":       {"label": "Quads",        "family": "legs",      "legacy_nine": "quads"},
    "hamstrings":  {"label": "Hamstrings",   "family": "legs",      "legacy_nine": "hamstrings"},
    "calves":      {"label": "Calves",       "family": "legs",      "legacy_nine": None,
                    "note": "no home in the legacy nine; absorbed by the fine taxonomy"},
    "adductors":   {"label": "Adductors",    "family": "legs",      "legacy_nine": None,
                    "note": "no home in the legacy nine; absorbed by the fine taxonomy"},
}
VENDOR_TO_FINE = {v["label"]: k for k, v in MUSCLES.items()}

for e in exercises:
    vendor = e["muscle_groups"]
    fine = []
    for g in vendor:
        f = VENDOR_TO_FINE.get(g)
        if f is None:
            raise SystemExit(f"unmapped vendor muscle tag {g!r} on {e['name']}")
        if f not in fine:
            fine.append(f)
    derived = False
    if not fine:
        # the vendor ships an empty tag list on one card; derive from its own detail text
        detail = (e["muscles_detail"] or "").lower()
        for k in ("adductors", "obliques", "core", "quads", "glutes", "hamstrings", "chest", "back"):
            if k in detail:
                tag = "core" if k == "obliques" else ("quads" if k == "quadriceps" else k)
                if tag in MUSCLES and tag not in fine:
                    fine.append(tag)
        derived = True
    e["muscle_groups_vendor"] = vendor
    e["muscle_groups"] = fine
    e["muscle_families"] = sorted({MUSCLES[m]["family"] for m in fine})
    if derived:
        e["muscle_groups_derived"] = True
        e["muscle_groups_note"] = "vendor tag list empty; derived from the vendor's own muscle text"

taxonomy = {
    "canonical": MUSCLES,
    "families": ["chest", "back", "shoulders", "arms", "core", "legs"],
    "rollup": {"shoulders": ["front-delts", "side-delts", "rear-delts"],
               "arms": ["biceps", "triceps", "forearms"],
               "legs": ["glutes", "quads", "hamstrings", "calves", "adductors"]},
    "legacy_nine": ["chest", "back", "shoulders", "quads", "hamstrings", "glutes",
                    "biceps", "triceps", "core"],
    "legacy_note": "forearms, calves and adductors had no home in the legacy nine; the fine "
                   "taxonomy absorbs them and the family roll-up keeps totals comparable.",
}

# ---------------------------------------------------------------- legacy plates
# The owner owns the original Plate and the T Plate; neither is on the store any more,
# so their manuals are the only published source.
plates = [
    {"id": "plate-original", "label": "Plate (original, pre-CyberPlate)", "kind": "platform",
     "status": "owned by the owner; no longer sold",
     "specs": {"working_load_lb": 1000, "band_routing": "curved notches at both short ends",
               "rollers": False, "body": "thick flat slab, beveled edges",
               "accessory": "Cork Block recommended so the bar cannot smash the feet"},
     "notes": ["never step off the footplate while bands are under tension",
               "inspect before every use: stop if you feel flexing"],
     "manual_pdf": f"{B}/cdn/shop/files/PlateManualv1.pdf",
     "source": "pdf PlateManualv1 (usage render + text layer)"},
    {"id": "plate-t", "label": "T Plate", "kind": "platform",
     "status": "owned by the owner; no longer sold",
     "specs": {"working_load_lb": 1000, "band_channels": 1,
               "band_routing": "single band passes underneath the platform",
               "rollers": "elevated on small feet; the manual render shows roller-like supports "
                          "(not stated in text)",
               "body": "waisted slab, concave cutouts on the short ends"},
     "notes": ["always lift with two feet on the platform when the band runs through the main channel",
               "minor deformation of the platform over time is expected by the manufacturer",
               "never step off the platform while bands are under tension"],
     "manual_pdf": f"{B}/cdn/shop/files/TPlateManualv1.pdf",
     "source": "pdf TPlateManualv1 (usage render + text layer)"},
]
for pl in plates:
    hardware.append(pl)

# both plates are supported equipment now, not history
legacy = [x for x in legacy if x["item"] not in ("Original Plate (not CyberPlate)", "Travel Plate (T-Plate)")]

# ---------------------------------------------------------------- text corpus + manifest
corpus = []
for f in sorted(glob.glob(f"{RAW}/pages__*.body.txt")):
    slug = os.path.basename(f).replace("pages__", "").replace(".body.txt", "")
    corpus.append({"kind": "page", "id": slug, "url": f"{B}/pages/{slug}",
                   "file": os.path.relpath(f, ROOT), "chars": len(open(f).read())})

MANUAL_URLS = {
    "pdf__bandmanual.pdf": "https://cdn.shopify.com/s/files/1/0550/6242/9875/files/bandmanual.pdf",
    "pdf__cyberplatemanual.pdf": "https://cdn.shopify.com/s/files/1/0550/6242/9875/files/cyberplatemanual.pdf",
    "pdf__barmanualv1.pdf": "https://cdn.shopify.com/s/files/1/0550/6242/9875/files/barmanualv1.pdf",
    "pdf__Bar_Manual_v1.pdf": "https://cdn.shopify.com/s/files/1/0550/6242/9875/files/Bar_Manual_v1.pdf",
    "pdf__Belt_Manual.pdf": "https://cdn.shopify.com/s/files/1/0550/6242/9875/files/Belt_Manual.pdf",
    "pdf__door_anchor_manual.pdf": "https://cdn.shopify.com/s/files/1/0550/6242/9875/files/door_anchor_manual.pdf",
    "pdf__PlateManualv1.pdf": "https://cdn.shopify.com/s/files/1/0550/6242/9875/files/PlateManualv1.pdf",
    "pdf__TPlateManualv1.pdf": "https://cdn.shopify.com/s/files/1/0550/6242/9875/files/TPlateManualv1.pdf",
}
for pdf, url in sorted(MANUAL_URLS.items()):
    stem = pdf[: -len(".pdf")]
    emb, ocr = f"{stem}.txt", f"{stem}.ocr.txt"
    emb_len = len(open(os.path.join(RAW, emb)).read()) if os.path.exists(os.path.join(RAW, emb)) else 0
    has_ocr = os.path.exists(os.path.join(RAW, ocr))
    if emb_len > 500 or not has_ocr:
        corpus.append({"kind": "manual", "id": os.path.basename(stem), "url": url,
                       "file": os.path.relpath(os.path.join(RAW, emb), ROOT), "text": "embedded",
                       "chars": emb_len})
    else:
        corpus.append({"kind": "manual", "id": os.path.basename(stem), "url": url,
                       "file": os.path.relpath(os.path.join(RAW, ocr), ROOT), "text": "ocr",
                       "chars": len(open(os.path.join(RAW, ocr)).read())})

# every captured artefact, with the URL it came from, so the crawl is auditable
URL_OF = {}
for f in glob.glob(f"{RAW}/pages__*.html"):
    slug = os.path.basename(f).replace("pages__", "").replace(".html", "")
    URL_OF[os.path.basename(f)] = f"{B}/pages/{slug}"
for f in glob.glob(f"{RAW}/product__*.html"):
    h = os.path.basename(f).replace("product__", "").replace(".html", "")
    URL_OF[os.path.basename(f)] = f"{B}/products/{h}"
for f in glob.glob(f"{RAW}/products__*.html"):
    h = os.path.basename(f).replace("products__", "").replace(".html", "")
    URL_OF[os.path.basename(f)] = f"{B}/products/{h}"
for f in glob.glob(f"{RAW}/collections__*.html"):
    h = os.path.basename(f).replace("collections__", "").replace(".html", "")
    URL_OF[os.path.basename(f)] = f"{B}/collections/{h}"
for f in glob.glob(f"{RAW}/blogs__*.html"):
    URL_OF[os.path.basename(f)] = f"{B}/blogs/news"
URL_OF["products_all.json"] = f"{B}/collections/all/products.json?limit=250"
URL_OF["home.html"] = B + "/"
URL_OF["blog__blogs-news-atom.html"] = B + "/blogs/news.atom"
URL_OF["band_ladder_dom.json"] = f"{B}/pages/band-stacking-chart"
URL_OF.update({os.path.basename(k): v for k, v in MANUAL_URLS.items()})

sources = []
for f in sorted(glob.glob(f"{RAW}/*")):
    b = os.path.basename(f)
    if b.endswith(".html") or b.endswith(".pdf") or b in ("products_all.json", "band_ladder_dom.json"):
        sources.append({"file": os.path.relpath(f, ROOT), "bytes": os.path.getsize(f),
                        "url": URL_OF.get(b)})


# ---------------------------------------------------------------- product text + collection membership
os.makedirs(f"{OUT}/product_text", exist_ok=True)
for handle, p in products.items():
    body = html_text(p["body_html"])
    with open(f"{OUT}/product_text/{handle}.txt", "w") as f:
        f.write(f"# {p['title']}\n# source: {B}/products/{handle}\n\n{body}\n")

collections_index = []
for f in sorted(glob.glob(f"{RAW}/collections__*.html")):
    name = os.path.basename(f).replace("collections__", "").replace(".html", "")
    collections_index.append({"name": name, "url": f"{B}/collections/{name}"})

catalog = {
    "meta": {
        "vendor": "Harambe System",
        "source_site": B,
        "retrieved": "2026-12-12",
        "method": "read-only crawl of sitemap-discovered public pages, the public Shopify "
                  "collection product feed, product pages and the public PDF manuals (OCR)",
        "policy": "store /agents.md permits read-only browsing of public HTML; no cart, checkout, "
                  "account or locale-mirror requests",
        "caveat": "Vendor marketing copy. lbf ranges are the manufacturer's published ratings, not "
                  "measurements, and are not curve points at stated elongations.",
        "counts": {"products": len(products), "pages": len(corpus), "exercises": len(exercises),
                   "band_ladder_rows": len(ladder), "bands": len(bands)},
    },
    "bands_38in": bands,
    "bands_deficit_34in": deficit,
    "hardware": hardware,
    "accessories": accessories,
    "collections_index": collections_index,
    "collections_note": "Membership is not extracted: the grid paginates at 16 and empty collections "
                        "render an unrelated 'you may also like' block, so a scraped handle list is not "
                        "a reliable collection membership. Use product_type / the product feed instead.",
    "legacy_items": legacy,
    "muscle_taxonomy": taxonomy,
    "band_ladder": ladder,
    "exercises": exercises,
    "programs": [program],
    "mechanics": mechanics,
    "text_corpus": corpus,
    "raw_artefacts": sources,
    "coverage": {
        "sitemap_pages": 19, "sitemap_products": 28, "sitemap_collections": 13, "sitemap_blog_articles": 0,
        "pages_captured": len(glob.glob(f"{RAW}/pages__*.html")),
        "product_pages_captured": len(glob.glob(f"{RAW}/product__*.html")) + len(glob.glob(f"{RAW}/products__*.html")),
        "collection_pages_captured": len(glob.glob(f"{RAW}/collections__*.html")),
        "product_json_captured": 28,
        "manuals_captured": len(glob.glob(f"{RAW}/pdf__*.pdf")),
        "note": "the store's only blog (/blogs/news) renders empty: zero articles exist",
    },
}

with open(f"{OUT}/catalogue.json", "w") as f:
    json.dump(catalog, f, indent=1)
for k in ("bands_38in", "hardware", "exercises", "band_ladder"):
    with open(f"{OUT}/{k}.json", "w") as f:
        json.dump(catalog[k], f, indent=1)
with open(f"{OUT}/programs.json", "w") as f:
    json.dump(catalog["programs"], f, indent=1)

print(json.dumps(catalog["meta"]["counts"], indent=1))
print("bands:", [(b["label"], b["lbf_singled"], b["width_in"], b["layers"]) for b in bands])
print("hardware:", [(h["id"], h["kind"]) for h in hardware])
print("sessions:", [(s["title"], [(v["kit"], [(e["name"], e["setup"], e["optional"]) for e in v["exercises"]]) for v in s["variants"]]) for s in program["sessions"]])
print("ladder rows:", len(ladder), "exercises:", len(exercises))

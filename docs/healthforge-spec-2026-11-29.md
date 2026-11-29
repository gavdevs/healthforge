# HealthForge — Requirements & Tech Stack Spec

**Name:** **HealthForge** — locked by Gav 2026-11-29. The pairing: Chef writes meals into **mealforge**, Coach writes health into **HealthForge**. Collisions are known and knowingly accepted (§11): this is built for Gav first; if it ever becomes a product, renaming then is cheap — the ecosystem pairing is the real identity.
**Date:** 2026-11-29 · **Rev 4** · **Status:** Draft for review, nothing built yet
**Shape:** One self-hosted monolith (web UI + API + MCP server in a single container), mealforge-style, hosted on your server. Light Phone app later, same playbook as `mealforge-light-phone`.

**What changed in rev 2 (your feedback):** name placeholder dropped · mealforge relicensed to match · food data switched from bundled databases to **API-first with a local cache** (§2.2) · mealforge bridge switched to **manual ingredient mapping you control**, with grams-first (scale) recipe logging (§8) · charts: **Recharts** · barcode + label scanning added to the future roadmap (§9) · hosting: your server.
**What changed in rev 3:** license corrected to **AGPL-3.0** (you meant AGPL, not GPL — mealforge flipped too, commit `90ce1e2`) · **app-ID standing rule recorded**: all new mobile app IDs follow `com.loosewire.<appname>` · competitive research folded into the verdict — the MCP-fitness lane is **crowded, not empty** (§0) · naming graveyard documented (§10).
**What changed in rev 4:** **name locked — HealthForge** · LP3 app ID concretized to `com.loosewire.healthforge` · ecosystem-axis competitive check folded into §0/§11 · Almanac-inspired time-off windows added to the engine guardrails (§7).

---

## 0. Verdict (read this first)

Build a **self-hosted, bot-native health tracker**: a food/calorie/macro diary on top of open food APIs, an adaptive weekly macro engine (MacroFactor's math, documented below), workout plans and logging pushed by the Coach bot over MCP, weight-trend tracking, progress photos, and lightweight fasting/water logging. Coach pushes both the workout plan and the calorie/macro plan into the app; the app records what you actually do and eat; a `get_weekly_summary` MCP tool hands Coach everything he needs for the Sunday review; Coach pushes next week's plan. Chef recipes stay in mealforge as the recipe base — you map their ingredients to real foods once, then log weighed portions against them.

**Tech stack: a deliberate mirror of mealforge.** Hono + tRPC + `@hono/mcp` + better-sqlite3 + drizzle on the API; React 19 + Vite + Tailwind 4 + TanStack Router/Query + Recharts on the web; pnpm + nx monorepo; one Docker image to GHCR; single SQLite file + a photos folder; **AGPL-3.0**, like mealforge as of today. Food search runs **API-first** — USDA FoodData Central + Open Food Facts at query time, with every food you pick cached locally and searchable instantly via SQLite FTS5 (verified working on the exact driver version mealforge pins — evidence in §11). No multi-hundred-MB seed database, no import pipeline to maintain.

**Why this is worth building (rewritten in rev 3 — the lane is crowded, not empty).** The 2026 AI-fitness wave has arrived: self-hosted MCP fitness logging already exists — **Almanac** (self-hosted web app + a 77-tool MCP server covering meals/training/weight/sleep, BSD-2, actively maintained, OAuth/PAT auth) and **openGym** (AGPL, workouts + MCP) — and the cloud side has **Gauge** (sport fueling, ships its own MCP server) and **Wrought** (MCP-first logging with watch ingestion). The wave killed nineteen name candidates too: "Tare" is taken by four calorie apps, "Chalk" by five gym loggers, "Almanac Fit" is on the Play Store right now. What none of them does is the **ecosystem play** — your actual bet, checked axis by axis on 2026-11-29: **(1) Agent owns the planning** — contested but unsolved. athletedata sells a _hosted_ adaptive AI coach ($39/month, their agent, "messages you first" — proof people already pay for this loop); openGym lets an agent write routines and set the week, but has no nutrition and no engine; Almanac ships nutrition _phases_ with targets + adherence and a back-calculated TDEE, but nothing owns the loop — its built-in assistants are a meal parser and an insights summarizer, and there is no plan lifecycle, no weekly review surface, no guarded engine. **(2) Meal plans bridged into calorie tracking from a companion recipe app** — nobody, anywhere in the lane. The closest thing on earth is Almanac's chat assistant parsing a recipe you paste into conversation — exactly what you rejected in favor of mealforge plus your own mappings. **(3) A multi-app household ecosystem on one agent mesh** (Chef → mealforge, Coach → this app, LP3 clients, one gateway) — nobody; every entrant is a single-purpose app or gateway. Almanac is an agent-_readable_ log; ours is an agent-_driven_ coach that already lives in the house. Build v1 for your own loop; the product wedge is the loop plus the ecosystem, with athletedata's $39/month coach as the pricing signal that this category is already being paid for.

---

## 1. The product in one page

The core loop — the pieces each exist somewhere now, but no product connects them all under a standing coach:

```
        push_workout_plan / push_nutrition_plan
┌──────────┐   (MCP, streamable HTTP)   ┌──────────────────────────────┐
│  Coach   │ ──────────────────────────▶│  HealthForge                 │
│  (bot)   │                            │  • food diary (kcal/macros/  │
│          │◀────────────────────────── │    micros) + food search     │
│ Sunday   │   get_weekly_summary:      │    (USDA + OFF APIs, cached) │
│ review:  │   adherence, weight trend, │  • active workout plan + log │
│ adjust,  │   expenditure estimate,    │  • active macro plan         │
│ push     │   workout completion       │  • weight trend + photos     │
└──────────┘                            │  • fasting / water           │
     ▲                                   └──────────────────────────────┘
     │ mealforge = recipe base (unchanged): Chef pushes recipes/plans  │
     │ there as today; the app imports them, you map ingredients to     │
     │ real foods + grams, and log weighed portions.                   ▲
                                                    web UI      LP3 app
                                                    (v1)        (later)
```

Three clients, one server: **you** (web UI, later the Light Phone app), **Coach** (MCP — he writes plans, reads summaries, logs weight/food you tell him in chat), and **mealforge** (recipe source — chef recipes become trackable foods after a one-time mapping you do in the app).

---

## 2. What the existing apps do (research findings)

Everything below was pulled 2026-11-29. Sources inline.

### 2.1 The food-database problem (and how the best apps solve it)

**MyFitnessPal** is the scale reference: 14–20 million foods depending on which of their own pages you read ([MyFitnessPal blog](https://blog.myfitnesspal.com/how-food-database-works), accessed 2026-11-29; [validation study](https://pubmed.ncbi.nlm.nih.gov/33084583)). The size comes from user submissions, and it's the source of their biggest weakness: entries are frequently wrong or duplicated, with a green-checkmark tier as the only quality signal. Peer-reviewed validation work found MFP misestimates intakes because of database inaccuracies ([PMC11221275](https://pmc.ncbi.nlm.nih.gov/articles/PMC11221275)), and a 2026 branded-item audit found roughly 38% of sampled items had ≥5% macro discrepancies versus the manufacturer's label ([Clinical Nutrition Report review](https://clinicalnutritionreport.com/reviews/myfitnesspal), 2026).

**Cronometer** is the accuracy reference and the model to copy. It uses a **two-tier database**: lab-analyzed generic foods (NCCDB ~17,000 foods with ~70 nutrients each, USDA SR Legacy, plus Canadian/Irish/Australian/New Zealand national datasets) for full micronutrient profiles, and label-only branded products (barcode → manufacturer label data) which carry only what's printed. User submissions are staff-verified before publishing. They display the nutrient count per food so you can see whether you're logging a 70-nutrient lab entry or a 6-field label entry ([Cronometer data sources](https://support.cronometer.com/hc/en-us/articles/360018239472-Data-Sources); [accuracy tips](https://cronometer.com/blog/accurate-data-tips); marketing claims 82–84 trackable nutrients, [cronometer.org](https://cronometer.org), accessed 2026-11-29).

**Lesson for us:** never present one undifferentiated pile of foods. Every food row carries a **provenance badge** (`lab` / `label` / `user` / `recipe`) and a nutrient count; search results rank lab data above label data; label/user entries are visually de-emphasized but never blocked (MFP's size advantage for weird branded products is real).

### 2.2 The two food APIs we'll call (and why we're not hosting the databases)

Two open datasets cover "generic whole foods" and "branded products" respectively, and **both are queryable over free APIs** — which is how we'll use them. Self-hosting the full databases was considered and rejected for v1 (reasoning below).

**USDA FoodData Central** — public domain, CC0, no strings (attribution requested as a courtesy) ([API guide](https://fdc.nal.usda.gov/api-guide/)). Five data types; the ones that matter: **Foundation Foods** (analytical, updated twice a year), **SR Legacy** (the classic ~7,800-food Standard Reference), **FNDDS** (survey foods with portion weights), and **Branded** (label data with UPCs, monthly). The whole-database claim is "hundreds of thousands of foods, tens of millions of nutrient values" ([USDA ARS interview](https://www.ars.usda.gov/oc/utm/taking-a-deep-dive-into-fooddata-central/)). **API usage:** free data.gov key, 1,000 requests/hour default ([API guide](https://fdc.nal.usda.gov/api-guide/)) — orders of magnitude more than one person logging food will ever need. Food-detail responses carry the full nutrient list for Foundation/Survey/SR Legacy foods, which is where micronutrient depth comes from.

**Open Food Facts** — 3.7M+ crowd-contributed packaged products (April 2025), licensed **ODbL** for the database (DbCL for contents, CC-BY-SA for images) ([data page](https://world.openfoodfacts.org/data); [reuse wiki](https://wiki.openfoodfacts.org/Reusing_Open_Food_Facts_Data)). **API usage:** no key required, v3 API (current v3.6); their own stated rule is _"use the API for live search/barcode lookups, never bulk-download through it"_ ([API docs](https://openfoodfacts.github.io/documentation/docs/Product-Opener/api)) — runtime lookups are exactly the sanctioned use case. The full database is big (nightly JSONL export: 13 GB gzipped / 81+ GB raw, Nov 2026), which is precisely why we won't host it.

**Our decision — API-first with local cache-on-selection:**

- Food search hits **local data first** (FTS5 over everything you've ever picked, plus custom foods and mapped recipes — instant), then merges **live USDA + OFF results** (debounced, per-source timeout). Whatever you select is written to the local `foods` table with its full nutrient vector, so the everyday stuff becomes one-tap forever.
- **Why not self-host:** your volume is ~10–20 lookups/day; both APIs are free (USDA needs a one-time free key signup, OFF needs nothing); skipping the bundle removes a 300–500 MB seed file, an import pipeline, and a data-refresh job from the v1 build. Barcode scanning later is API-native anyway — OFF _is_ the barcode database.
- **The honest trade:** the first time you log something new it's a web round trip (OFF occasionally runs slow, ~1–3 s, sometimes 503s); if an API is down, _new_ branded products are temporarily unavailable — your cached foods, custom foods, and recipe mappings are unaffected.
- **Optional later, off by default:** a "bulk offline import" power-user flag (USDA full download, ~300 MB; or an OFF filtered slice via DuckDB, their recommended slicing tool) for people who want full offline. The main path stays API-first.
- **License note:** runtime API queries carry no obligations — no attribution duty beyond courtesy, nothing share-alike. ODbL only bites if you _redistribute_ an OFF-derived database, which this design never does. (Relevant later only if we ever ship the optional bulk import in a public build.)

### 2.3 How calorie/macro logging actually works (the diary pattern)

Every app in this space uses the same core pattern, and it's the right one: a **day view divided into meal occasions** (breakfast/lunch/dinner/snack), each entry = food × quantity, totals roll up live against today's targets. Waistline — the best OSS calorie counter (Android, GPLv3, on F-Droid) — is the reference for the cache-first behavior we're mirroring: foods live in a **local database**, online OFF/USDA search is the fallback you use when the local list doesn't have something, and barcode scans fetch from OFF, with a prompt to contribute missing products ([Waistline README/FAQ](https://github.com/davidhealey/waistline/)). It also demonstrates the "diary + goals + statistics over time" page structure, and JSON import/export for ownership ([FAQ](https://github.com/davidhealey/waistline/blob/master/FAQ.md)).

Standard conveniences to copy from the commercial apps: recents/favorites at the top of search, copy-a-previous-meal, per-food named portions ("1 slice", "1 cup") alongside grams, and a quick-add (kcal + macros only, no food) for restaurant meals. Since you weigh everything on a kitchen scale, **grams is the default quantity input everywhere**; named portions are the secondary option.

### 2.4 Weight tracking: it's all about the trend line

Scale weight is noise (water, glycogen, gut contents); every serious app smooths it. **MacroFactor's** approach, documented in their knowledge base: linearly interpolate missing weigh-ins, then compute a **moving average weighted toward recent values**; the trend line — not the scale number — drives everything downstream ([weight trend article](https://help.macrofactorapp.com/en/articles/21-weight-trend)). **openScale** (open-source weight tracker, Android) offers both simple moving average and exponential smoothing, with a max-gap-days setting, and tracks the standard body-metric suite (BMI, body fat, LBM, water %, waist/hip ratios, visceral fat) ([openScale](https://github.com/oliexdev/openScale)).

**Lesson:** the app's canonical weight number is trend weight; the raw entry is kept but never used for decisions. Rate-of-change of trend weight (kg/week) is the number Coach and the engine actually consume.

### 2.5 The adaptive engine: MacroFactor's math + Carbon's guardrails

This is the heart of the "each week it takes into account how much you ate and adjusts the macro plan" behavior, and MacroFactor documents their algorithm openly — deterministic, no ML:

- **Energy balance identity:** `calories in − Δ stored energy = calories out`. Rearranged: `expenditure ≈ mean intake − (Δ stored energy implied by weight change)` ([Expenditure article](https://help.macrofactor.com/en/articles/20-expenditure)).
- **Tissue energy density:** fat stores more energy per kg than lean tissue, and the fat/lean mix of a given weight change shifts with rate (slow loss → more fat fraction). Their docs describe the qualitative model without publishing constants ([algorithms & philosophy](https://macrofactor.com/macrofactors-algorithms-and-core-philosophy)).
- **Adherence-neutral:** next week's targets are computed from what you _actually_ ate and how your weight _actually_ moved — never as punishment/reward for following the plan. Each week is a self-contained unit; there is no "make up for last week" ([adjustments article](https://help.macrofactorapp.com/en/articles/222-how-does-macrofactor-make-adjustments-for-a-weight-gain-or-weight-loss-goal)).
- **Convergence:** estimates move after ~a week and stabilize within 14–30 days of consistent logging; V3 of their algorithm picked up durable trends 1–5 days sooner while making day-to-day updates ~35% smaller, ~10% more accurate overall ([V3 writeup](https://macrofactor.com/expenditure-v3)).

**Carbon Diet Coach** (Layne Norton's app) runs the same weekly check-in loop with a different authority model — and its published guardrails are the right safety rails regardless of who computes the number: make **small** changes when progress stalls, keep a **calorie floor** (below which it recommends switching to maintenance/reverse dieting), **don't react to under-logged weeks**, and **hold protein steady** by default while calories shift ([Carbon coaching overview](https://help.joincarbon.com/en/articles/5296570-what-is-carbon-and-how-does-the-coaching-system-work); [App Store description](https://apps.apple.com/us/app/carbon-macro-coach-tracker/id1437820611)).

**Our design (spec'd in §7):** the app implements the deterministic math as a _suggestion engine_ with Carbon-style guardrails; **Coach is the decision-maker** — he reads the summary, decides, and pushes. The engine is what makes the product standalone-sellable later (auto-pilot mode).

### 2.6 Micronutrients

Cronometer's two-tier reality (§2.1) is the honest model: full micro panels exist only for lab-analyzed generic foods; label data carries only what the label carries. So: store the **full nutrient vector** per food (USDA detail responses ship ~150 nutrient fields), display a micronutrient coverage view against reference values (FDA Daily Values / DRI), and — copying Cronometer — **show the nutrient count per food** so a 4-field OFF product never masquerades as a complete entry. Micronutrient gaps are informational, not plan-driving, in v1.

### 2.7 Workout tracking

**wger** is the OSS reference (self-hosted, AGPL, Django + Docker, 7k+ GitHub stars): routines with **automatic weight-progression rules**, guided session-by-session logging, a community exercise wiki of 930+ exercises (initial exercise/ingredient data CC-BY-SA), nutrition logging backed by OFF (3M+ foods), weight + custom measurements, and a progress photo gallery ([wger GitHub](https://github.com/wger-project/wger); [features](https://wger.de/en/software/features); [license note](https://wger.readthedocs.io/)). Commercially, Strong/Hevy define the logging UX (sets × reps × weight × RPE, rest timer, ePR tracking — Hevy documented in the [progress-photo comparison](https://fimbl.app/blog/best-progress-photo-apps), accessed 2026-11-29). And the MCP-native wave arrived in 2026: Almanac exposes training/recovery windows over its 77 tools; openGym ships an AGPL MCP path for routines and logging ([Almanac](https://almanac-fitness.com/); [opengym-mcp](https://glama.ai/mcp/servers/PatrykCzechowski/opengym-mcp)).

**Lesson:** the workout half is _plan + log_. Coach's plan arrives structured (weeks → sessions → exercises with sets/reps/target RPE/progression scheme); the app renders today's session as a checklist of set-groups, you tap through logging actuals, and the progress views are volume-per-muscle-group and rep-max history. We don't need wger's community exercise wiki; we need our own exercise table (seeded with a small starter set) plus a progression-notes field Coach fills in plain language.

### 2.8 Progress photos

MacroFactor is the pattern to copy, and its docs are unusually specific: photo slots are **front / side / back, one of each per day**, uploaded as part of a dated **Body Metrics entry** so the picture, that day's weight, and tape measurements arrive as one record; the gallery compares two dates side-by-side and can generate before/after shares; cadence recommendation is roughly **monthly**, with consistency (same time of day, location, distance, pose) stressed over frequency ([how-to](https://help.macrofactorapp.com/en/articles/346-how-to-add-progress-photos); [tips](https://help.macrofactorapp.com/en/articles/349-tips-for-taking-good-progress-photos); [2026 comparison review](https://nutriscan.app/blog/posts/best-app-progress-photos-body-measurements-2026-a165923349)). Their privacy note (Firebase-hosted, US) is exactly what a self-hosted app answers better: **photos never leave your server.**

**Our design:** a dated "progress entry" = weight (if logged that day) + optional tape metrics + up to three pose-tagged photos, stored on disk next to the SQLite file, EXIF stripped, thumbnail + full image, side-by-side compare UI. Deliberately **never exposed via MCP** — Coach doesn't need pixels, and body photos shouldn't transit chat infrastructure.

### 2.9 Fasting and water: keep them small

Zero — the most popular fasting app — is a timer with presets (16:8, 18:6, 20:4/OMAD, circadian, 36-hour, custom multi-day), editable start/end times, streaks, and a mood journal ([Play listing](https://play.google.com/store/apps/details?id=com.zerofasting.zero)). That's the whole feature. Meanwhile the #1 community complaint about fasting apps right now is bloat — subscription walls and creeping feature sprawl ([r/fasting, Jan 2026](https://www.reddit.com/r/fasting/comments/1q5kjhw/where_did_all_the_good_fasting_apps_go/)). Same for water: a quick-add counter with a daily goal.

**Lesson:** fasting = fast log with a live timer + history; water = one-tap adds + daily goal. No streak gamification, no "fasting zones" pseudoscience screens. These are week-sized features, not month-sized ones.

### 2.10 What mealforge gives us — and what it doesn't

mealforge stays exactly what it is: **the recipe base**. Chef keeps pushing recipes and meal plans there as today, untouched. What mealforge does _not_ have (read from the local repo, `~/Projects/mealforge/apps/api/src/db/schema.ts`, inspected 2026-11-29): nutrition data. Recipes carry `servings` (default 4); ingredients are grocery-shaped — name + quantity + unit + store section. So the app adds the nutrition layer on its side: **you** import a chef recipe into the app and map each ingredient line to a real food and a real gram amount (once per recipe), the app computes per-portion and per-cooked-gram nutrition, and from then on "I ate 412 g of the chili" is a complete diary entry. mealforge's lifecycle pattern (upcoming/active/completed plans with a single-active partial unique index, `source: 'agent' | 'manual'` rows) is also the model for our plan tables.

---

## 3. Requirements

### 3.1 Product stance

- v1 is **single-user** (you). The schema carries a profile id from day one anyway, so a second profile later is a feature, not surgery — but nothing in v1's UI or flow assumes anyone else exists.
- **Self-hosted on your server**, private-network security model identical to mealforge: no built-in auth, run on Tailscale, no public exposure. Progress photos make this stance more important than it was for mealforge. (Almanac chose OAuth/PAT auth for a multi-user world; we can borrow that later if this ever goes multi-user — §10.)
- **Bot-native:** every feature a human does in the UI has an MCP surface where it makes sense for Coach; every number Coach needs for the Sunday review comes back from one tool call.
- **License: AGPL-3.0** — your explicit correction (you meant AGPL, not GPL), and mealforge was flipped to match (commit `90ce1e2`). For a self-hosted _server_ app, AGPL's §13 means anyone interacting with a modified copy over a network must be offered the source — trivially satisfied in a Tailscale single-user deployment (you are the user and you have the source), and exactly the copyleft teeth you want for the product path. Product-path note: as sole copyright holder you can still dual-license commercially later, provided outside contributions arrive under a CLA.
- **Standing rule (2026-11-29):** all new mobile app IDs follow `com.loosewire.<appname>` (applicationId / package name), for any Android or other mobile app work. Existing published apps keep their current IDs unless you explicitly ask for a migration — package renames break signing and update paths.

### 3.2 Functional requirements

**Logging core**

- **FR-1 Food diary.** Day view with meal occasions (breakfast/lunch/dinner/snack), each entry = food × quantity — **grams by default** (you weigh everything; named portions secondary), live kcal/macro totals vs. today's targets, micronutrient panel per day. Copy meal / copy day. Quick-add (kcal+macros only). Done when: a full day of eating can be logged from search in <10 taps per entry, and cached foods log with zero network calls.
- **FR-2 Food search.** Search hits **local data first** (FTS5 over your cache + custom foods + mapped recipes — instant), then merges live results: OFF (branded products) and USDA FDC (generic foods, when `USDA_API_KEY` is set). Results show provenance badge (`lab`/`label`/`user`/`recipe`) + nutrient count + brand/barcode, ranked lab-tier above label-tier. Selection caches the food locally, permanently. Manual barcode entry field (camera scanning is a later-phase feature, §9). Done when: "chicken breast", "cottage cheese", and a barcode number all resolve to a loggable food in <2 s, and a second search for the same food is instant from cache.
- **FR-3 Custom foods.** Create/edit foods in-app (label entry), with portions. Done when: a restaurant meal can be saved once and reused.
- **FR-4 Weight.** One-tap daily weigh-in (kg or lb), trend line (interpolated + recency-weighted, §7), rate-of-change readout, raw vs. trend on the chart. Optional extra body metrics on the same dated entry (body fat %, waist cm — breadth still open, §10). Done when: missing days don't break the trend and the rate number is stable week-to-week.
- **FR-5 Progress photos.** Dated progress entries: up to three pose-tagged photos (front/side/back) + optional tape metrics; EXIF stripped; side-by-side compare of any two dates; photos stored on disk under the data dir. Done when: a month of entries can be browsed and compared without leaving the app, and no photo is reachable via any MCP tool.
- **FR-6 Fasting.** Start/end a fast (timer, editable timestamps), protocol presets (16:8 etc. + custom), history list. Done when: it never takes more than one tap to start or end a fast.
- **FR-7 Water.** Quick-add presets (e.g. 250/500/750 ml), daily goal bar, per-day history. Done when: logging a glass is one tap from the dashboard.

**Plans and the engine**

- **FR-8 Nutrition plan lifecycle.** Coach pushes a weekly plan via MCP: daily kcal + protein/carb/fat targets (or a weekly budget with per-day overrides), a plain-language rationale, optional protein floor. Exactly one active plan (partial unique index, mealforge pattern); history browsable with adherence overlay. Done when: `push_nutrition_plan` → the web dashboard shows new targets within a refresh, and the previous plan is preserved.
- **FR-9 Weekly summary + engine.** The app deterministically computes (§7): adherence (planned vs actual per day), weight trend + rate, expenditure estimate with confidence/flags, suggested next-week targets with guardrails applied. Exposed as a dashboard "weekly check-in" view and the `get_weekly_summary` MCP tool. Done when: numbers match a hand-checked worked example, and an under-logged week produces "no change suggested" instead of garbage.
- **FR-10 Workout plan lifecycle.** Coach pushes a structured plan via MCP: name, weeks → sessions → exercises (sets, rep targets, load scheme or RPE target, progression notes), rationale. One active plan; web renders today's/this week's sessions as a guided log (set-groups with actual reps/weight/RPE); completion marks; history with volume and rep-max charts per exercise. Done when: you can run a session from the phone-web UI (PWA) with the log persisting, and Coach's Sunday summary reports completion %.

**Integrations**

- **FR-11 mealforge recipe bridge (manual mapping, scale-first).** mealforge is the recipe base, unchanged — Chef keeps pushing recipes there. The app adds a **Recipes** section: import a mealforge recipe (by recipe id over MCP, or from a "Chef recipes" list in the web UI via `MEALFORGE_URL`) → a mapping screen where **you** map each ingredient line to a real food and real grams (search per line, one-tap accept of the top suggestion, or pick your own; gram guesses pre-parsed from the recipe quantity where parseable). One-time per recipe; stored as a `recipe`-provenance food. Optional **cooked-total-weight** field: weigh the finished pot once, and the recipe's nutrition is per-cooked-gram — "I ate 412 g of the chili" is then an exact diary entry (without it, logging is per raw portion/servings). `log_mealforge_recipe` (MCP) logs grams or portions of a mapped recipe to a meal occasion in one call. Re-sync from mealforge available; logged history is snapshot-protected. Done when: a 10-ingredient recipe maps in a few minutes of one-time work, and a typical 4-serving recipe logs within 20 kcal of a manual ingredient-by-ingredient log.
- **FR-12 Coach MCP surface.** The full tool list in §6. Coach profile config gains the server entry (same `mcp_servers:` pattern as the mealforge entry in `~/.hermes/config.yaml`), and the repo ships a coach-facing skill (`skills/health-coaching/SKILL.md`, modeled on mealforge's meal-planning skill) teaching the intake → push → Sunday review → adjust loop and the two-step plan push. Done when: the Sunday 17:00 MST review cron can be re-pointed to read `get_weekly_summary` and push the next week without any manual data entry.

### 3.3 Non-functional requirements

- **NFR-1 Deployment:** one Docker image (amd64 + arm64) from GHCR, `docker compose up -d`, data in one folder (SQLite file + `photos/`), on your server next to mealforge. Config: `APP_URL`, `USDA_API_KEY` (free data.gov key, enables USDA live search), `OFF_COUNTRY` (default `us`), `MEALFORGE_URL` (optional, enables the recipe bridge).
- **NFR-2 Performance:** cached/local food search p95 < 100 ms; dashboard first paint < 1 s on the Light Phone's webview-class hardware (this is the constraint that keeps the LP3 port cheap later).
- **NFR-3 Privacy:** photos and logs never leave the host; no third-party analytics; no external calls except USDA/OFF APIs at search time (logged).
- **NFR-4 Data ownership:** full export (JSON: foods, diary, weight, plans, logs, workouts, photos metadata) and import. Backup = copy the data dir.
- **NFR-5 Reliability:** SQLite with WAL; single process; no queues, no Redis, no workers — background work (the weekly engine snapshot at check-in time) runs on an interval timer inside the API process (mealforge-scale, not wger-scale; wger's Celery+Redis is the anti-lesson for a household app).
- **NFR-6 Testing:** vitest unit + property tests (fast-check, mealforge pattern) with emphasis on the engine: monotonicity (raising logged intake with weight held flat must raise expenditure), guardrail clamps, and under-logged-week neutrality. tRPC endpoints and MCP tools integration-tested.
- **NFR-7 Monorepo:** `apps/api`, `apps/web`, `packages/{shared,config,ui}` exactly like mealforge; one repo in `~/Projects/`, monolithic deploy.
- **NFR-8 External API resilience:** per-source timeouts (~3 s), OFF 503/backoff handling, and **cache-first query order** so a down API never blocks logging local/custom/recipe foods. USDA key optional: without it, live generic-food search is OFF-only and the app still works (cache + customs + recipes + OFF branded).
- **NFR-9 Verification:** repo ships `scripts/verify-mcp.sh` (mealforge pattern) smoke-testing the MCP endpoint; e2e Playwright for the diary happy path.
- **NFR-10 Mobile IDs:** the LP3 app (and any future mobile client) uses applicationId `com.loosewire.healthforge` per the standing rule in §3.1.

### 3.4 Explicit non-goals for v1

Barcode **camera** scanning and label-photo scanning (roadmap, §9), wearables/HealthKit/GPS workout tracking, social features, recipe _authoring_ in-app (mealforge owns that), AI photo-to-calorie estimation, multi-user auth (see Almanac's OAuth/PAT pattern if multi-user ever matters), payments, bulk database hosting. Fasting/water are in v1 but deliberately tiny (§2.9).

---

## 4. Tech stack

The decision rule: **you already run this exact stack in production for mealforge** (`~/Projects/mealforge/package.json` + `apps/api/package.json`, inspected 2026-11-29) — same deploy path, same testing tooling, same MCP wiring, same PWA approach, and the LP3 fork playbook already exists against it. Nothing below is new to your infrastructure except the food-API client layer and the engine.

| Layer       | Choice                                                                                                                                   | Why                                                                                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Monorepo    | pnpm + nx, `apps/{api,web}`, `packages/{shared,config,ui}`                                                                               | Identical to mealforge; muscle memory + shared tooling                                                                                                                   |
| API         | Hono on `@hono/node-server`                                                                                                              | Same; serves web + tRPC + MCP from one process/port                                                                                                                      |
| RPC         | tRPC v11 (typed client shared with web)                                                                                                  | Same; `@trpc/client` + `@trpc/react-query` already in mealforge web                                                                                                      |
| MCP         | `@hono/mcp` + `@modelcontextprotocol/sdk`, streamable HTTP at `/mcp`                                                                     | Same; coach config gains one `mcp_servers` entry                                                                                                                         |
| DB          | better-sqlite3 + drizzle-orm + drizzle-kit                                                                                               | Same; single file under `./data/`                                                                                                                                        |
| Food data   | **USDA FDC API + OFF API, cache-on-selection** into `foods`                                                                              | §2.2; no seed DB to host, no import pipeline                                                                                                                             |
| Food search | **SQLite FTS5** over the local cache + customs + recipes (unicode61 prefix + trigram tokenizer for typos); live API results merged after | **Verified by execution today** on `better-sqlite3@12.11.1` (mealforge's pinned major): prefix query matched; trigram virtual table created (§11). No new search service |
| Validation  | zod v4                                                                                                                                   | Same; MCP input schemas + tRPC both                                                                                                                                      |
| Web         | React 19 + Vite + Tailwind 4 + TanStack Router + `vite-plugin-pwa`                                                                       | Same as mealforge web; PWA gets you installable phone-web logging before any LP3 work                                                                                    |
| Charts      | **Recharts**                                                                                                                             | Your pick in rev 2 — you like the design better; fine at this data volume                                                                                                |
| Photos      | disk (`./data/photos/`), EXIF strip + thumbnails at upload, served via local route                                                       | Privacy NFR-3; mealforge's "back up the folder" simplicity                                                                                                               |
| Build/CI    | tsup, vitest + fast-check, Playwright e2e, Biome                                                                                         | Same                                                                                                                                                                     |
| License     | **AGPL-3.0**                                                                                                                             | Your explicit call (rev 3); matches mealforge as of `90ce1e2` — hosted modifications must share source                                                                   |
| Ship        | Docker multi-arch → GHCR, `docker-compose.yml` + `.env.example`                                                                          | Same; `latest` + semver tags                                                                                                                                             |

**Differences from mealforge worth calling out:**

1. **Food-API client layer + cache** — the one genuinely new subsystem: USDA + OFF clients (typed, zod-validated responses, per-source timeout/backoff), cache-on-selection writes, and a merge in the search tRPC route.
2. **FTS5 index layer** — drizzle doesn't manage virtual tables; the food search index lives as raw SQL (create + triggers to keep in sync), beside the drizzle-managed schema.
3. **Photos on disk** — mealforge has no file storage; we add a small media route + thumbnail job.
4. **A timer inside the API** — the weekly engine snapshot runs on `setInterval` in-process, not cron (cron jobs only fire when the Hermes gateway is up; the app must not depend on it).
5. **Engine module** — pure TypeScript functions in `packages/shared` so the web, MCP, and tests all use the identical implementation.

**Coach wiring (FR-12):** add to the coach profile's MCP config the same shape the default profile uses for mealforge (`mcp_servers: <appname>: {transport: http, url: http://<host>:<port>/mcp}` — the mealforge entry sits at `~/.hermes/config.yaml` line 221 as the template), then extend coach's operating manual with the health-coaching skill's loop: pull `get_weekly_summary` in the Sunday 17:00 review, discuss the adjustment in Bot Chat, push `push_nutrition_plan` / `push_workout_plan` on confirmation.

---

## 5. Data model sketch (drizzle conventions per mealforge `schema.ts`)

Auto-increment integer ids, `timestamp_ms` columns, JSON-mode text columns, status enums as text, partial unique indexes for "one active".

| Table                   | Key columns                                                                                                                                                                                                                                                                                                  | Notes                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `foods`                 | `source` (`usda`/`off`/`user`/`recipe`), `sourceRef`, `barcode?`, `name`, `brand?`, `provenance` (`lab`/`label`/`user`/`recipe`), `nutrientCount`, `per100g` (core: kcal, proteinG, carbsG, fatG, fiberG, sugarG, sodiumMg), `micros` (JSON vector), `portions` (JSON: name+grams), `verified`, `searchText` | **Populated by cache-on-selection** (API hits), custom foods, and mapped recipes — not bulk import           |
| `food_fts`              | FTS5 virtual table on (name, brand, searchText)                                                                                                                                                                                                                                                              | Raw SQL alongside drizzle                                                                                    |
| `diary_entries`         | `date`, `mealType`, `foodId?`, `snapshot` (name + per-100g values **captured at log time**), `grams`, `kcal/macros` computed & stored, `source` (`web`/`mcp`), `recipeId?`                                                                                                                                   | **Snapshot rule:** entries store nutrition at log time, so later food-DB edits/imports never rewrite history |
| `recipes` (imported)    | `mealforgeRecipeId`, `title`, `servings`, `cookedWeightGrams?`, `matchState` (`needs-mapping`/`mapped`), `syncedAt`                                                                                                                                                                                          | Mirror of the mealforge recipe; nutrition computed after mapping                                             |
| `recipe_ingredient_map` | `recipeId`, `ingredientText`, `foodId`, `grams`, `parsedQuantity?`                                                                                                                                                                                                                                           | **Your manual mapping** — one row per ingredient line; the UI pre-suggests, you confirm                      |
| `nutrition_plans`       | `name?`, `status` (`active`/`completed`), `weekStart`, `targets` (kcal/P/C/F, optional per-day), `proteinFloor?`, `rationale`, `pushedBy` (`coach`/`manual`/`auto`)                                                                                                                                          | Partial unique: one `active`                                                                                 |
| `weight_entries`        | `date`, `kg`, `notes?`                                                                                                                                                                                                                                                                                       | Raw only; trend computed, never stored as truth                                                              |
| `body_metrics`          | `date`, `metric`, `value`                                                                                                                                                                                                                                                                                    | Tape/% metrics, joined with photos                                                                           |
| `progress_entries`      | `date`, `notes?` → `progress_photos` (`pose`, `path`, `thumbPath`)                                                                                                                                                                                                                                           | §2.8 pattern                                                                                                 |
| `workout_plans`         | `name`, `status`, `weeks` (JSON: sessions → exercises → set specs), `rationale`, `pushedBy`                                                                                                                                                                                                                  | Coach's structure, verbatim                                                                                  |
| `workout_logs`          | `date`, `planId?`, `sessionTitle`, `exercises` (JSON: actual sets {reps, kg, rpe}), `durationMin?`, `notes?`                                                                                                                                                                                                 | Actuals                                                                                                      |
| `exercises`             | `name`, `muscleGroups`, `equipment`                                                                                                                                                                                                                                                                          | Starter set seeded; growable                                                                                 |
| `fasts`                 | `startedAt`, `endedAt?`, `protocol`, `notes?`                                                                                                                                                                                                                                                                | Null end = running timer                                                                                     |
| `water_entries`         | `date`, `ml`, `createdAt`                                                                                                                                                                                                                                                                                    | Pure log; daily total derived                                                                                |
| `settings`              | key/value                                                                                                                                                                                                                                                                                                    | Units, water goal, engine config, check-in day                                                               |

(All tables carry a nullable `profileId` defaulting to 1 — single-user v1, future-proofed per §3.1.)

---

## 6. MCP tool surface (naming follows mealforge's `push_*`/`get_*`/`log_*` conventions)

| Tool                                                | Purpose                                                                                                                                                              | Primary caller      |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `push_nutrition_plan`                               | Weekly kcal + macro targets (+ rationale, protein floor, per-day overrides)                                                                                          | Coach               |
| `get_active_nutrition_plan` / `get_nutrition_plans` | Current / history                                                                                                                                                    | Coach               |
| `complete_nutrition_plan`                           | Close out a plan week                                                                                                                                                | Coach/user          |
| `push_workout_plan`                                 | Structured weeks/sessions/exercises + rationale                                                                                                                      | Coach               |
| `get_active_workout_plan`                           | Current plan                                                                                                                                                         | Coach               |
| `complete_workout_plan`                             | Archive                                                                                                                                                              | Coach/user          |
| `get_weekly_summary`                                | **The review tool**: adherence table, weight trend + rate, expenditure estimate + confidence + flags, suggested targets, workout completion %, fasting/water roll-up | Coach (Sunday cron) |
| `get_weight_trend`                                  | Trend + rate for arbitrary window                                                                                                                                    | Coach               |
| `log_weight`                                        | Log a weigh-in from chat                                                                                                                                             | Coach/user          |
| `search_foods` / `get_food`                         | Look up foods (cache first, live APIs merged; provenance included)                                                                                                   | Coach               |
| `log_food`                                          | Log a food/quick-add from chat (grams default)                                                                                                                       | Coach/user          |
| `log_mealforge_recipe`                              | Log grams or portions of a mapped recipe to a meal occasion                                                                                                          | Coach/user          |
| `import_mealforge_recipe`                           | Pull recipe from `MEALFORGE_URL`; returns it `needs-mapping` — **mapping happens in the web UI, by you**                                                             | Coach               |
| `log_water` / `log_fast`                            | Quick logging from chat                                                                                                                                              | Coach/user          |

Deliberately absent: anything returning progress **photos** (§2.8), and any automated ingredient-matching tools — mapping is a human-in-the-loop UI job (§8). (Almanac's 77 tools are the maximalist take; this surface stays deliberately small and review-shaped — every tool maps to a step in the weekly loop.)

---

## 7. The weekly engine (deterministic spec)

Pure functions in `packages/shared`, property-tested (NFR-6). All constants live in `settings` and are marked tunable defaults, not scientific claims.

**Trend weight** (per §2.4): fill missing weigh-ins by linear interpolation; trend = exponentially-weighted moving average over the interpolated series (half-life default 7 days); rate = slope of trend over trailing 14 days (kg/week).

**Expenditure estimate** over a trailing window (default 14 days):

```
expenditure ≈ meanDailyIntake − (ΔtrendWeight × tissueEnergyDensity) / windowDays
```
where `tissueEnergyDensity` blends fat (default 7,700 kcal/kg — the classic ≈3,500 kcal/lb figure) and lean (default ~1,000 kcal/kg) fractions by rate of change (slow loss → higher fat fraction, per MacroFactor's published model description; the exact blend curve is our tunable).

**Suggested targets:** `suggestedKcal = expenditure + rateGoal × tissueEnergyDensity` (rateGoal in kg/week, signed; maintenance = 0). Protein held at the current plan's value by default (Carbon's hold-protein rule); remaining kcal split across carbs/fat by the plan's stated preference.

**Guardrails (Carbon-derived, all configurable):**

- Per-week target change capped (default ±300 kcal/day) — small changes, never big cuts.
- Hard calorie floor (configurable; hitting it produces a "switch to maintenance / reverse diet" flag for Coach, not a silent cut).
- **Completeness gate:** <80% of window days with logged intake (or an implausible intake pattern) → no automatic suggestion; the summary says "insufficient data" instead of inventing a number.
- **Time-off windows (Almanac-inspired):** mark a stretch as time off (vacation, illness); those days are excluded from averages and flagged in the summary rather than dragging the expenditure estimate.
- Rate ceiling (default 1.0% bodyweight/week) with an explanatory flag when exceeded.
- **Adherence-neutral by construction:** the math sees actual intake and actual weight, never plan compliance. No make-up penalties.

**Confidence/flags output:** days of data, logging completeness, recent trend volatility, guardrail hits — so Coach (and the UI) can see _why_ a suggestion is what it is.

**Authority split:** the engine **suggests**; Coach **decides** (his pushed rationale is stored with the plan); in a future standalone/auto-pilot mode the app promotes its own suggestion at check-in time, visibly tagged `auto` — that's the productizable path, and the engine being deterministic is what makes it safe.

---

## 8. mealforge recipe bridge (manual mapping, scale-first — your call)

mealforge is unchanged: Chef keeps pushing recipes and plans there. The app adds the nutrition layer:

1. **Import.** You pick a recipe from the "Chef recipes" list in the web app (via `MEALFORGE_URL`), or Coach calls `import_mealforge_recipe(recipeId)` in chat. The recipe arrives `needs-mapping`.
2. **Map (you, once).** Mapping screen: one row per ingredient line, each with a food search box pre-filled with the suggested top hit (FTS5 over your cache; live search if nothing local) and a grams field pre-guessed from the recipe quantity where parseable ("2 lbs chicken thighs" → 907 g). One-tap accept, or search your own. Save → the recipe computes its per-100g nutrition from the mapped ingredients.
3. **Cooked weight (optional, once).** Weigh the finished pot and enter it — from then on the recipe is per-cooked-gram. Without it, logging falls back to per-portion/servings.
4. **Log by scale.** In the kitchen you scoop onto the scale: "412 g of chili" → diary entry with snapshot values. Same flow from chat: `log_mealforge_recipe(recipeId, grams=412, mealType='dinner')`.
5. **Sync.** Re-import after Chef edits a recipe; previously logged entries are untouched (snapshot rule). Mapping rows are yours and survive re-syncs.

No fuzzy-matching engine, no confidence thresholds, no alias tables to maintain — you wanted to own the mapping, and the UI is built for one-time, a-few-taps-per-line work.

---

## 9. Build phases (web-first, per your ask)

- **P0 — Scaffold.** Clone the mealforge monorepo shape (api/web/shared/config/ui), Dockerfile + compose, verify script, CI. _Done when:_ `docker compose up` serves an empty dashboard and `/mcp` answers `initialize`.
- **P1 — The tracker stands alone.** USDA + OFF API clients with cache-on-selection + FTS5 local search + diary + custom foods + weight logging with trend chart. _Done when:_ a full day of real eating logs correctly (new foods via live search, repeat foods from cache) and the trend line matches a hand calculation on synthetic data.
- **P2 — Coach enters.** MCP server v1 (`push_nutrition_plan`, `get_weekly_summary`, `log_weight`, `log_food`), engine module + property tests, coach profile wiring + health-coaching skill. _Done when:_ the Sunday review runs end-to-end off real data — summary read, plan pushed, dashboard shows it.
- **P3 — Workouts.** `push_workout_plan` + plan rendering + session logging + volume/PR views. _Done when:_ a full session logs from the PWA and completion % lands in the next weekly summary.
- **P4 — Photos.** Progress entries + compare view + disk storage/EXIF strip. _Done when:_ §3.2 FR-5 checks pass and no MCP tool can touch a photo.
- **P5 — mealforge bridge.** Import + manual mapping UI + cooked-weight + grams logging (§8). _Done when:_ FR-11 acceptance holds on a real 10-ingredient chef recipe.
- **P6 — Small trackers + polish.** Fasting, water, micronutrient coverage view, export/import.

**Future roadmap (post-v1, in rough order):**

- **Barcode camera scanning** — phone web/PWA first, LP3 app after: scan EAN/UPC → OFF lookup (USDA Branded as secondary); "not in database" → add-from-label flow. API-native by design (§2.2), nothing to re-architect.
- **Label photo scanning** — photo of a nutrition panel → OCR/vision parse → pre-filled custom-food draft you review and save (same custom-food object it creates today, just faster to get there).
- **LP3 app** — fork/branch playbook identical to `mealforge-light-phone`, consuming the same tRPC/MCP endpoints; applicationId `com.loosewire.healthforge` per the standing rule. NFR-2's perf budget is what keeps that port cheap.
- **Bulk offline import flag** — optional power-user mode (USDA full download; OFF filtered slice via DuckDB) if API dependence ever actually annoys you.
- **Auto-pilot engine mode + multi-profile (+ maybe Almanac-style OAuth/PAT auth if that day comes)** — the standalone-product path (§7).

Reordering is cheap — P4 (photos) is independent of P3/P5 if you want it earlier.

---

## 10. Decisions (resolved, and what's still open)

**Resolved by you:**

- **License:** **AGPL-3.0**, both apps. mealforge went MIT → GPL-3.0 (`06eaf13`) → **AGPL-3.0 (`90ce1e2`)** today, canonical text from gnu.org, copyright line `gavdevs` (was "LooseWire Dev" under MIT). §13 is trivially satisfied on a Tailscale household deployment; it becomes load-bearing exactly when a hosted product appears — which is the point.
- **App IDs:** standing rule saved to memory — all new mobile app IDs are `com.loosewire.<appname>`. Existing published apps keep their IDs unless you ask for a migration (renames break signing/update paths).
- **Food data:** API-first (USDA + OFF), cache-on-selection, no hosted databases.
- **Recipe bridge:** manual mapping in the app UI, scale-first grams logging, optional cooked-weight.
- **Charts:** Recharts.
- **Hosting:** your server, mealforge's neighborhood.
- **Household:** v1 is yours alone; profile-id scaffolding kept so a second person later is additive, not surgery.
- **Name (rev 4):** **HealthForge** — locked 2026-11-29 after a 24-name collision hunt. Collisions exist (healthforge.com, a pre-launch longevity company; BunnyBoss/HealthForge OSS; legacy healthforge.io) and are **knowingly accepted**: this is built for Gav first, and if it ever becomes a product, renaming at that moment is cheap. The real identity is the pairing — Chef writes into mealforge, Coach writes into HealthForge.

**Still open:**

1. ~~Name~~ → **resolved in rev 4: HealthForge.** The full 2026-11-29 collision hunt (24 candidates, all live somewhere) is preserved in §11 in case a rename ever matters: Caliper, Gauge, MacroForge, Trendline, Wrought, Tare, Caliber, Ingot, Bellwether, Datum, BodyForge, TrainForge, Kilolog, Quench, Waterline, Chalk, Edda, Almanac, Logbook, VitalForge, PlateForge, LifeForge, GramForge, KiloForge.
2. **Body-metric breadth in v1** — weight only + optional body-fat/waist, or the fuller openScale-style suite from day one?
3. **Engine tunables** — §7's defaults (half-life 7 d, ±300 kcal/day cap, 80% completeness gate, 1%/week rate ceiling) get finalized when P2's property tests run against your first real weeks of data.
4. **Pre-P0 homework (recommended):** ~30 minutes with Almanac's repo — it's the closest existing thing to this app (self-hosted, 77-tool MCP, BSD-2, meal assistant, "measured TDEE"). Knowing exactly what its engine does _not_ do will sharpen §0/§7 before we build.
5. **mealforge README stale links** — the Build badge still points at `github.com/LooseWireDev/mealforge/...` workflows. Trivial fix, say the word.

---

## 11. Evidence & sources

- **mealforge license (2026-11-29):** MIT → GPL-3.0 (`06eaf13`) → **AGPL-3.0 (`90ce1e2`)**, both commits pushed to `github.com/gavdevs/mealforge`. LICENSE = canonical AGPL-3.0 from <https://www.gnu.org/licenses/agpl-3.0.txt> (34,523 bytes) with project header (`SPDX-License-Identifier: AGPL-3.0`, copyright `gavdevs` — swap to your name if you prefer); README badge + License section updated. Sole-copyright-holder verified before the flips: all 30 commits authored by "Gavyn Caldwell" / "Gav".
- **Competitive landscape (pulled 2026-11-29):** [Almanac](https://almanac-fitness.com/) — self-hosted fitness log "written for your AI agent to read," MCP read/write, meals/workouts/weight/sleep, measured-TDEE dashboard, built-in chat surfaces, OAuth/PAT, SQLite, docker compose; its MCP server (corcoran, BSD-2-Clause, 77 tools + 5 resources, updated 2026-11-10) is listed at [Glama](https://glama.ai/mcp/servers/evangstav/personal-mcp/related-servers) alongside health-mcp (MIT), nutrition-mcp, Hevy MCP servers, and **opengym-mcp** (AGPL-3.0-or-later, routines/set-the-week/log/weight). Cloud MCP pair: **Gauge** ([ongauge.app](https://ongauge.app) — sport fueling, ships its own MCP server, read-only) and **Wrought** ([wrought.fit](https://wrought.fit/connect) — MCP-first logging, watch ingestion; Wrought Fitness Ltd, incorporated Aug 2026). A "[Best Fitness MCP Servers (2026): 11 options compared](https://www.athletedata.health/guides/best-fitness-mcp-servers)" article exists — the lane is a recognized category.
- **Ecosystem-axis check (2026-11-29):** full Almanac homepage + the athletedata comparison read end-to-end. Almanac's stack: `almanac-web` SPA + `almanac-api` (Fastify + SQLite) + `almanac-mcp`, behind oauth2-proxy with an email allowlist; multi-user with per-user assistant connections. Its features: nutrition phases with targets + adherence ("Day 39 of the Spring cut"), back-calculated TDEE from intake + weight trend, per-muscle recovery windows with a suggested next session, weight trend, sleep/steps, built-in meal parser + insights chat on the server's key, mark-time-off so a vacation week doesn't drag averages. **No progress photos, no plan-push lifecycle, no companion recipe app, no advertised engine guardrails.** athletedata: hosted, $9/mo MCP tier, **$39/mo full AI coach** (WhatsApp/Telegram/iMessage, adaptive plan, "messages you first") — the pricing signal for the coaching loop. Wellness Project: their coach personas, hosted app + MCP side door ("you end up living in two places" per the review). openGym (AGPL): agent-writable routines/week, workouts only. **No player in the compared set bridges a meal-planning app to a food log.**
- **Name-collision graveyard (2026-11-29, 24 candidates checked, all taken — preserved in case a rename ever matters):** Tare (×4 — incl. [Tare: Calorie & Macro Tracker](https://apps.apple.com/us/app/tare-nutrition-tracker/id6762007357), USDA+OFF+label-scan, pay-once), Chalk (×5 — incl. [Chalk workout tracker](https://apps.apple.com/us/app/workout-gym-tracker-chalk/id6807335722) and Chalk Ledger), Caliber (caliberstrong.com), Caliper (caliperscan.com — body-composition photos), Gauge (ongauge.app), Wrought (wrought.fit), MacroForge (×3 incl. trymacroforge.com fitness app), Trendline (tracktrendline.app), Ingot (ingot.fit), Bellwether (bellw.app), Datum (datumapp.info), BodyForge (×3), TrainForge (×2), Kilolog, Quench (×4), Waterline, Edda (edda.one + getedda.com), Almanac (almanac-fitness.com + Almanac Fit), IronTrend, Fitness Logbook, VitalForge (×3), PlateForge, LifeForge (×3), GramForge (gramforge.io), KiloForge (kiloforge.com).
- **HealthForge check (2026-11-29, the locked name):** [healthforge.com](https://healthforge.com/) — pre-launch consumer-longevity company ("Frontier longevity, for everyone," one-record + personal AI + telehealth, waitlist, "launching summer 2026"); [BunnyBoss/HealthForge](https://github.com/BunnyBoss/HealthForge) — solo OSS family-health-plans platform; healthforge.io — legacy HL7/FHIR test servers. **No live app-store fitness app holds the name.** Gav's call (2026-11-29): built for himself, collisions knowingly accepted, rename if it ever becomes a product — the pairing (Chef → mealforge, Coach → HealthForge) is the real identity.
- Local (inspected 2026-11-29): `~/Projects/mealforge/` — `README.md` (MCP endpoint, docker/GHCR flow, agent-skill pattern, security stance), `apps/api/package.json` (Hono/tRPC/drizzle/better-sqlite3 stack), `apps/web/package.json` (React 19/Vite/Tailwind 4/TanStack/PWA), `apps/api/src/db/schema.ts` (recipes: servings but no nutrition; grocery-shaped ingredients; plan lifecycle with single-active index), `~/.hermes/config.yaml` (mealforge `mcp_servers` HTTP entry).
- FTS5 verification (executed 2026-11-29, ephemeral scratch `~/.hermes/cache/scratch/fts5-test/`): `better-sqlite3@12.11.1` (mealforge's pinned major) — FTS5 prefix query `chick*` matched `chicken breast boneless`; `CREATE VIRTUAL TABLE … USING fts5(…, tokenize='trigram')` succeeded (typo-tolerant token available).
- Web sources: all inline in §2, accessed 2026-11-29 — MyFitnessPal blog + PubMed/PMC validation studies; Cronometer data-sources/accuracy pages; USDA FDC API guide, data-type docs, ARS interview; Open Food Facts data page, reuse wiki, API docs; MacroFactor help articles 20/21/222 + algorithms page + V3 writeup; Carbon coaching article + App Store listing; Zero Play listing + launch article + r/fasting (Jan 2026); openScale repo; Waistline README/FAQ; wger GitHub + feature pages + docs; MacroFactor progress-photo articles 346/349 + two 2026 comparison reviews (fimbl, nutriscan).

_Spec authored by Hermes; rev 2 incorporated Gav's same-day feedback, rev 3 his corrections (AGPL, app-ID rule) plus competitive findings. Engine constants and guardrail defaults are tunables, not medical claims. Nothing in this document has been built._

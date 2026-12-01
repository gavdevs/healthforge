# Proposal: add-p10-light-phone-client

## Why

HealthForge's loop has three clients: the owner (web UI), Coach (MCP), and mealforge (recipes). The
owner asked for the fourth surface in the master spec's §9 line: a **Light Phone III app**
(`com.loosewire.healthforge`, the standing `com.loosewire.<app>` rule) that is the glance-and-log
surface for the same server. The web UI stays the dashboard; the phone is what you have in the
kitchen with a scale.

The precedent is proven and one repo over: `mealforge/apps/light-phone` already ships a working
LP3 client for mealforge's monorepo. This change copies that shape — a standalone Gradle build
inside `apps/`, a pinned SDK checkout, Ktor + OkHttp over tRPC, a cache-first read cache — instead
of inventing a second architecture.

## What Changes

- **New module `apps/light-phone/`** — Kotlin/Compose, `com.loosewire.healthforge`, consuming the
  Light SDK pinned at `251237ef` (bootstrapped into a git-ignored `.sdk/`). Its own Gradle build,
  an Nx `prep`/`build`/`test` target, and a design guard script.
- **Setup screen** with a configurable server origin (default `http://isengard:8091`) and the
  mealforge honesty line: HTTP is unencrypted, trust the server and the network.
- **Today**: the day's kcal/macros against the plan-first goals the server computes, water, today's
  weight with the trend rate, and the active workout block with this week's completion.
- **Log food (the daily driver)**: recents, then local FTS results, then live sources; grams first;
  meal type second; `diary.logFood` preserves the server's snapshot rule. A live pick is cached
  through `foods.select` (cache-on-selection), so the same food is instant next time.
- **Quick**: water presets 250/500/750 ml and a weigh-in.
- **Recipes**: the mapped chef recipes with their pot weight and portion size; a weighed portion
  logs through the ordinary food path (a mapped recipe *is* a `recipe`-provenance food).
- **Coach (read-only)**: the active nutrition plan (targets, macros, rationale) and the workout
  block with its sessions. Chat stays in BrightHermes.
- **Cache-first**: a bounded, server-scoped read cache renders the last known day before any
  network; a failed fetch with a payload on screen becomes one secondary line, never an error.

Not in this change: BLE/WHOOP ingestion, barcode or label camera, photo capture, the offline
food-subset APK (Chompass's ~20 MiB slice — the natural v2), any charts, auto-pilot, multi-profile.

## Impact

- **Specs:** new capability `light-phone-client`.
- **Code:** `apps/light-phone/**` only. No server, web or shared-package change was needed — the
  tRPC surface the phone consumes already shipped (P1/P3/P5/P6/P8/P11).
- **Data:** none. The phone writes through existing procedures; a mapped recipe logs as an ordinary
  diary entry with `recipe` provenance.

## Verification stance

Host verification only: JVM tests (protocol, wire, wheel mapping), the design guard, an install on
the LP3-shaped AVD (1080x1240 @ 420 dpi = 411x472 dp) with real server data, and screenshot +
`uiautomator` XML evidence per screen. Wheel **notch** injection is impossible on a stock AVD image
(it reports codes 317/318 as `KEYCODE_UNKNOWN`), so the wheel claim is unit-tested and pending a
device; touch click/scroll are verified on the emulator. Real-device acceptance, BrightControl's
per-app wheel rule, and any release signing remain owner steps.

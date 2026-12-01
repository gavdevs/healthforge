# Tasks: add-p10-light-phone-client

## 1. Module and build gate

- [x] 1.1 `apps/light-phone/` as its own Gradle build, SDK bootstrapped at the pinned commit,
      `com.loosewire.healthforge` in `app/lighttool.toml`, Nx `prep`/`build`/`test` targets.
- [x] 1.2 `./gradlew :app:assembleDebug` succeeds; `aapt2` reports `com.loosewire.healthforge`.
- [x] 1.3 `./gradlew :app:testDebugUnitTest` — 17 tests green (protocol, client wire, wheel).
- [x] 1.4 Install on `mealforge_lpi3_ui_test_v1` (1080x1240 @ 420 dpi = 411x472 dp).

## 2. Client surface

- [x] 2.1 `HealthForgeClient` over Ktor + OkHttp: GET reads, POST writes, 8 s connect / 15 s
      request timeouts, retry-on-connection-failure for reads only (a mutation whose body was
      written is never replayed).
- [x] 2.2 `ReadCache`: bounded, server-scoped, schema-marked DataStore entries; the Today bundle is
      one snapshot per day.
- [x] 2.3 `HealthForgeStore`: cache-first render, parallel reads, one-line status, no polling.
- [x] 2.4 `FoodSearchStore`: local index first, live sources merged behind it, cache-on-selection,
      per-source availability reported instead of thrown.

## 3. Screens

- [x] 3.1 Setup (origin + HTTP honesty line + trust).
- [x] 3.2 Today (kcal/macros vs plan-first goals, water, weight + trend, workout block).
- [x] 3.3 Log food (recents → search → grams → meal → log), plus "logged today".
- [x] 3.4 Quick (water 250/500/750, weigh-in, recent weigh-ins).
- [x] 3.5 Recipes (mapped list, pot weight, portion size, weighed log, "from recipes today").
- [x] 3.6 Coach (nutrition plan + workout block, read-only, chat note).

## 4. Acceptance evidence

- [x] 4.1 **Build gate** — `app-debug.apk` built from this tree, installed on the AVD, app id
      `com.loosewire.healthforge`.
- [x] 4.2 **Real data** — live `http://isengard:8091` through `adb reverse`: day totals, plan
      targets ("242 / 2 400 kcal", goals from the active plan), water 1.5/2.5 L, weight 79.9 kg,
      workout block "0 of 1 done", mapped recipe 12/12 lines.
- [x] 4.3 **Log round-trip** — from the phone: 220 g chicken breast to dinner and 250 ml water;
      server diary `entryCount` 1/food + water 1500 ml; the web UI at `isengard:8091` shows
      818 of 2400 kcal, P 98/150, both entries (220 g LABEL 242, 412 g RECIPE 576) — same numbers.
- [x] 4.4 **Design language** — `scripts/design-guard.sh` clean; no `RoundedCornerShape`/`CircleShape`/
      `corner=`, no spinner, no scrollbar; one SDK top bar (3 grid units = 120 px = 45.7 dp at
      420 dpi, 40.0 dp at the AVD's stock 480 dpi); touch scroll + click verified on the AVD.
- [x] 4.5 **Cache-first** — with the reverse removed the last known day still renders and the only
      new line is "Offline — showing the day saved …"; no error surface.
- [x] 4.6 **Screenshots** — PNG + `uiautomator` XML per screen in
      `apps/light-phone/build/emulator/evidence/`, attached to the card.

## 5. Owner follow-ups (phone-only)

- [ ] 5.1 BrightControl → per-app → `com.loosewire.healthforge` → wheel rule **Off**.
- [ ] 5.2 Real-device pass: wheel notches, back key, panel-off behaviour, network loss.
- [ ] 5.3 Decide the release lane (signing from `~/keys/healthforge/`, Obtainium tracking) — not
      cut in this change.

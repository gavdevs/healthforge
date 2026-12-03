# HealthForge for the Light Phone III

`com.loosewire.healthforge` — a native Kotlin/Compose client for the same HealthForge server the
web UI and Coach use. The web app stays the big dashboard; this is the glance-and-log surface you
carry: today's numbers, log a weighed portion, water, weight, and Coach's plan.

Built on the owner's pinned Light SDK (`gavdevs/light-sdk`, provisioned by
`scripts/bootstrap-sdk.sh`), in the shape the mealforge Light Phone app proved
(`~/Projects/mealforge/apps/light-phone`).

## Build, test, run

```sh
# 1. Java 21 + the Android SDK the plugin needs
export JAVA_HOME=~/.local/opt/temurin21
export ANDROID_HOME=~/android-sdk
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > local.properties   # git-ignored

# 2. One-time: provision the pinned SDK checkout into ./.sdk (git-ignored)
scripts/bootstrap-sdk.sh

# 3. Build and test
./gradlew :app:assembleDebug           # APK: app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:testDebugUnitTest       # JVM tests: protocol, wire, wheel mapping

# 4. Install on an LP3-shaped emulator (1080x1240 @ 420 dpi = 411x472 dp)
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.loosewire.healthforge/com.thelightphone.sdk.LightActivity

# 5. Point the emulator at the live server. The app's default origin is
#    http://isengard:8091; a stock AVD has no MagicDNS, so either use the tailnet
#    IP or reverse a local port onto the server and enter http://127.0.0.1:8091:
socat TCP-LISTEN:8091,fork,reuseaddr,bind=127.0.0.1 TCP:isengard:8091 &
adb reverse tcp:8091 tcp:8091
```

Evidence capture for a screen (PNG **and** `uiautomator` XML, into the git-ignored
`build/emulator/evidence/`): `scripts/emulator-capture.sh <label> [serial]`.
Design-language guard: `scripts/design-guard.sh`.

## Alpha.4 upgrade handoff

The next candidate keeps `com.loosewire.healthforge` and uses version code 5
(shipped alpha.4 used 4). Build verification uses the pinned SDK and an unsigned
release APK: `./gradlew -DlightSdk.unsigned=true -DlightSdk.abiFilters=arm64-v8a :app:assembleRelease`.
This is not an installable upgrade until signed. The owner must use the same
signing certificate as the distributed alpha.4 APK; compare both APKs with
`apksigner verify --print-certs`. The alpha.4 certificate SHA-256 is
`d05a3f73357cb9a4ad45d3c08ae68fa7839758f616d38771fa4691482262df51`.
Do not substitute a new debug keystore or uninstall the existing app to work around
a signature mismatch.

## What it talks to

The phone consumes the **tRPC** surface, never MCP:

| Screen           | Procedures                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------- |
| Setup            | Validates and stores the server origin                                                      |
| Today            | `diary.getDay`, `coverage.day` (optional on older servers), `workouts.active`               |
| Log food         | `foods.recents`, `foods.searchLocal`, `foods.searchLive`, `foods.select`, `diary.logFood`   |
| Scan             | `foods.lookupBarcode`, `foods.createCustom` (a miss offers the label), then `diary.logFood` |
| Body             | `trackers.waterDay`, `trackers.waterLog`, `weight.series`, `weight.log`, `workouts.active`  |
| Body units       | `settings.getUnitsDisplay`, `settings.setUnitsDisplay`                                      |
| Recipes (in Log) | `recipes.list`, `foods.searchLocal`, `diary.logFood`                                        |
| Plan / workout   | `plans.active`, `workouts.active`, `workouts.log`, `settings.getUnitsDisplay`               |

Reads are `GET /trpc/<procedure>?input=<url-encoded json>`; every write is a `POST`.
A mapped recipe is a `recipe`-provenance food, so the phone logs it through the
ordinary `diary.logFood` path, resolving the food id by its stable `mealforge:<id>` source ref.

## Behaviour that matches the design language

- **#FFF / #BBB on #000, 15 dp grid, no fills or boxes** — one 1dp rule separates; counters are
  1dp meters, square everywhere, no rounded corners (`scripts/design-guard.sh` keeps it that way).
- **One wheel-scrolled pane per screen** — Today, Log, Body and Plan use the SDK bottom bar.
  Tap Carbohydrate or Micronutrients in Today to open its detail screen. Back returns to the
  same scroll position, as does switching sections. The Server setting stays in the top bar.
- **Cache-first** — the last known day is rendered from a bounded, server-scoped DataStore cache
  before any network is consulted. The day and its micronutrient coverage are saved together;
  if the diary read fails, the saved label stays readable with a one-line offline notice.
  Nothing polls: reads happen on show, on section switch and after logging.
- **Body weight** — choose Imperial (lb) or Metric (kg) at the top of Body. Web
  Progress uses the same server preference. Offline, the phone uses the last
  confirmed setting and saved weight history for that server; an unconfirmed
  switch is not saved. An open weigh-in retains the unit shown when it opened.
- **Grams first** — pick a food (or a mapped recipe), type the weight, choose the meal; the
  snapshot rule is the server's, so the numbers stored at log time never change later.
- **Guided workouts** — open a scheduled session from Today or Plan, then tap its individual actual
  reps rows. Targets never fill them in. The workout date defaults to the day you log and can be
  changed before the first save. Blank rows leave saved values alone. Reps drafts stay on this phone
  across Back and restarts. If a save is not confirmed, retry it; if a set changed on the server,
  refresh and review that set before re-entering your edit.
  Explicit loads in workout targets and notes follow the same Imperial or Metric display preference
  as the web. Saving actual reps does not change those targets.

The phone requests `workouts.active` with `allSessions: true` and sends indexed reps edits through
`workouts.log`. The server checks the previous reps for each edited set and merges the edits into
one planned-session log without replacing unrelated actuals or metadata.

## The wheel

`Wheel.PREVIOUS`/`NEXT` (key codes 317/318) are claimed in `onKeyDown`/`onKeyUp` and drive the
screen's scroll state, so an unclaimed notch never becomes a brightness step.
Those codes exist only on LightOS's input stack: a **stock Android AVD
reports them as `KEYCODE_UNKNOWN`**, so notch injection cannot be exercised there — the mapping is
covered by `WheelTest` and the claim is pending a real device.

**Owner, phone-only step:** BrightControl → per-app settings → `com.loosewire.healthforge` →
wheel rule = **Off**, so the app keeps the notches.

## Scanning a pack

The kitchen path, and the reason the camera key exists: point the phone at a grocery barcode
instead of turning a wheel through a search box.

- **The camera key opens the scanner.** The one physical key arrives as two codes in the pinned
  keyboard library — `KEYCODE_CAMERA` (27, `LightDeviceKeys.ShutterPressed`) on a full press and
  `KEYCODE_FOCUS` (80, `ShutterHalfPressed`) on a half press — and **both are claimed on every
  screen**: home opens the scanner, a half press is consumed as the focus gesture it is, and any
  other screen consumes the key and does nothing. Only one of the two being claimed is the failure
  mode that matters: `LightActivity` forwards every unclaimed code in `LightDeviceKeys.mapping` to
  LightOS, which owns the shutter and would open the phone's own camera underneath this app. This
  needs a BrightControl new enough to deliver the camera key to the foreground app **and** a per-app
  rule that does not swallow it; the exact minimum BrightControl version is not established here —
  the LP3 AVD has no LightOS installed, so the key arrives as a plain `KEYCODE_CAMERA` and the
  routing is a real-device check.
- **The camera permission is a question, answered honestly.** LightOS holds the camera; the app asks
  through the SDK RPC before opening anything. If LightOS answers "granted" the scanner opens; if it
  answers "denied" the scanner asks LightOS's own permission component and re-checks on return; if
  it **does not answer** (no LightOS — a stock AVD, or a device whose LightOS/BrightControl is too
  old to answer) the app says so in one line — `CAMERA CHECK UNAVAILABLE`, the reason, and the
  BrightControl requirement — and offers an explicit **Use the camera anyway**. A failed or slow RPC
  is never collapsed into "granted": on real hardware that would be a black viewfinder with no
  explanation.
- **Grocery symbologies only** — `EAN_13`, `EAN_8`, `UPC_A`, `UPC_E`, `ITF`. QR is deliberately
  excluded: a shopping code is a product number, and advertising QR codes are not food.
- **One resolution chain, one logging path.** `Barcode.gtin13` mirrors the server's own padding
  (digits only, accept 8–14, `takeLast(13)` for longer, else left-pad to 13), so a 12-digit UPC-A
  reaches the server as the GTIN-13 it would have normalised anyway. The server answers
  `foods.lookupBarcode`; a hit pushes the **existing** grams screen with a status line naming the
  rung that answered (`cached · instant`, `FatSecret`, `Open Food Facts`, `custom food · from the
  label`). A scan and a search end in exactly the same place.
- **A miss is an answer, not an error** — the server's own note, "Create a custom food" (name +
  kcal/100 g off the label, saved through `foods.createCustom`, straight into grams), and "Scan
  again".
- **Type a barcode** sits under "Scan a barcode" in the Log section: same chain, same screens, for
  the pack the camera will not read (creased, glossy, or a code the lens cannot frame).

## Not in v1 (deliberately)

No BLE/WHOOP pump, no label-photo OCR (barcode scanning is in — see "Scanning a pack"), no photo
capture (photos stay web-only), no offline food-subset APK (Chompass's ~20 MiB slice — the natural
v2), no charts library, no auto-pilot, no multi-profile UI. Coach chat stays in BrightHermes.

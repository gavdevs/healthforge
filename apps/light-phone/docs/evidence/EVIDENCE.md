# Evidence index — com.loosewire.healthforge on the LP3 AVD (P10 client, P13 scanning)

Device: `mealforge_lpi3_ui_test_v1`, 1080×1240 px @ 420 dpi = **411×472 dp**, Android 14 (API 34),
stock AOSP image. App installed from `app/build/outputs/apk/debug/app-debug.apk`
(sha256 `b3261cb12fb736c22ae3885521d6f177f37a336b6e12d1084f86807238201bb7`, Android Debug cert).

Server: live `http://isengard:8091`, reached from the emulator through
`adb reverse tcp:8091 tcp:8091` → host `socat` → isengard (a stock AVD has no MagicDNS, so the
stored origin during verification was `http://127.0.0.1:8091`; the shipped default stays
`http://isengard:8091`).

Every capture is a PNG **and** the `uiautomator` XML of the same moment; geometry below is read
from the XML node bounds, not from the image.

This directory is the **committed** subset (fourteen screens at 70%, 64-colour PNG plus nine XMLs,
because the card's upload path refused them: `kanban_attach_url` blocks loopback and the base64
upload mangles files this size). The full-size PNG + XML set for every capture stays in the
git-ignored `build/emulator/evidence/` and is reproducible with `scripts/emulator-capture.sh`.

| Capture                   | Screen                    | What it proves                                                                                                                                 |
| ------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `01-setup`                | Server setup              | configurable origin, HTTP honesty line, trust step                                                                                             |
| `27-today-plan`           | Today                     | live totals against the pushed plan: `242 / 2 400 kcal`, `51 / 150 g`, "Goals from P10 verify"; water 1.5/2.5 L; weight 79.9 kg; workout block |
| `28-today-workout`        | Today (scrolled)          | workout block detail: week, `0 of 1 done`, today's session                                                                                     |
| `16-search-fixed`         | Log → search              | cached local hit first (`Skinless Chicken Breast · 110 kcal/100 g`), live results merged behind it                                             |
| `23-amount-dinner`        | Grams screen              | per-100 g line, `220 g` → `242 kcal`, Dinner pill selected, square pills                                                                       |
| `26-quick-water`          | Quick                     | water 250 ml logged from the phone → `1.5 L / 2.5 L`, `4 glasses`                                                                              |
| `29-coach`                | Coach                     | pushed nutrition plan (targets, macros, rationale) + workout block with sessions                                                               |
| `31-recipe-portion`       | Recipe portion            | `4 servings · 12/12 lines mapped`, `Pot weighed 1750 g cooked`                                                                                 |
| `32-recipe-logged`        | Recipes after logging     | `Logged 412 g of Creamy Garlic Pork Chops…`                                                                                                    |
| `33-web-diary`            | **web UI, same server**   | 818 of 2400 kcal, P 98/150, both entries — the phone's writes, read back                                                                       |
| `37-today-offline-bottom` | Today, server unreachable | last known day still rendered; only added line: "Offline — showing the day saved …"                                                            |
| `40-today-gate`           | Today, gate build         | the re-verified artifact running against live data                                                                                             |
| `41-amount-last`          | Grams screen, final build | the final artifact on the log path: per-100 g line, `100 g`, `Log 100 g`                                                                       |

## P13 — barcode scanning (2026-12-01, same AVD)

Build `app/build/outputs/apk/debug/app-debug.apk`, sha256
`b715626b9bdf704924232342c9194c45d2c1569726f969ec2ede963746048620`. Camera is declared in
`app/lighttool.toml` and arrives in the generated manifest as:

```
<uses-permission android:name="android.permission.CAMERA" />
<uses-feature android:name="android.hardware.camera" android:required="false" />
```

No new Gradle dependency: `app/build.gradle.kts` is unchanged (CameraX + ML Kit come in through the
pinned SDK's `LightCodeScanner`), so the SDK plugin's dependency allowlist is untouched. The
allowlist check itself, re-run rather than trusted from the build cache:

```
$ ./gradlew --offline :app:lightSdkValidateDependencies --rerun-tasks --console=plain
BUILD SUCCESSFUL in 1s
```

(`ValidateResolvedDependenciesTask` throws on any first-level module that is neither allowed nor a
transitive of an allowed one, so a green run is the check.)

Server for this set: a **local** API (`apps/api`, `PORT=8099`, a fresh sqlite file with an empty
database) through `adb reverse tcp:8091 tcp:8099` — so a cold lookup is a real Open Food Facts
round trip, not a cache warmed on isengard. The CAMERA grant is a one-off
`adb shell pm grant com.loosewire.healthforge android.permission.CAMERA` (a stock AVD has no
`com.lightos` to answer the SDK's permission RPC).

| Capture                        | Screen                        | What it proves                                                                                                                                                    |
| ------------------------------ | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `60-p13-log-section`           | Log food                      | both entry points: `Scan a barcode · camera key` and `Type a barcode · digits`                                                                                    |
| `70-p13-camera-key-scanner`    | Scanner                       | `adb shell input keyevent 27` (`KEYCODE_CAMERA`) from Today opens **this** app's `Scan barcode` screen — no LightOS camera underneath                                    |
| `62-p13-code-typed`            | Barcode editor                | the code path without a camera: `3017620422003` typed                                                                                                             |
| `63-p13-found`                 | Grams screen, from a scan     | live resolution: `Nutella`, `Ferrero, Nutella`, status `Open Food Facts`, `539 kcal · P 6.3 · C 57.5 · F 30.9 per 100 g`, `100 g` → `539 kcal`, `Log 100 g`        |
| `64-p13-today-after-log`       | Today, after logging          | the server's own numbers read back: `539 kcal`, `6 g` / `58 g` / `31 g`                                                                                            |
| `65-p13-not-found`             | Miss                          | honest state: `NO FOOD FOR THAT BARCODE`, the server's note, `Create a custom food`, `Scan again`, and the code itself — no dialog, no error surface                |
| `66-p13-custom-label`          | New food                      | the label editor a miss leads to: name + kcal/100 g required, the rest optional                                                                                    |
| `68-p13-custom-grams`          | Grams screen, custom food     | `P13 Label Oats`, status `custom food · from the label`, `389 kcal · P — · C — · F — per 100 g`                                                                   |
| `71-p13-emulator-camera-feed`  | **stock camera app**          | the emulator's own camera feed for this session: the static EAN-13 from `-camera-back imagefile:…/nutella-ean13.png`, digits `3 017620…`                           |
| `72-p13-cached`                | Grams screen, second scan     | the same code answered from the server's cache, zero network: status `cached · instant`, same `539 kcal … per 100 g`                                              |

### The AVD's fake camera cannot feed ML Kit — stated, not worked around

`-camera-back imagefile:<png>` does put a static barcode in the camera: capture `71` is the stock
`com.android.camera2` app on the same emulator session reading `3 017620…` from that file. The
app's scanner opens on the same session — `Camera 10: Opened`, `Preview` **and** `ImageAnalysis`
ACTIVE, `Session onConfigured()`, ML Kit's decoder loaded (`Selected local version of
com.google.mlkit.dynamite.barcode`, TFLite + XNNPACK delegates) — and `checkCameraPermission` was
reached (temporary log, since removed), so the scanner is live rather than failing early. It still
never produced a detection in ~40 s, across `-gpu swiftshader_indirect` and `-gpu guest`.

`dumpsys media.camera` shows why the two streams are not equivalent:

```
Stream[0]: SurfaceTexture-0-2317-0   1280 x 960, format 0x1    <- preview (RGBA)
Stream[1]: ImageReader-1280x960f23…  1280 x 960, format 0x23   <- analysis (YUV_420_888)
```

The preview stream carries the barcode (the stock camera renders it). The stream ML Kit reads is the
**only** YUV stream, and on this fake camera it yields nothing to decode. `-camera-back
virtualscene` + `emu virtualscene-image wall|table <png>` (both answered `OK`) produced no decodable
frame at any of eight orientations either; the AVD runs with `hw.gpu.enabled = no`.

The scanner screenshot's preview area is black while the stock camera's is not, and this set does
not distinguish "the TextureView's content is not in a `screencap`" from "no frames reached the
preview" — both are consistent with the above.

**Consequence:** the decode is a real-device check; every screen and every server call downstream of
a decode is exercised here through the typed entry, which is the same chain minus the camera.

## Geometry (from the XML, 1080 px wide panel, 1 grid unit = 40 px = 15.24 dp)

- Main sections: body text spans `x=10..1070` — symmetric `0.25`-unit insets, no gutter mismatch.
- Detail screens (grams, editor): `x=40..1040` — the one-unit leading inset.
- Top bar: one bar, the SDK's standard 3 grid units — title bounds `y=32..89`, bar `120 px =
  45.7 dp` at 420 dpi (`40.0 dp` at the AVD's stock 480 dpi). No second bar, no stacked header.
- Bottom bar: five `LightBarButton.LightIcon` items, 48 dp touch targets (`y=1097..1223`), each with
  its section name as `contentDescription` (`Today`, `Log`, `Quick`, `Recipes`, `Coach`).
- Pills and buttons: `heightIn(min = 44.dp)`; corners square everywhere (`scripts/design-guard.sh`).

## Wheel

Wheel notch key codes 317/318 are claimed in `onKeyDown`/`onKeyUp` (`Wheel.delta`), unit-tested in
`WheelTest`. They **cannot be injected on this AVD**: `adb shell input keyevent 317` arrives as
`key=0` (KEYCODE_UNKNOWN) because the codes exist only on LightOS's input stack — verified in
logcat, not assumed. Touch scroll and click were exercised on the emulator instead. Notch behaviour,
the back key and panel-off behaviour remain real-device checks, plus the owner's BrightControl step
(per-app wheel rule = Off for `com.loosewire.healthforge`).

## Data left on the live instance (disclosed)

- The verification diary entries the phone created were **deleted** after the screenshots
  (`diary.deleteEntry`), and both verification plans were **completed** (`plans.complete`,
  `workouts.complete`) so no active plan/workout remains.
- Left behind: the 1500 ml of water logged from the phone (real logs), the 79.9 kg weigh-in already
  present, **recipe 1 mapped** (12/12 lines, 1750 g cooked weight — the owner should review or
  re-map it), and the 14 foods that mapping cached.
- `snack "Deploy verify — https front door"` in today's diary is another task's verification entry,
  not this one's.

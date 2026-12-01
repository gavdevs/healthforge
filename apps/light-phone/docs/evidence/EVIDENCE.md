# Evidence index — com.loosewire.healthforge on the LP3 AVD (P10 client, P13 scanning)

Device: `mealforge_lpi3_ui_test_v1`, 1080×1240 px @ 420 dpi = **411×472 dp**, Android 14 (API 34),
stock AOSP image. App installed from `app/build/outputs/apk/debug/app-debug.apk`; the P10 captures
below came from the build whose sha256 is
`b3261cb12fb736c22ae3885521d6f177f37a336b6e12d1084f86807238201bb7`, and each later section pins the
sha256 of the build it was captured on (Android Debug cert throughout).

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

Build `app/build/outputs/apk/debug/app-debug.apk` (versionCode 2), sha256
`bcfa863dc2b68ac6e89f2745755ad345644a3c12fc5baad30949cfa3e576691a`. Camera is declared in
`app/lighttool.toml` and arrives in the generated manifest (read from the built APK with
`aapt2 dump xmltree … --file AndroidManifest.xml`) as:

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
transitive of an allowed one, so a green run is the check.) The same invocation ran
`:app:testDebugUnitTest` and `:app:assembleDebug`: **30 tests, 0 failures, 0 errors, 0 skipped**
(read from the JUnit XML), `BUILD SUCCESSFUL in 9s`, 91 tasks executed, `scripts/design-guard.sh`
clean.

Server for this set: the **deployed live server** on isengard, reached the way the README documents
— `socat TCP-LISTEN:8091,fork,bind=127.0.0.1 TCP:isengard:8091` on the host plus
`adb reverse tcp:8091 tcp:8091` — so the phone's stored origin `http://127.0.0.1:8091` is the real
API with real provider credentials and the P9 chain. The CAMERA grant the platform needs is a
one-off `adb shell pm grant com.loosewire.healthforge android.permission.CAMERA`; the SDK's own
LightOS permission RPC cannot answer on a stock AVD, which is exactly the state capture `82` shows.

### The camera check on hardware without LightOS — shown, not assumed

`Scan barcode` now asks LightOS for the camera before composing the scanner, and it renders the
answer. On the AVD there is no `com.lightos` server, so after ~5 s (the SDK's own bind timeout) the
screen says `CAMERA CHECK UNAVAILABLE / No LightOS server answered the camera check. / The camera
key needs LightOS with a current BrightControl. …` and offers **Use the camera anyway** (`82`).
Only that explicit tap opens the camera on a build whose grant came from `pm grant` — a failed or
slow RPC is never treated as "granted" behind the user's back. On a real phone LightOS answers
"granted" and the scanner opens directly; "denied" routes to LightOS's own permission component and
re-checks on return. `CameraCheckTest` pins the two failure lines apart (no server vs an RPC error).

### The AVD's fake camera _does_ decode — the fixture was the blocker

`-camera-back imagefile:<png>` feeds a real static image to both CameraX streams. With the scanner
open, `dumpsys media.camera` shows **both** streams delivering frames at identical timestamps:

```
Stream[0]: Output  Consumer name: SurfaceTexture-0-…      Frames produced: 2061, last timestamp: …ns
Stream[1]: Output  Consumer name: ImageReader-1280x960f23… Frames produced: 2061, last timestamp: …ns
```

Stream 1 is the `YCBCR_420_888` analysis stream ML Kit reads, and ML Kit loads its on-device model
(`Selected local version of com.google.mlkit.dynamite.barcode`). The earlier claim in this file that
the analysis stream "yields nothing to decode" was wrong about the cause: the frame path is live,
and the **fixture** was unframeable. On this emulator the sensor image is cropped hard around the
centre, so a symbol drawn across ~90 % of a 1280×960 canvas is clipped at the frame edge and never
decodes, however long the scanner is left open.

The fixture that decodes is committed at `docs/evidence/fixtures/` — the three PNGs that were
actually used, plus the generator that produced them byte-for-byte:

- 1280×960 white canvas; bars **285 px** wide (3 px per module, 95 modules), **200 px** tall, so the
  symbol sits in the middle with ~497 px of white on each side — real EAN-13 quiet zones plus margin;
- tiled **4×4** at 320×240 per tile with alternate tiles rotated 90°, so whichever rectangle the
  preview/analysis crop keeps still contains an intact symbol;
- `python3 docs/evidence/fixtures/ean13_fixture.py <ean13> out.png` regenerates any of them, and every
  one is checked before use: `zbarimg --raw -q <png>` → `0051500255162` (`jif-0051500255162.png`),
  `8076800195057` (`barilla-8076800195057.png`), `0011110053701` (`miss-0011110053701.png`).

Boot:
`ANDROID_AVD_HOME=/home/gav/.config/.android/avd emulator -avd mealforge_lpi3_ui_test_v1
-no-window -gpu guest -port 5556 -camera-back imagefile:<png>` — then
`adb shell am start -n com.loosewire.healthforge/com.thelightphone.sdk.LightActivity`,
`adb shell input keyevent 27`, tap **Use the camera anyway**, and the decode fires in ~4 s. The fake
camera re-reads the image file when the camera reopens, so a second product can be scanned in the
same session by swapping the PNG and re-opening the scanner.

One capture caveat, stated because it looks like a failure: `adb exec-out screencap` of this app's
camera surface comes back **black** (the `SurfaceView`/`TextureView` content is not composited into
`screencap` on this `-gpu guest` AVD). A 12 s `screenrecord` of the same moment does contain the
feed, and capture `83` is a frame extracted from it. The decode path itself was never in doubt —
each scan below landed on a screen that only a successful decode can produce.

| Capture                     | Screen                    | What it proves                                                                                                                                                                            |
| --------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `80-p13-today`              | Today                     | the starting screen; `adb shell input keyevent 27` from here opens this app's scanner, not LightOS's camera                                                                               |
| `81-p13-camera-checking`    | Scanner, permission state | `Checking the camera…` — one line, no spinner, while the LightOS RPC is asked                                                                                                             |
| `82-p13-camera-unavailable` | Scanner, permission state | the honest fallback: `CAMERA CHECK UNAVAILABLE`, `No LightOS server answered the camera check.`, the BrightControl requirement, and an explicit **Use the camera anyway**                 |
| `83-p13-scanner-camera`     | Scanner                   | the camera feed (the 4×4 EAN-13 fixture) live under the viewfinder overlay, title `Scan barcode`; frame extracted from `screenrecord`                                                     |
| `84-p13-scan-grams`         | Grams screen, by camera   | **decoded** `0051500255162` (12-digit UPC-A padded to GTIN-13) → `Creamy Peanut Butter`, `Jif`, `cached · instant`, `545 kcal · P 21.2 · C 24.2 · F 48.5 per 100 g`, `100 g`, `Log 100 g` |
| `87-p13-live-hit-grams`     | Grams screen, live source | **decoded** `8076800195057` → `Spaghetti 5`, `Barilla`, status `FatSecret` (a live source, not the cache), `359 kcal · P 14.0 · C 69.7 · F 2.0 per 100 g`, `359 kcal`, `Log 100 g`        |
| `88-p13-not-found`          | Miss, by camera           | **decoded** `0011110053701` → `NO FOOD FOR THAT BARCODE`, the server's own note, `Create a custom food`, `Scan again`, and the code — no dialog, no error surface                         |

The two hits are the server's own answers, checked against the API rather than eyeballed: a
follow-up `GET /trpc/foods.lookupBarcode?input={"barcode":"8076800195057"}` returns exactly
`Spaghetti 5 / Barilla / fatsecret / 359 kcal`, and the phone's first lookup is what warmed it (the
phone showed the live rung `FatSecret`, the curl shows the same row now `cached`). `545 kcal` for
Jif is FatSecret's row for `0051500255162`; the earlier typed-entry set saw OFF's `539 kcal` for
Nutella, and the difference between sources is the server's chain decision (P9), not this client.

### The camera key's second code (half press)

`LightDeviceKeys` maps the one physical key to `ShutterPressed` (27) **and** `ShutterHalfPressed`
(80, Android's `KEYCODE_FOCUS`). `LightActivity` forwards any code in that map the active screen
does not claim, so the app claims both: 27 opens the scanner from home and is inert elsewhere, and
80 is consumed as the focus gesture (no navigation, no forwarded shutter). `CameraKeyTest` pins the
claim (`{27, 80}` claimed, 24/25/317/318/0 not). On the AVD `input keyevent 80` leaves the app on
Today; a _forwarded_ key cannot be observed there because there is no LightOS to receive it, so the
phone-side routing stays a real-device check alongside the BrightControl version requirement.

Round 1 of this evidence (typed-barcode entry, a local API and the earlier camera attempt) is kept
below as the same-screens-without-the-camera set; `60`–`72` predate this build.

| Capture                     | Screen                    | What it proves                                                                                                                                              |
| --------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `60-p13-log-section`        | Log food                  | both entry points: `Scan a barcode · camera key` and `Type a barcode · digits`                                                                              |
| `70-p13-camera-key-scanner` | Scanner                   | `adb shell input keyevent 27` (`KEYCODE_CAMERA`) from Today opens **this** app's `Scan barcode` screen — no LightOS camera underneath                       |
| `62-p13-code-typed`         | Barcode editor            | the code path without a camera: `3017620422003` typed                                                                                                       |
| `63-p13-found`              | Grams screen, from a scan | live resolution: `Nutella`, `Ferrero, Nutella`, status `Open Food Facts`, `539 kcal · P 6.3 · C 57.5 · F 30.9 per 100 g`, `100 g` → `539 kcal`, `Log 100 g` |
| `64-p13-today-after-log`    | Today, after logging      | the server's own numbers read back: `539 kcal`, `6 g` / `58 g` / `31 g`                                                                                     |
| `65-p13-not-found`          | Miss                      | honest state: `NO FOOD FOR THAT BARCODE`, the server's note, `Create a custom food`, `Scan again`, and the code itself — no dialog, no error surface        |
| `66-p13-custom-label`       | New food                  | the label editor a miss leads to: name + kcal/100 g required, the rest optional                                                                             |
| `68-p13-custom-grams`       | Grams screen, custom food | `P13 Label Oats`, status `custom food · from the label`, `389 kcal · P — · C — · F — per 100 g`                                                             |
| `72-p13-cached`             | Grams screen, second scan | the same code answered from the server's cache, zero network: status `cached · instant`, same `539 kcal … per 100 g`                                        |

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

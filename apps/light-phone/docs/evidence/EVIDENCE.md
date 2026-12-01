# P10 evidence index — com.loosewire.healthforge on the LP3 AVD

Device: `mealforge_lpi3_ui_test_v1`, 1080×1240 px @ 420 dpi = **411×472 dp**, Android 14 (API 34),
stock AOSP image. App installed from `app/build/outputs/apk/debug/app-debug.apk`
(sha256 `b3261cb12fb736c22ae3885521d6f177f37a336b6e12d1084f86807238201bb7`, Android Debug cert).

Server: live `http://isengard:8091`, reached from the emulator through
`adb reverse tcp:8091 tcp:8091` → host `socat` → isengard (a stock AVD has no MagicDNS, so the
stored origin during verification was `http://127.0.0.1:8091`; the shipped default stays
`http://isengard:8091`).

Every capture is a PNG **and** the `uiautomator` XML of the same moment; geometry below is read
from the XML node bounds, not from the image.

This directory is the **committed** subset (seven screens at 70%, 64-colour PNG plus two XMLs,
because the card's upload path refused them: `kanban_attach_url` blocks loopback and the base64
upload mangles files this size). The full-size PNG + XML set for all 41 captures stays in the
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

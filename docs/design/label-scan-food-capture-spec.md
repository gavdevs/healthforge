# Nutrition-label photo → food capture — feature spec

**Status:** draft for owner review · **Date:** 2026-12-02 · **Branch:** `spec/v2-design`
**App:** `apps/light-phone` (`com.loosewire.healthforge`) · **Server:** `apps/api`
**Related:** [`lp3-redesign-proposal.md`](./lp3-redesign-proposal.md) §5 (Capture), §9 (code deltas)

---

## 1. What this is, and what it is not

**Is:** a camera-key flow on the LP3 that photographs a product's nutrition panel, sends the JPEG to the
owner's own HealthForge server, has a vision model transcribe the printed table, and then asks the owner
to **confirm or correct every number** before a `foods` row exists. The new row is bound to the scanned
barcode, tagged owner-curated, and then sits on the normal grams-first logging path.

**Is not:** a meal photo estimator. The LP3 has no on-device vision model and no plan to get one; the
extraction is a server job against an external vision API.

### 1.1 Accuracy positioning (honesty first, because this is the whole argument)

| Path | Accuracy claim | Source |
|---|---|---|
| Typed entry **with a stated portion** | ≈ 90 % of entries within ±20 % of true calories (5.7 % WMAPE) | Chompass's own benchmark, `docs/research/healthforge-app-research-2026-12-02.md` §Q3 (paper [2]) |
| Photo of a *meal* | ≈ 50 % within ±20 % (32.3 % WMAPE) | same |
| **Photo of a printed label** (this feature) | **sits between the two, nearer the typed end** [OPINION — no published benchmark found for label OCR]. The task is transcription of printed digits, not portion inference: the failure mode is a misread digit, and the model is shown one bounded table with a confirm screen after it. | [UNVERIFIED] — must be measured on the owner's own labels before any number is quoted back to him |
| Barcode → existing row | exact when the row is right; label-tier rows carry only what the label carried | `foods.provenance` / `nutrientCount` (spec §2.1) |

The reason this feature is worth building at all: the ~90 % figure belongs to *typed entry with grams*,
so every path that ends in the grams screen keeps it. The label photo's job is to remove the **typing**,
not the **portion**. That is also why §5's confirm screen is mandatory and why nothing auto-commits.

### 1.2 Non-goals

- No automatic logging. A label photo creates a *food*, never a diary entry; the entry still needs grams and a meal.
- No reading of marketing copy, QR codes, recipe cards, or handwritten labels (v1).
- No on-device OCR/vision. ML Kit's on-device text recogniser is technically in the barcode-scanning
  family's dependency tree [UNVERIFIED: `com.google.mlkit:text-recognition` is not in the pinned SDK's
  dependency list], and an on-device OCR pass would still need the same confirm screen for worse
  results — not worth a second extraction path.
- No multi-panel stitching (a label that wraps around a box edge is a manual-entry fallback, §6.4).

---

## 2. Flow

```mermaid
sequenceDiagram
  participant Owner
  participant LP3 as LP3 app
  participant API as HealthForge API
  participant Vision as Vision model (owner's provider)

  Owner->>LP3: camera key (27) → Capture → LABEL PHOTO
  LP3->>LP3: camera preview, shutter = key 27 again
  LP3->>LP3: JPEG → app cache + queue row (survives a kill)
  LP3->>API: POST /api/foods/label-photo (multipart: jpeg, barcode?)
  API->>API: sharp decode + downscale (long edge 1568 px)
  API->>Vision: image + strict JSON schema prompt
  Vision-->>API: per-serving fields + per-field confidence
  API->>API: validate, convert per-serving → per-100g
  API-->>LP3: draft {fields[], per100g, flags[], model, ms}
  LP3->>Owner: CONFIRM screen — every field editable
  Owner->>LP3: corrects "kcal 120 → 210", taps SAVE
  LP3->>API: trpc foods.createCustom(+barcode, +portions, +micros)
  API-->>LP3: FoodCard
  LP3->>Owner: Amount screen (grams + meal) → log
```

Two hard gates, both in the client: **the confirm screen cannot be skipped**, and **SAVE is a distinct
human action** (the shutter does not save; only the button does). The server enforces the same thing by
splitting extraction (stateless) from persistence (explicit).

---

## 3. Capability: can the app take a still photo? (honest answer: not today, and not from `:app`)

### 3.1 What is verified in the pinned SDK (`gavdevs/light-sdk@251237e`)

| Fact | Evidence |
|---|---|
| `sdk:ui` **already depends on** `androidx.camera:camera-core`, `camera-camera2`, `camera-lifecycle`, `camera-view`, `camera-mlkit-vision`, `mlkit-barcode-scanning` (CameraX **1.5.0**) | `sdk/ui/build.gradle.kts` lines 51–56; `gradle/libs.versions.toml` (`camerax = "1.5.0"`) |
| `LightCodeScanner` builds a `LifecycleCameraController` + `PreviewView` and attaches an ML Kit image-analysis analyzer; a `CameraController` in camera-view 1.5.0 also exposes `takePicture(...)` / `ImageCapture` [UNVERIFIED: not compiled or run here] | `sdk/ui/.../LightCodeScanner.kt` imports + `QrCameraPreview` |
| `LightCodeScanner`'s public surface is `onBack, title, checkCameraPermission, launchCameraPermissionRequest, formats, onScannedBarcode` — **no bytes, no capture callback** | same file, `fun LightCodeScanner(...)` |
| `androidx.camera` is **not** in the tool dependency allowlist — 39 entries, camera absent | `plugin/src/main/resources/com/thelightphone/plugin/allowed-dependencies.txt` |
| A tool that declares an unlisted dependency is refused by the plugin; the same list is shared with the server-side builder | header comment of the same file; `builder/lightbuilder/allowlist.py` |
| `CAMERA` is already declared by this app **and** merged in by `sdk:ui`'s manifest for `LightCodeScanner` | `app/lighttool.toml` `permissions`; SDK lesson in `light-phone-iii-apps` |
| ktor `MultiPartFormDataContent` lives in `ktor-client-core`, already on the app classpath | `app/build.gradle.kts` dependencies |

**Conclusion:** the camera *hardware path and the CameraX dependency* exist inside the SDK, but there is
no API to obtain a frame. From `:app` alone this feature is not buildable: declaring CameraX there is a
dependency the allowlist does not permit.

### 3.2 Options, with the real cost of each

| Option | What it means | Blast radius | Verdict |
|---|---|---|---|
| **A. New SDK capability** — `LightPhotoCapture` composable in `sdk:ui`, reusing the scanner's own controller setup | Add ~120 lines to the owner's fork; bump the pin | One SDK commit + `SDK_SHA` bump in `scripts/bootstrap-sdk.sh`; **no app dependency, no allowlist change** (unless the builder also checks *transitive* AARs [UNVERIFIED]); app-side code is a thin screen | **Recommended.** The dependency is already installed and paid for; the only missing thing is an exported function. |
| **B. App declares CameraX**, allowlist gains `androidx.camera` | Unpin the tool's dependency surface for every tool | Plugin allowlist + server-side builder allowlist + a Light review of what a camera AAR brings | **Rejected.** Two changes to shared infrastructure to avoid one function in the SDK. |
| **C. No capture** — the owner photographs the label with another device, or types it | Nothing to build | Zero | **Fallback only.** It is exactly what `BarcodeScreen`'s existing Draft screen already does, and typed entry is the ~90 % path anyway. |

### 3.3 Proposed SDK API (shape only; for owner sign-off before any code)

```kotlin
// sdk:ui — mirrors LightCodeScanner's permission contract exactly, so the host
// keeps its existing "render the answer, never assume a grant" logic.
@Composable
fun LightPhotoCapture(
    onBack: () -> Unit,
    title: String,
    checkCameraPermission: suspend () -> Result<Boolean>,
    launchCameraPermissionRequest: suspend () -> Unit,
    shutter: Int,                          // host-owned counter; +1 = take one photo
    onCaptured: (LightCapturedPhoto) -> Unit,   // jpeg: ByteArray, width, height
    onCaptureFailed: (String) -> Unit,
)
```

Rationale for a `shutter: Int` rather than an internal button: **the host already claims key codes 27
and 80 on every screen** (`ui.kt` `CameraKey`). If the SDK composable handled the key itself, two
layers would race for it and the "claimed, does nothing" guarantee would be split across a library
boundary. Bumping a counter from the screen that already owns `onKeyDown` keeps one owner.

Implementation notes that matter on this panel:

- Enable only the capture use case (`setEnabledUseCases(CameraController.IMAGE_CAPTURE)`), no preview
  analyser — a still camera does not need to decode anything and the analyser is what keeps the CPU warm.
- Output: one JPEG in `context.cacheDir/labels/<uuid>.jpg`, ~1280 px long edge, quality 85
  (`~150–350 KB`). No `MediaStore`, no new permission, nothing written to the user's gallery.
- The preview keeps the SDK's `PreviewView` (FILL_CENTER, COMPATIBLE mode) and the same 1 dp viewfinder
  overlay; **no new chrome** — the design language forbids it, and the top bar stays the SDK's 45.7 dp.
- Vision-model accuracy does **not** improve linearly with resolution past ~1568 px; the server
  downscales anyway (§4.2), so shooting at 1280 is honest, not a compromise.

### 3.4 Distribution consequence (do not skip this)

Pinning a **fork** is what the repo already does (`SDK_SHA` in `scripts/bootstrap-sdk.sh`;
`.sdk` is git-ignored). Adding a capability means the fork gains a commit the upstream SDK does not
have, and every future pin bump must carry it. Two things to state plainly to the owner:

1. A host-verified build against a forked SDK is **not** proof that Light's official builder accepts the
   package (`light-phone-iii-apps`, §2 — external app lane). If HealthForge is ever submitted to Light's
   library, an upstreamable version of `LightPhotoCapture` (a clean additive composable, no behaviour
   change to `LightCodeScanner`) is the shape most likely to be accepted.
2. `lighttool.toml` needs **no** permission change for this feature (CAMERA is already there); if the
   eventual capture path writes to shared storage it would, and it should not.

---

## 4. Server side: upload, extraction, validation

### 4.1 Endpoint

`POST /api/foods/label-photo` — a sibling of the existing binary route, copied in shape from
`/api/progress/photo` (`apps/api/src/app.ts`): multipart, `bodyLimit` just above the cap, the service
re-checks the real byte count, the content-type allowlist, and the **actual decode** as the real gate.

| Field | Type | Rule |
|---|---|---|
| `file` | JPEG/PNG/WebP part | ≤ **4 MiB** (a 1280 px JPEG is ~150–350 KB; the 15 MiB `MAX_PHOTO_BYTES` cap exists for progress photos and is 40× too generous here) |
| `barcode` | optional string | `^\d{8,14}$` when present — the code the owner just scanned, if any |
| `locale` | optional string | hint for decimal comma vs point and for `µg`/`mcg` |

Response is a **draft**, and the endpoint persists **nothing**: no row, no file kept (see §10), no
cache. Extraction is stateless by construction so that a wrong extraction can never become a food.

### 4.2 Image handling

1. Decode with `sharp` (already a dependency, `apps/api/package.json`). A non-image is rejected here,
   exactly like the progress-photo gate.
2. `rotate()` (EXIF orientation), then resize to **long edge 1568 px** without enlarging, re-encode JPEG
   q85. Rationale: vision token cost scales with pixels and accuracy on printed digits saturates well
   below the camera's native resolution [UNVERIFIED: no ablation run — this is the number to test in §11].
3. Crop is the owner's job, not the server's: the capture screen's viewfinder overlay tells them to fill
   the frame with the panel. Server-side auto-crop of a nutrition table is a research project.

### 4.3 Extraction contract

Provider-agnostic, OpenAI-compatible chat-completions shape, configured by env (mirrors the existing
`foodapi` env pattern in `apps/api/src/features/foodapi/index.ts`):

| Env | Purpose |
|---|---|
| `LABEL_VISION_BASE_URL` | OpenAI-compatible base (the owner's Synthetic endpoint or equivalent) |
| `LABEL_VISION_API_KEY` | key; absent → the feature reports `unavailable` (the phone shows the typed fallback, never a dead button) |
| `LABEL_VISION_MODEL` | small-vision-class model id |
| `LABEL_VISION_TIMEOUT_MS` | default 25 000 |
| `LABEL_VISION_MAX_USD_PER_DAY` | hard spend guard; exceeded → `unavailable` with a one-line reason |

Required model output (JSON only, no prose — reject and retry once if it is not parseable):

```json
{
  "serving": { "description": "2 slices (56 g)", "grams": 56 },
  "per_serving": {
    "kcal": 210, "protein_g": 6, "carbs_g": 38, "fat_g": 4,
    "fiber_g": 3, "sugar_g": 5, "sodium_mg": 320,
    "saturated_fat_g": 1, "cholesterol_mg": 0, "potassium_mg": 140,
    "calcium_mg": 40, "iron_mg": 1.8, "vitamin_d_ug": 0
  },
  "confidence": { "kcal": 0.97, "serving_grams": 0.9, "sodium_mg": 0.6 },
  "basis": "per_serving",
  "unreadable": ["vitamin_d_ug"],
  "product_name": "Wholemeal seeded loaf",
  "brand": null,
  "notes": "panel photographed at an angle; the %DV column is not used"
}
```

Prompt rules the model must be told, because each one prevents a real failure:

- Transcribe only what is printed; **never compute, infer, or fill a plausible number**. A field that is
  absent, cut off, or illegible goes in `unreadable` and is omitted.
- Report the label's own basis (`per_serving` or `per_100g` — EU/UK/AU labels print per 100 g, US labels
  do not) and the serving size **in grams**. If the panel gives serving size only in household units
  ("1 slice", "2 cookies") with no gram weight anywhere, set `serving.grams = null` — see §4.5.
- Ignore the printed `%DV` column entirely. It is a different reference table (2016 FDA, with
  added sugars) from the one HealthForge sums against (`packages/shared/src/utils/dailyValues.ts`), and
  importing it would make a day's coverage a mixture of two references.
- Do not guess a product name from the brand's other products; if the name is not on the panel, return
  `product_name: null`.

### 4.4 Validation before the draft leaves the server

Every rule below runs **before** the phone sees a number, and each failure becomes a `flag` the confirm
screen renders — never a silent correction.

| Rule | On failure |
|---|---|
| `serving.grams` present and `1 ≤ g ≤ 2000` | `needs_grams` → confirm screen forces the owner to type it (per-100 g cannot be computed without it) |
| `kcal` per 100 g ≤ 900 (pure fat is 884) | `implausible_kcal` |
| `4P + 4C + 9F` within ±30 % of stated kcal (per 100 g, alcohol-free) | `macros_disagree` — the classic transcription error, and a genuinely mislabelled product |
| `sugar ≤ carbs`, `fiber ≤ carbs + 5`, `sat fat ≤ fat`, every value ≥ 0 | `internally_inconsistent` |
| sodium ≤ 20 000 mg/100 g, cholesterol ≤ 5 000 mg/100 g | `implausible_micro` |
| at least `kcal` **or** (`protein` and `carbs` and `fat`) | `insufficient` → straight to manual entry, no draft |
| `confidence[field] < 0.5` | the field is marked `low confidence` and **pre-selected for review** on the confirm screen |

### 4.5 per-serving → per-100 g conversion (the arithmetic that makes it honest)

The whole store is per-100 g (`foods.kcal` … `foods.sodiumMg`, plus a `micros` vector); the label is
per serving. So:

```
per100g[field] = per_serving[field] ÷ serving.grams × 100
```

- `serving.grams` **must be the label's own gram weight**, not a derived one. A US label prints
  `Serving size 2 slices (56 g)`; the 56 is the number we need. If it prints only `2 slices`, the
  conversion is impossible and the app says so instead of inventing a slice weight (the same honesty
  rule as "no household portions for this food — type grams", research §Q3).
- Where the label is already per 100 g, no conversion runs at all — and `serving.grams` may be absent,
  in which case no named portion is created.
- Rounding: keep full precision in the draft; the confirm screen displays per-serving values as printed
  (so the owner can compare against the packet in their hand) and per-100 g in a secondary line.
- The label's per-serving values are also offered as a **portion** (`{name: "2 slices", grams: 56}`), so
  the owner can log "1 serving" later without re-weighing — the portion is source data, not a guess.

---

## 5. The confirm screen (c): never auto-commit

```
Label check                      (top bar: "Label", Back)
────────────────────────────────────────────────
Read from the panel · 9 of 13 fields      ← caption; count is honest
[3 low confidence]                        ← only when flags exist

Serving size             2 slices · 56 g
Per serving              210 kcal · 6 P · 38 C · 4 F
Per 100 g                375 kcal · 11 P · 68 C · 7 F
────────────────────────────────────────────────
Calories  ·  serving            210  ›
Protein   ·  g                    6  ›
Carbohydrate · g                 38  ›
  Fiber   ·  g                    3  ›
  Sugars  ·  g                    5  ›
Fat       ·  g                    4  ›
  Saturated · g                   1  ›
Sodium    ·  mg                 320  ›
Calcium   ·  mg                  40  ›
Vitamin D ·  µg         not on panel     ← no row to edit; stated, not zero
────────────────────────────────────────────────
Name                     Wholemeal loaf ›
Brand                          —        ›
Barcode                  5012345678900  ← read-only, from the scan
────────────────────────────────────────────────
[ SAVE AS MY FOOD ]        [ TYPE IT MYSELF ]
```

| Rule | Why |
|---|---|
| Every number is a `TapRow` → the existing `TextEditorScreen`; screen state lives in class-level `mutableStateOf` properties, **never `remember`** (the SDK disposes the composition under a pushed editor — `light-phone-iii-apps` skill lesson, see `BarcodeScreen.kt`/`AmountScreen.kt`) | otherwise a correction silently reverts |
| The four derived lines (serving, per serving, per 100 g) recompute as the owner types | the owner sees exactly what will be stored, before saving |
| `SAVE` requires `name` + `kcal` (per serving) + `serving.grams` (when the label is per-serving) | those three are the minimum a food row can be honest with; protein/carbs/fat are optional exactly as they are for the existing Draft (`BarcodeScreen` `ready = name.isNotBlank() && kcalValue != null`) |
| Unreadable fields render as a `TapRow` with `not on panel` in the value slot — editable, not disabled | a field the model could not read is the field most likely to be printed and missed |
| Both exits are explicit: `SAVE AS MY FOOD` writes; `TYPE IT MYSELF` switches the **same screen** into the existing label Draft (six per-100 g fields), keeping the barcode | one screen, two modes — no new navigation branch |
| The camera key is consumed and does nothing here | claiming discipline; re-shooting is the `Back` → Capture route, not an accidental shutter |
| `3 low confidence` is a caption, not a modal | glance-don't-glow: the owner decides whether to look |

### 5.1 What the confirm screen may never do

- Pre-fill a field the model marked unreadable with a plausible value (including `0`). `0` is a valid
  printed value and a fabricated one; the two must never be conflated.
- Save on timeout, on back-navigation, or on the shutter.
- Show a spinner. The extraction wait is **one line**: `Reading the label…` in the footer, replaced by the
  draft or by `Could not read that label — type it instead` (with the photo kept in the queue, §8.3).

<!-- section:end -->


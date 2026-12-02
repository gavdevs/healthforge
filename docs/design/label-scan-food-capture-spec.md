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

<!-- section:end -->

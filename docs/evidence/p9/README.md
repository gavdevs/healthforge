# P9 evidence — barcode scanning end to end

Captured 2026-12-01 against a **scratch API instance built from this branch**
(port 3000, throwaway SQLite, the production FatSecret credential read from the
Isengard stack `.env` into the process environment — never printed, never
committed) and the Vite dev server on 5173, driven with a real Chromium
(`HeadlessChrome/156`). The same instance answered the `verify-mcp.sh` run
recorded in the card's handoff.

| File | What it shows |
| --- | --- |
| `00-no-detector-typed-fallback.png` | The add-food sheet in stock Chromium on Linux. `BarcodeDetector` is **absent**, so there is no scan button; the sheet states why and the typed field is the fallback. |
| `01-scan-button-present.png` | The same sheet where the decoder API is present: the `▣ scan` button sits beside the typed field. |
| `02-camera-pane.png` | After pressing scan: the camera pane opens (preview + cancel), no spinner. |
| `03-scan-decoded-result.png` | A code delivered by the decoder lands in the search field and resolves to one product — here `cached — instant, offline-safe`, because the typed lookup in the same session had already cached it (one procedure, one cache). |
| `04-typed-barcode-result.png` | The typed fallback resolving the same product (`Creamy Peanut Butter`, Jif, LABEL, 15 nutrients, 576 kcal/100 g, `+ portions (1)`). |
| `05-live-fatsecret-barcode.png` | A *first-time* code resolving through the **FatSecret barcode rung** (Premier scope): `Hazelnut Spread`, 19 nutrients, `+ portions (2)`, `found via FatSecret`. This is the leg that answered `error 14 Missing scope` before the scope fix. |

## The one honest caveat

`BarcodeDetector` is **not implemented on Linux/Windows desktop Chrome**
(Android Chrome, ChromeOS and macOS Chrome ship it). So on the owner's Linux
desktop the button is legitimately absent and typed entry is the path — exactly
the degradation the card asked for.

For `01`–`03` the decoder API and a camera stream were **injected before the app
mounted** (`BarcodeDetector` class + `getUserMedia` returning an empty
`MediaStream`, and `HTMLVideoElement.readyState` pinned to a frame-ready value so
the decode loop runs without a real camera). The application code is unchanged:
the sheet still capability-detects, the scanner still opens the stream, decodes
and stops on the first retail code, and the decoded value still lands in the
search field. What is simulated is the *hardware + platform decoder*, not the
app's behaviour. The jsdom suite (`apps/web/src/lib/barcodeScan.test.ts`,
`components/FoodSearchSheet.barcode.test.tsx`) pins the same logic without a
browser.

The real camera path on a device that has the API is P13's (LP3, the SDK's
`LightCodeScanner`).

## Reproducing

```bash
# scratch api with the stack credentials in the environment (never on the command line)
cd apps/api && DATABASE_URL=/tmp/p9.db PORT=3000 npx tsx src/index.ts
# web
cd apps/web && npx vite --port 5173
# then: Diary → "+" on a meal → type 051500255162 in the search field
```

# Tasks: add-p4-progress-photos

P4 — verified by execution against the card's five acceptance criteria; each box records the
check that ran. AC numbers refer to the board card `t_bdec0ba4`.

## 1. OpenSpec housekeeping

- [x] Archive `add-p3-workouts` (spec promotion: workout-tracking created with Purpose filled,
      mcp-coach-surface updated 3 requirements) — `openspec archive` moved it to
      `changes/archive/2026-11-29-add-p3-workouts/`, promoted 5 added + 3 modified requirements
      into `openspec/specs/`, and the workout-tracking Purpose was written in full
- [x] Create the `add-p4-progress-photos` change (proposal, design decisions, progress-photos
      delta) — `openspec validate --all --strict` green on the first try: 9 passed / 0 failed

## 2. Shared schemas (packages/shared)

- [x] `schemas/progress.ts`: pose enum (front/side/back), the 8-key tape-metric catalog
      (waist/hip/chest/arm/thigh/calf/neck/bodyFatPct with cm/% units), `MAX_PHOTO_BYTES`
      (15 MB), the accepted content types, entry/metric upsert inputs, entry/photo/metric
      views — 6 schema tests for the refusals (bad pose, unknown metric, non-positive value,
      impossible dates, 2,001-char notes, the cap pinned at 15 MB); shared suite 69 passed

## 3. Schema + migration

- [x] Migration 0005 (drizzle-kit generated, hand-finalized): `progress_entries` (unique
      profile/date), `progress_photos` (FK cascade, unique entry/pose), `body_metrics` (unique
      profile/date/metric), `PRAGMA user_version = 5`
- [x] Migration test updated: 6 migrations, marker 5, all three tables, the three UNIQUE
      constraints proven at the raw-SQL level (duplicate entry date throws, duplicate pose
      throws, duplicate metric throws)

## 4. Photo pipeline + services + routes (apps/api)

- [x] `features/progress/photoStore.ts`: sharp re-encode (auto-orient baked, no metadata
      written, 2048 px cap, quality 88) + 300 px thumbnail at ingest, UUID filenames,
      strict filename/path resolution, plus the shared EXIF/XMP/COM probe builder
- [x] `features/progress/service.ts`: ingest (entry auto-create, pose upsert replacing the old
      files, tx-failure unlink), list newest-first with photos + metrics joined by date,
      notes upsert, metric upsert/delete, photo delete, entry delete (photos removed, metrics
      kept — spec §5 joins by date, not by id)
- [x] Hono routes in `app.ts`: `POST /api/progress/photo` (multipart, content-type allowlist +
      bodyLimit 413 above the cap + sharp decode as truth, injected photosDir) and
      `GET /media/photos/:filename` (strict segment regex, resolved-path containment, 404
      otherwise, `cache-control: private`) — both before the static mount; `buildApp` gained
      the injectable `photosDir` (same shape as `foodApi`)
- [x] tRPC `progress` router (list, entry, setMetric, deleteMetric, deletePhoto, deleteEntry)
      registered; `progress.test.ts` (6 tests, live routes): ingest writes EXIF-free files
      (byte probes: EXIF APP1 / XMP APP1 / COM all gone) + upright thumbs, pose re-upload
      replaces with no orphan files, junk/wrong-type/oversize/bad-pose refusals (413 via
      bodyLimit, "not a decodable image", nothing written), traversal 404s, metric upsert
      round-trip, delete semantics — api suite 81 passed + 2 live-skipped

## 5. The MCP fence (acceptance, not suggestion)

- [x] Zero MCP surface changes: no new tools, no progress import in `server.ts`; the
      `V1_TOOLS` 16-name pin byte-identical; new test — no tool name or description matches
      photo/picture, and the instructions refusal sentence stays
- [x] `get_app_info` phase "P4 progress" (version 0.4.0) — every tool output stays free of
      the substring `photo`; instructions block untouched (1,442 chars, budget test green)
- [x] `scripts/verify-mcp.sh` gains the live fence assertion ("the fence holds: exactly 16
      tools, zero photo tools" — ok live); before/after `tools/list` captured and diffed
      (16 = 16, name sets IDENTICAL, description changes NONE); a live sweep of all 16 tools
      grepped: photo/.jpg/.jpeg/thumb//media//data/photos/Exif → **0 matches across every
      tool output**; initialize instructions carry exactly one mention, the pre-existing
      refusal sentence

## 6. Web — timeline, tape metrics, compare (apps/web)

- [x] Progress page: weight-trend section kept (§2.4 context); upload card (date + notes +
      three pose slots with per-pose status) posting to the multipart route; timeline cards
      (thumbnails with full-image lightbox, notes, per-pose and per-entry delete with
      tap-again confirm); tape-metric editor (catalog select + value, chips beside the photos
      with hover-delete)
- [x] Compare view: two date selects, pose-aligned rows (front/side/back present in either),
      per-side metrics, shared-metric deltas; `lib/progressCompare.ts` pure + 4 unit tests
      (pose order with empty slots, one-sided poses, rounded deltas, no -0) — web suite
      14 passed
- [x] The scripted flip exposed a dead-end: both selects on one date unmounted the whole
      section (controls included). Fixed — the container always renders with an inline hint;
      verified live: same-date → hint, swap → rows and the delta sign flip exactly
      (Waist: 96.5 → 98.4 cm (+1.9))
- [x] Vite dev proxy gains `/media`; nav/route unchanged (Progress already existed)

## 7. Scripts + docs

- [x] `scripts/upload-progress-photos.ts`: generates EXIF/XMP/COM-laden probe JPEGs (real
      EXIF APP1 — sharp reads Make back — Orientation 6, a fake GPS reading, XMP APP1, COM
      segment, all carrying the PrivacyProbe needle), uploads three poses for one date over
      HTTP, sets waist 96.5 cm over tRPC, then reads the stored files: byte-scan clean,
      decoded metadata empty, orientation baked (200x100 → 100x200), thumbs capped, media
      route serves, traversal 404s — 33 checks ok per run; ran green three times (today,
      2026-10-31, and the committed version on a fresh boot)
- [x] README: photos present tense + the P4 paragraph + the diagram row; `.env.example` gains
      `PHOTOS_DIR`; skill unchanged (it already refuses photos over MCP)

## 8. Verification (the card's ACs)

- [x] AC1 — **scripted three-pose upload lands under the photos dir, EXIF-free, thumbs,
      renders in the timeline.** `upload-progress-photos.ts` against a live boot: three
      poses → 201s → 6 files on disk (full + thumb) under the scratch photos dir; byte-scan
      of the stored files: EXIF APP1 / XMP APP1 / COM all absent; sharp metadata read: no
      exif block, no orientation flag, 200x100 stored upright as 100x200; the browser
      timeline rendered both entries' thumbnails (12 imgs, all `naturalWidth > 0` through
      the Vite /media proxy).
- [x] AC2 — **compare renders two dated entries side-by-side, pose-aligned.** 2026-10-31 vs
      2026-11-29: three rows (front/side/back), each row's left image byte-matched to the
      Oct pose file and right to the Nov pose file via the API's pose→thumbPath map; flipping
      the selects swaps sides exactly and flips the delta sign; same-date now shows a
      recoverable inline hint instead of unmounting (bug found by the scripted flip, fixed
      in `5af6826`).
- [x] AC3 — **tools/list before/after diff: zero photo tools; grep proves no photo
      path/bytes in any MCP tool output.** Before (captured live at P3 head 000df2f) and
      after: 16 = 16, name sets identical, description changes none. Live sweep of all 16
      tools → 0 matches for photo/.jpg/.jpeg/thumb//media//data/photos/Exif; the only
      mention anywhere on the MCP surface is the instructions block's pre-existing refusal
      sentence. Pinned three ways: the mcp.test.ts tool-list + photo-free tests, the
      verify-mcp.sh fence assertion (ok live), and the byte-level suite.
- [x] AC4 — **waist 96.5 cm attached to a progress date round-trips and shows beside the
      photos.** Script's tRPC setMetric → API echoes 96.5 cm; progress.list shows the metric
      on the entry with the three photos; the browser rendered "Waist 96.5 cm" beside
      today's thumbnails and the compare delta chip (98.4 → 96.5, −1.9 across the month);
      re-saving replaces (one body_metrics row — retry-safe).
- [x] AC5 — **gates green, tree clean, no stray servers, data/photos gitignored.**
      `nx run-many -t test build --skip-nx-cache`: web 14, shared 69, api 81 + 2 live-skipped,
      build green; `pnpm lint` exit 0 (70 warnings — the pre-existing class, zero new);
      `verify-mcp.sh` exit 0 live on a cold boot (fence assertion included); `openspec
      validate --all --strict` 9/9; `git status` clean; ports 3000/3001/5173/8091 verified
      free with no tsx/vite processes (a stale P3-era `tsx watch` pair found squatting on
      3000/5173 at the start was killed first); `git check-ignore` proves `data/` (line 6)
      covers `data/photos`, and a repo-tree scan found zero image files outside the PWA
      icons.

## Non-goals honored

No mealforge bridge (P5), no fasting/water trackers (P6), no camera/barcode scanning, no LP3
app, no auto-pilot, no multi-profile, no GitHub publishing, no before/after export — and zero
MCP surface changes (the fence). Engine untouched: the ingest and compare paths never import
the engine; `computeWeeklySummary` and its inputs are unmodified.

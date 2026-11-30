# Tasks: add-p4-progress-photos

P4 — verified by execution against the card's five acceptance criteria; each box records the
check that ran. AC numbers refer to the board card `t_bdec0ba4`.

## 1. OpenSpec housekeeping

- [ ] Archive `add-p3-workouts` (spec promotion: workout-tracking created, mcp-coach-surface
      updated; Purpose filled) — `openspec validate --all --strict` green with the P4 change
- [ ] Create the `add-p4-progress-photos` change (proposal, design decisions, progress-photos
      delta) — strict validation green from the first try

## 2. Shared schemas (packages/shared)

- [ ] `schemas/progress.ts`: pose enum (front/side/back), the tape-metric catalog
      (waist/hip/chest/arm/thigh/calf/neck/bodyFatPct with units), `MAX_PHOTO_BYTES` (15 MB) and
      the accepted content types, entry/metric upsert inputs, entry/photo/metric views — schema
      unit tests for the refusals (bad pose, bad metric, negative value, bad date, oversize
      declared bytes)

## 3. Schema + migration

- [ ] Migration 0005: `progress_entries` (unique per profile/date), `progress_photos` (FK
      cascade, unique per entry/pose), `body_metrics` (unique per profile/date/metric),
      `PRAGMA user_version = 5`
- [ ] Migration test updated: 6 migrations, marker 5, all three tables, the three UNIQUE
      constraints proven at the raw-SQL level (duplicate entry date throws, duplicate pose
      throws, duplicate metric throws)

## 4. Photo pipeline + services + routes (apps/api)

- [ ] `features/progress/photoStore.ts`: sharp re-encode (auto-orient, no metadata, 2048 px cap)
      + thumbnail at ingest, UUID filenames, delete helpers
- [ ] `features/progress/service.ts`: ingest (entry auto-create, pose upsert replacing the old
      files), list newest-first with photos + metrics joined by date, entry-notes upsert, metric
      upsert/delete, photo delete, entry delete (photos removed, metrics kept — documented)
- [ ] Hono routes in `app.ts`: `POST /api/progress/photo` (multipart, content-type allowlist +
      15 MB cap + sharp decode as truth, injected photosDir) and `GET /media/photos/:filename`
      (strict segment regex, path containment, 404 otherwise, private cache header) — both
      registered before the static mount; `buildApp` gains the injectable `photosDir`
- [ ] tRPC `progress` router (list, entry, setMetric, deleteMetric, deletePhoto, deleteEntry)
      registered; `integration.test.ts`-tier progress suite: ingest writes EXIF-free files
      (byte-scan probes: EXIF APP1 / XMP APP1 / COM) + thumbs, pose re-upload replaces (no
      orphan files), junk/oversize/wrong-type refusals, traversal 404s, metric upsert
      round-trip, delete semantics

## 5. The MCP fence (acceptance, not suggestion)

- [ ] Zero MCP surface changes: no new tools, no photo imports in `server.ts`; `V1_TOOLS` pin
      byte-identical; new test — no tool name/description matches photo/image/picture
- [ ] `get_app_info` phase label "P4 progress" (version 0.4.0) — every tool output free of the
      substring `photo`; instructions block untouched (refusal sentence pre-existing and kept)
- [ ] `scripts/verify-mcp.sh` gains the live no-photo-tools assertion; before/after `tools/list`
      captured and diffed (16 = 16, zero photo tools); a live sweep of every tool output greps
      clean for photo paths/filenames/bytes

## 6. Web — timeline, tape metrics, compare (apps/web)

- [ ] Progress page: weight-trend section kept; upload card (date + optional notes + three pose
      slots) posting to the multipart route; timeline of entry cards (thumbnails with full-image
      lightbox, notes, metric chips); metric editor (catalog select + value, upsert, delete)
- [ ] Compare view: two date selects over existing entries, pose-aligned rows (front/side/back
      present in either), per-side metrics, shared-metric deltas; pure `lib/progressCompare.ts`
      with unit tests
- [ ] Vite dev proxy gains `/media`; nav/route unchanged (Progress already exists)

## 7. Scripts + docs

- [ ] `scripts/upload-progress-photos.ts`: generates EXIF-laden probe JPEGs (EXIF APP1 with GPS,
      XMP APP1, COM — spliced byte-exact), uploads three poses for one date over HTTP, sets a
      waist metric over tRPC, then reads the stored files and proves metadata gone (byte scan +
      decode), thumbs present, and the list payload round-trips
- [ ] README: photos present tense + the phase list; skill already refuses photos over MCP —
      unchanged

## 8. Verification (the card's ACs)

- [ ] AC1 — scripted three-pose upload lands under `data/photos/`, EXIF-free (stored-file read),
      thumbnails present, renders in the timeline
- [ ] AC2 — compare view renders two dated entries side-by-side, pose-aligned
- [ ] AC3 — tools/list before/after diff: zero photo tools; grep proves no photo path/bytes in
      any MCP tool output
- [ ] AC4 — a waist 96.5 cm tape metric attached to a progress date round-trips and shows beside
      the photos
- [ ] AC5 — gates: `pnpm test` + `pnpm lint` (no cache), build, `verify-mcp.sh`, openspec strict
      all green; tree clean; no stray servers/ports; `data/photos` gitignored

## Non-goals honored

No mealforge bridge (P5), no fasting/water trackers (P6), no camera/barcode scanning, no LP3
app, no auto-pilot, no multi-profile, no GitHub publishing, no before/after export — and zero
MCP surface changes (the fence).

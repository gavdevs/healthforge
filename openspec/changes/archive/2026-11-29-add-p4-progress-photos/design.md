# Design: add-p4-progress-photos

## Context

FR-5 (master spec §3.2), the §2.8 MacroFactor pattern (front/side/back slots, dated Body-Metrics
entries, consistency over frequency), §5 tables (`progress_entries` → `progress_photos`,
`body_metrics` date-keyed "joined with photos"), and §2.4 (the photo timeline sits beside the
weight trend). The P1–P3 patterns are the templates: drizzle tables + partial/unique conventions,
services wrapping better-sqlite3 transactions, one implementation behind tRPC and MCP, Recharts +
the card UI kit. This phase adds the repo's first binary path — the fences are acceptance
criteria, not suggestions.

## Goals / Non-Goals

- **Goals:** dated progress entries with pose-tagged photos and tape metrics; a strip-then-store
  ingest pipeline (EXIF/XMP gone by construction, thumbnails at ingest, size/format rejection);
  a local-only media route; the timeline + pose-aligned compare view on the Progress page; the
  MCP fence pinned by test and script; OpenSpec housekeeping.
- **Non-Goals:** the mealforge bridge (P5), fasting/water (P6), camera or barcode scanning, the
  LP3 app, auto-pilot, multi-profile, before/after image export/sharing, any HEIC decode, and
  **zero MCP surface changes** — no new tools, no new fields in any output.

## Decisions

1. **Date-keyed entries, pose-upserted photos.** `progress_entries` is unique per
   (profile, date) like `weight_entries` — a day is the record (MacroFactor's dated entry); the
   first photo upload auto-creates the entry row. `progress_photos` is unique per (entry, pose):
   re-uploading a pose replaces the row and unlinks the old files — retry-safe, no orphaned
   duplicates, matching the log_weight / planned-session upsert stance.
2. **Strip-then-store = re-encode, not segment surgery.** Every ingest decodes through sharp and
   re-encodes to JPEG with no `.withMetadata()` call: EXIF, XMP, and ICC never survive because
   they are never written. `.rotate()` first, so an EXIF orientation flag is baked into pixels
   before the flag dies (portrait photos stay upright). The full image caps at 2048 px longest
   edge (a 12 MP phone upload becomes a ~400 KB file instead of a 5 MB one — sane for a
   single-user server; the raw original is never kept, by design). Thumbnails (300 px inside)
   are generated at ingest, never on request.
3. **UUID filenames, nothing else.** Files land as `<uuid>.jpg` / `<uuid>-thumb.jpg`; the
   original filename is never stored anywhere (it can leak paths and identity), and the pose and
   date live in the DB, not the name. `path`/`thumbPath` columns store bare filenames; the media
   route composes URLs.
4. **Storage location:** `./data/photos/` — the same folder as the SQLite file (spec §2.8
   "next to the SQLite file", NFR-1 "SQLite file + photos/"). `PHOTOS_DIR` overrides for tests
   and scripts; `buildApp` takes an injected `photosDir` the way it takes `foodApi`.
5. **Upload is a plain Hono route, not tRPC.** tRPC v11 has no multipart story worth fighting;
   `POST /api/progress/photo` parses `multipart/form-data` (date, pose, file), applies Hono's
   `bodyLimit` above the cap, then a 15 MB buffer check with an explicit error. Content-type must
   be jpeg/png/webp — but the declared type is never trusted alone: sharp decode failure rejects
   the upload (a fake `.jpg` of random bytes dies there). GIF/HEIC are refused — HEIC needs a
   libvips build the prebuilt sharp does not carry; noted as a v1 gap, not a fence.
6. **Media route is strict.** `GET /media/photos/:filename` accepts one path segment matching
   `^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$`, re-checks that the resolved path stays inside the
   photos dir, and 404s otherwise — traversal and encoded-slash games never reach disk. It is
   registered before the static web mount so it wins; `Cache-Control: private` keeps responses
   out of shared caches. It serves from the local photos dir and nothing else — there is no
   proxy, no external fetch, no presigned anything.
7. **Tape metrics via a catalog, stored metric/value.** `body_metrics` keeps the spec §5 shape
   (date, metric, value) with a unique (profile, date, metric) upsert. `metric` is a shared
   catalog enum — waist/hip/chest/arm/thigh/calf/neck/bodyFatPct — each carrying its display unit
   (cm, %) so "waist 96.5 cm" renders without a unit column. FR-4's "optional extra body metrics
   on the same dated entry" lands here too: one mechanism, the Progress page owns it.
8. **Deletion semantics.** `deletePhoto(date, pose)` removes the row and unlinks both files;
   `deleteEntry(date)` removes the entry, its photos, and their files — but keeps `body_metrics`
   rows (they are independent date-keyed measurements, not entry children; spec §5 joins them by
   date, not by id). Documented in the UI by the metric editor living beside the timeline.
9. **The MCP fence is enforced three ways.** (a) No progress code is imported by the MCP server
   and no progress fields are added to any payload — the 16-tool `V1_TOOLS` pin in `mcp.test.ts`
   stays byte-identical. (b) A new test asserts no tool name or description matches
   photo/image/picture. (c) `verify-mcp.sh` gains a live no-photo-tools assertion, and the AC run
   greps every tool output. `get_app_info`'s phase label becomes "P4 progress" — honest, and it
   keeps the substring `photo` out of every tool output entirely, so the AC grep has exactly one
   allowed match in the whole MCP surface: the pre-existing instructions-block refusal sentence.
10. **Engine untouched; summary untouched.** `computeWeeklySummary` never sees photos or tape
    metrics — the Progress page reads the weight series it already renders. `git diff` on the
    engine files is the audit, as in P3.

## Risks / Trade-offs

- **JPEG re-encode is lossy once** (quality 88, 4:4:4 by default at these sizes) — accepted; the
  alternative (bit-preserving segment stripping per format) is a parser maintenance burden with
  more ways to miss a metadata channel than re-encoding has to lose pixels nobody will see.
- **2048 px cap discards original resolution** — deliberate: the raw original would keep full
  EXIF-adjacent weight (and disk use) for zero coaching value; compare views are phone-sized.
- **The upload route is outside tRPC's type surface** — mitigated the way `/mcp` is: the route is
  a thin wrapper over the same service the tRPC mutations call, and the integration tests drive
  it through `app.request` exactly like the MCP tests do.
- **HEIC refusal may surprise an iPhone upload** — Safari converts to JPEG on select for accepted
  types in practice; noted in the route's error message and the README gap list.

## Migration Plan

Migration 0005 creates `progress_entries` (+ unique per profile/date), `progress_photos` (+ unique
per entry/pose, FK cascade), and `body_metrics` (+ unique per profile/date/metric), and sets
`user_version = 5`. Purely additive — no existing table changes; older DBs migrate forward at
boot as before.

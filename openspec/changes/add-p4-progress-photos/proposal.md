# Proposal: add-p4-progress-photos

## Why

Master spec §9 defines P4 — _Photos_ — and §3.2 FR-5 as the MacroFactor-style progress-photo
section: dated progress entries holding up to three pose-tagged photos (front/side/back) plus
optional tape metrics, stored on disk under the data dir, EXIF stripped at ingest, with a
side-by-side compare of any two dates. Done when _"a month of entries can be browsed and compared
without leaving the app, and no photo is reachable via any MCP tool."_ This phase carries hard
privacy fences (spec §2.8: body photos never transit chat infrastructure; photos never leave the
data dir).

## What Changes

- **Progress entries (FR-5):** `progress_entries` (date-keyed, one per day per profile, notes) →
  `progress_photos` (pose ∈ front/side/back, one per pose per entry — a re-upload replaces, never
  duplicates), plus `body_metrics` (date, metric, value) for the tape half of the dated Body
  Metrics record (spec §5). A tape metric upserts per (date, metric).
- **Upload pipeline:** a multipart Hono route (tRPC carries no binary) validates content-type and
  a 15 MB cap, re-encodes through sharp — auto-orient baked in, no metadata written — and stores
  full (≤2048 px longest edge) + thumbnail (300 px) as UUID-named JPEGs under `./data/photos/`
  (`PHOTOS_DIR` overrides; tests inject temp dirs). Original filenames are never stored.
- **Media route:** `GET /media/photos/:filename` serves local files only — strict filename
  regex, resolved-path containment, 404 otherwise — registered ahead of the static web mount, so
  the timeline and compare view render entirely from the local data dir.
- **Compare view + timeline (web):** the Progress page keeps the weight-trend chart (§2.4 trend
  context) and gains the photo timeline (entry cards: thumbnails, notes, tape metrics) plus a
  two-date compare — pose-aligned rows, any two entries, metric deltas for shared tape metrics.
- **The MCP fence (acceptance, not suggestion):** zero new tools, zero photo fields in any
  `get_*` output, the pre-existing instructions-block refusal stays. `tools/list` remains exactly
  the 16-tool P3 surface, pinned by test; `get_app_info`'s phase label reads "P4 progress" so
  every tool output stays free of photo references entirely.

## Impact

- **Specs:** adds the `progress-photos` capability (dated entries, privacy ingest, media route,
  tape metrics, compare, the MCP non-exposure fence). No deltas to existing specs — the
  `mcp-coach-surface` is deliberately unchanged.
- **Code:** migration 0005 (`progress_entries`, `progress_photos`, `body_metrics`,
  `user_version` 5); `packages/shared` progress schemas (pose + metric catalogs, byte cap);
  apps/api `features/progress/` + the two Hono routes + `sharp`; `apps/web` Progress page rework +
  `/media` dev proxy; scripts (`upload-progress-photos.ts` EXIF-probe uploader,
  `verify-mcp.sh` gains the no-photo-tools assertion).
- **Out of scope (P5+ non-goals):** mealforge bridge, fasting/water trackers, camera/barcode
  scanning, LP3 app, auto-pilot, multi-profile, GitHub publishing, before/after image sharing.

## Verification stance

`tools/list` captured live before and after — identical 16 tools, zero photo tools; a grep sweep
of every tool output proves no photo path/bytes. `scripts/upload-progress-photos.ts` generates
EXIF-laden JPEGs (EXIF APP1 with GPS, XMP APP1, COM segment — byte-visible probes), uploads three
poses for one date over HTTP, then reads the stored files back: metadata gone (byte scan + decode
read), thumbnails present, timeline renders. A waist 96.5 cm tape metric round-trips beside the
photos. Compare renders two entries pose-aligned in the browser. Gates: `pnpm test` + `pnpm lint`
(no cache), build, `verify-mcp.sh`, openspec strict — all green; tree clean; no stray
servers/ports; `data/photos` gitignored (the existing `data/` rule covers it).

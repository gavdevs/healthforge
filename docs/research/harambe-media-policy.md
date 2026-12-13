# Demo media policy — Harambé System videos and thumbnails

Status: **owner decision, 2026-12-12** (Helios plan §8 Q1 and Phase 5A). This file is the fence
around the demo pack: what it is, where it lives, and the four things that are never allowed.

## What it is

`docs/research/harambe-catalogue/exercises.json` carries, per catalogue card, a `video_url` and a
`thumb_url` pointing at Harambé System's Shopify CDN. Those files are **Harambé System's copyrighted
material**. The owner bought the system; that buys the equipment and the instruction, not the right to
redistribute the demo clips.

The catalogue commit keeps **URLs and metadata only** (`exercises.json`, `catalogue.json`,
`band_ladder.json`, the OCR'd manuals and page text). No image or video byte is in this repository,
and none will be.

The downloaded pack exists for exactly one purpose: **the owner's personal offline use** of his own
HealthForge instance — so `/workouts/exercise/$exerciseId` can show the movement when the CDN is slow,
unreachable, or has rotated the file away.

## The fence (non-negotiable)

1. **Never committed.** The pack lives outside the working tree, at `HEALTHFORGE_MEDIA_DIR`
   (default `~/.local/share/healthforge/media/demos`). `apps/api/scripts/fetch-demo-media.mjs`
   refuses to write inside the repository, and `.gitignore` carries anchored `/.media/` and
   `apps/api/media/` patterns as a second net.
2. **Never redistributed.** No upload to a package registry, image, APK, release asset, torrent, chat
   or file share. Not in the Docker image either: the container mounts a host directory, the image
   never contains the bytes.
3. **Never served outside the owner's own instances.** The route is `private, max-age=31536000` and
   sits behind whatever gate the instance already has (see "Auth" below). A HealthForge instance is
   single-user on a private network (tailnet/VPN/reverse proxy — `docs/device-sync.md` §Optional
   auth). Putting this route on a public hostname would republish Harambé's media under our name:
   **that is the one deployment this policy forbids.**
4. **No video on the phone.** LightOS has no video pipeline worth shipping: Helios shows written
   steps and cues, plus a `Watch on web` row. See `docs/design/helios-lp3/README.md` (Phase 5A.5).

Anything not covered above (e.g. a public demo of Helios, a screenshot in a post) uses the **vendor
link**, not our copy.

## What the app does without the pack

Nothing breaks. Each exercise row records `demo_media`:

| `demo_media` | Meaning                              | UI                                                                 |
| ------------ | ------------------------------------ | ------------------------------------------------------------------ |
| `local`      | the file is present in the media dir | `<video controls preload="metadata">` with the thumbnail as poster |
| `linked`     | no local file                        | "watch on Harambé's site" link, `target="_blank" rel="noreferrer"` |

The route answers **404, never a redirect**, when a file is absent — the fallback is the UI's job, so a
missing pack never turns into an unexpected outbound request from the browser.

## The pack, measured

Measured with HEAD requests against the CDN (2026-12-12); the fetch script prints the same numbers from
`--dry-run`, so this table is a sanity check, not a source of truth:

| Item              | Count                          | Bytes                     | Notes                        |
| ----------------- | ------------------------------ | ------------------------- | ---------------------------- |
| Demo videos (MP4) | 56 unique (58 cards)           | 568,627,020 B = 542.3 MiB | mean 9.68 MiB, max 31.48 MiB |
| Thumbnails (JPG)  | 52 unique (54 cards carry one) | 5,402,072 B = 5.15 MiB    | mean 101 KiB                 |
| **Total**         | **108 files**                  | **547.4 MiB**             | ~0.55 GB of disk             |

Two cards share one video (`romanian-deadlift-rdl` twice); the fetch script stores those bytes once and
records the second card's slug as an **alias**, which the route resolves without a second copy.

## How to (re-)fetch

```bash
export PATH="/usr/sbin:/usr/bin:$PATH"          # node 22
cd ~/Projects/healthforge                        # or a worktree

# 1. plan only: HEAD every URL, print count + bytes, write nothing
node apps/api/scripts/fetch-demo-media.mjs --dry-run

# 2. smoke: the first two files (one video, one thumbnail)
node apps/api/scripts/fetch-demo-media.mjs --limit 2 -v

# 3. the real run — sequential, 1 req/s, ~10–20 min at home bandwidth
node apps/api/scripts/fetch-demo-media.mjs
```

- **Resumable**: a file whose size already matches `manifest.json` (or the CDN's `Content-Length`) is
  skipped, so re-running after an interruption only fetches what is missing. Files are written to
  `<name>.part` and renamed only after the size is verified — a partial download can never look whole.
- **Retries**: the CDN drops a connection occasionally (`ETIMEDOUT`, socket hang up). Each file gets up
  to two retries with backoff; a 4xx (other than 429) is not retried.
- **Exit code**: non-zero if any file failed, so a wrapper script can trust it. `manifest.json` is
  still written for everything that did succeed, which is what makes the next run resumable.
- **`manifest.json`** (`{slug, kind, ext, sha256, bytes, source_url, fetched_at, exercise_id,
  catalogue_index, aliases}` per file) is the local index: it is how the route resolves aliases and how
  a re-run knows a file is complete. It stays in the media dir with the media, never in git.
- **A different location**: `HEALTHFORGE_MEDIA_DIR=/srv/healthforge/media/demos` (or `--dir PATH`).
  Both are refused if they resolve inside the repository.

## Auth — what "session auth" means here

There is **no session-cookie layer** in this codebase: v1 is single-user and the server is expected to
be reachable only on a private network (`docs/device-sync.md` §Optional auth). The media route therefore
uses the server's one existing gate, the same `LIGHTFARE_SYNC_TOKEN` bearer token `device.*` reads:

- token unset (default) → the route is as open as every other route: private network only;
- token set → `Authorization: Bearer <token>` is required, `401` without it.

Mounting the pack into a container:

```yaml
volumes:
  - ${HEALTHFORGE_MEDIA_DIR:-~/.local/share/healthforge/media/demos}:/media/demos:ro
environment:
  - HEALTHFORGE_MEDIA_DIR=/media/demos
```

## Review gate

The owner reviews this policy **before any deploy to the Isengard host** (Helios plan Phase 5A.3), and
before any instance that is not his own private one is given the pack. If a deploy would expose
`/media/demos/*` to the public internet, stop and ask — it is not a configuration detail.

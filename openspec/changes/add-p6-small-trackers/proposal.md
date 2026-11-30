# Proposal: add-p6-small-trackers

## Why

Master spec §9 defines P6 — _small trackers + polish_ — as the v1 finishing layer, and §2.9 fixes
its posture: Zero's lesson — fasting is a timer with presets and history, water is a one-tap
counter with a daily goal; the #1 community complaint about these apps is subscription bloat and
feature sprawl. This change delivers FR-6 (fasting), FR-7 (water), the §2.6 micronutrient coverage
view, NFR-4's full export/import, and the `log_water`/`log_fast` MCP tools with the weekly-summary
roll-ups the P2 card deferred here. After it, every FR in the v1 spec is delivered.

## What Changes

- **Fasting (FR-6):** `fasts` rows (startedAt, endedAt — null end = running, protocol preset,
  notes) with exactly one open fast enforced by a partial unique index (the plans' pattern). The
  dashboard card: preset chips (16:8, 18:6, 20:4, circadian, 36 h, custom) — one tap starts; a
  live ticking timer; one tap ends; a history list with an edit sheet (editable timestamps,
  protocol, notes, delete). Presets are labels only — nothing enforces a duration. No streaks, no
  badges, no "zones."
- **Water (FR-7):** `water_entries` append rows (date, ml, createdAt). The dashboard card:
  quick-add presets 250/500/750 ml, a daily goal bar (settings-level goal, default 2,500 ml,
  editable inline), today's glasses as removable chips, a 7-day per-day sparkline. A repeat log
  appends honestly — never an upsert.
- **MCP tools:** `log_water` (ml) and `log_fast` (start/end) over the same services tRPC calls.
  The instructions block teaches the retry semantics honestly: `log_water` is NOT retry-safe (a
  repeat adds another glass); `log_fast` start is idempotent per open fast; `log_fast` end closes
  the open fast and errors honestly when none is open. Both instruction variants stay under the
  2,000-char budget, pinned by test.
- **Weekly roll-ups (the P2 deferral):** `get_weekly_summary` and the Check-in view gain the
  water average vs goal (7-day, unlogged days zero) and the week's fasting windows with
  minutes-in-window clamped at the edges (an open fast clamps at now). `get_day_status` carries
  the day's water against the goal and the open fast with elapsed minutes.
- **Coverage view (§2.6):** a shipped FDA Daily Values reference table (25 nutrients + protein —
  goals vs limits) in `packages/shared`, with pure coverage math over log-time snapshots. The
  diary's panel toggles day / 7-day-average. Honesty preserved: label-tier foods contribute only
  their carried fields; an uncarried nutrient reads "not tracked," never a fake 0%; the view
  reports how many reference nutrients the logged foods actually carried. Informational only —
  no MCP tool, the engine never sees it.
- **Export/import (NFR-4):** a full JSON export — every table, raw rows in FK-safe order — and an
  import that validates the envelope and replace-all restores into a fresh DB inside one
  transaction with a foreign-key integrity check and rollback. **Photos ship metadata only**:
  bare filenames re-validated at export time (the fence), never bytes; the backup story stays
  "copy the data dir." The web Data page (nav's seventh entry) downloads the export and restores
  one with a two-step confirm.
- **Surface fences widened honestly:** the base MCP surface becomes 18 tools (20 with the
  config-gated bridge — never 19, never photos); `verify-mcp.sh` exercises `log_water`'s honest
  double-log and the full `log_fast` round-trip live.

## Impact

- **Specs:** three new capabilities (`small-trackers`, `micronutrient-coverage`,
  `data-ownership`); MODIFIED deltas to `mcp-coach-surface` (18-tool base surface, the
  instructions' tracker semantics, day status's water/fast blocks, the summary's roll-ups) and to
  `mealforge-bridge` (the config-gate counts 18 base / 20 with the bridge).
- **Code:** migration 0007 (`fasts`, `water_entries`, `user_version` 7, one-open partial unique);
  shared schemas (trackers, data envelope, water goal setting) + the Daily Values table; apps/api
  `features/trackers/`, `features/coverage/`, `features/data/` + the two MCP tools + weekly/day
  status assembly; apps/web the WaterCard/FastCard, CoveragePanel, the Check-in roll-ups, the
  Data page; `verify-mcp.sh` and the synthetic-week seed extended.
- **Out of scope (post-v1 roadmap):** camera/barcode scanning, the LP3 app, auto-pilot,
  multi-profile, bulk DB import, GitHub publishing, streak/gamification anything.

## Verification stance

The AC's math is executable: the roll-ups hand-checked in `trackers.test.ts` (water 4,500/7 =
642.86 ml/day; a 16 h fast inside the window + a straddling fast = 600 minutes-in-window), the
coverage percentages hand-checked against the shipped table in `coverage.test.ts` (protein 50 g =
100%, calcium 310 mg = 23.85%, iron 3.6 mg = 20%), and the round-trip proven strongest-possible
in `data.test.ts` — re-exporting the restored DB matches table-for-table, with the photo-bytes
fence scanned on the serialized envelope. The MCP halves run over the wire in `mcp.test.ts` and
live in `verify-mcp.sh`; the UI halves are driven in the browser against a seeded scratch DB.
Gates: `pnpm test` + `pnpm lint` (no cache), build, `verify-mcp.sh` (18-tool surface), openspec
strict — all green, tree clean, no stray servers.

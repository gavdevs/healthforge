# Tasks: add-p6-small-trackers

P6 — verified by execution against the board card's six acceptance criteria; each box records
the check that ran. AC numbers refer to the card `t_e8ee950c`.

## 1. OpenSpec housekeeping

- [x] Archive `add-p5-mealforge-bridge` (spec promotion: mealforge-bridge created with 9
      requirements — its Purpose written in full after the archive, validation green)
- [x] Create the `add-p6-small-trackers` change (proposal, design, 3 new capabilities + 2
      MODIFIED deltas) — `openspec validate --all --strict` green

## 2. Shared schemas + reference table (packages/shared)

- [x] `schemas/trackers.ts`: fast protocol presets (16-8/18-6/20-4/circadian/36h/custom),
      naked-local ISO schema, start/end/update fast inputs, water log + views, the week roll-up
      shapes; `schemas/settings.ts` gains the water goal (default 2,500 ml)
- [x] `utils/dates.ts`: `localIsoToMs` (naked = server-local, Z/±HH:MM honored) +
      `dateKeyToLocalMs` (server-local midnight — the fast window bounds)
- [x] `utils/dailyValues.ts`: the shipped FDA Daily Values table (goals vs limits, core aliases
      for protein/fiber/sodium) + pure `computeCoverage` with per-nutrient `carried` flags
- [x] `schemas/data.ts`: the export envelope (format + version, all 16 tables required, raw-row
      shape)

## 3. Schema + migration (apps/api)

- [x] Migration 0007: `fasts` (one-open partial unique — the plans' pattern) +
      `water_entries` (pure append log); `PRAGMA user_version = 7`; drizzle journal entry added
- [x] Migration test: 8 migrations, marker 7, both tables named, the one-open unique proven at
      the raw-SQL level (a second open fast throws; repeat water rows append)

## 4. Trackers + coverage + data features (apps/api)

- [x] `features/trackers/`: water (log/day/history zero-filled/goal from settings/delete) +
      fasting (idempotent start, end, editable-timestamp update with the one-open pre-check,
      list newest-first, delete) + the day-status blocks + both week roll-ups — hand-checked in
      `trackers.test.ts` (4,500/7 avg; 480+120 minutes-in-window with a straddling fast; honest
      refusals for future starts, end-before-start, re-open while open)
- [x] `features/coverage/`: day + 7-day-average views from log-time snapshots, carried-count
      honesty — hand-checked in `coverage.test.ts` (protein 50 g = 100%, calcium 310 mg =
      23.85%, iron 3.6 mg = 20%, uncarried potassium reads "not tracked", carriedCount 6)
- [x] `features/data/`: export (raw rows, FK-safe order, the photo filename fence at export
      time) + import (envelope validation, replace-all in one transaction, reverse-order
      deletes, foreign_key_check, rollback) — `data.test.ts` proves the round-trip
      table-for-table, the metadata-only photo fence on the serialized envelope, and the
      failed-import rollback
- [x] tRPC routers `trackers` + `coverage` + `data` registered; `weeklySummary` gains the
      water/fasting blocks (assembly only — the engine never sees them) and `dayStatus` gains
      the water/open-fast state

## 5. MCP surface (apps/api)

- [x] `log_water` + `log_fast` on the base surface (18 tools; 20 with the config-gated bridge)
      wrapping the same services; version 0.6.0, phase "P6 trackers"
- [x] Instructions block: both variants re-balanced under the 2,000-char budget (base 1,594 /
      bridge 1,981) teaching log_water's honest double-log, log_fast's idempotent start and
      honest end; mcp.test.ts pins the new lines + the budget, and the Sunday-loop test rides
      unchanged
- [x] mcp.test.ts: 18-tool pin, log_water 500 ml + repeat double-log + day-status water,
      log_fast round-trip (start → idempotent repeat → day-status open fast → end → duration →
      honest double-end error)

## 6. The web (apps/web)

- [x] `lib/trackers.ts` pure display helpers (ticking clock, durations, datetime-local values) + unit tests — the suite's honest extension (18 web tests, was 14)
- [x] WaterCard on the dashboard: one-tap presets, goal bar, per-glass chips with delete, inline
      goal edit, 7-day sparkline; FastCard: preset chips (one tap starts), live timer, one-tap
      end, history with the editable-timestamp sheet
- [x] CoveragePanel on the diary (day / 7-day-average toggle, carried-count headline,
      "not tracked" honesty, limits marked); Check-in gains the water + fasting roll-up sections
- [x] The Data page (nav's seventh entry): export download, staged import with full client-side
      envelope validation, a two-step destructive-restore confirm, the metadata-only photo note

## 7. Fences + gates

- [x] `scripts/verify-mcp.sh`: the fence widened honestly — 18 without the bridge, 20 with both
      bridge tools, never 19, photo fence intact; live exercises for log_water (500 ml + the
      honest double-log + day-status water) and log_fast (idempotent start → day-status open
      fast → end → honest double-end), and the summary's roll-up presence
- [x] `pnpm test` no-cache green (shared 76 / api 104 passed + 2 live-skipped / web 18); build
      clean (routeTree regenerated for the Data route); `pnpm lint` exit 0 at exactly the 70
      pre-existing warnings with zero from the new files; openspec strict green; tree clean;
      ports freed after teardown

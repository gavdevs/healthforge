# Design: add-p6-small-trackers

## Context

P6 is deliberately the smallest phase in the plan (spec §2.9: "week-sized features, not
month-sized ones"). The design constraint is not how to build these — it is how to keep them
small while wiring them into the app's existing honesty conventions: one implementation behind
two surfaces, partial-unique "one active" indexes, log-time snapshots, honest retry semantics
taught in the instructions block, and fences that fail loudly.

## Goals & Non-Goals

- **Goals:** FR-6/FR-7 as dashboard cards + MCP tools; the §2.6 coverage view; NFR-4
  export/import; the P2-deferred water/fasting roll-ups; the widened 18/20 tool fence.
- **Non-Goals:** streaks, badges, fasting-zone screens, reminders, any gamification; barcode
  camera scanning; a bulk DB import (NFR-4 is a JSON restore, not an import pipeline); MCP
  export/import tools (the owner's file, not a chat payload); coverage as plan-driving
  (informational only).

## Decisions

### D1 — One open fast, enforced by the database

`fasts_one_open` is a partial unique index on `profile_id WHERE ended_at IS NULL` — the same
mealforge one-active pattern the plans use. `startFast` is idempotent (returns the running fast
unchanged) rather than erroring, because §6 asked for exactly that; the service still pre-checks
re-opens so the owner gets a sentence instead of a raw constraint error. Presets are labels:
nothing computes zones or nags when a 16:8 "should" have ended.

### D2 — Water never upserts

`water_entries` is a pure append log with no unique; the daily total is derived (SUM), never
stored as truth. A repeat log is honest by construction — the instructions block says so in as
many words. The one forgiving affordance is a per-glass delete (a mis-tap should not live
forever); the day-level history derives over the trailing window with zero-fills.

### D3 — Timestamps are epoch ms, wire format is naked-local ISO

`startedAt`/`endedAt` store timestamp ms; inputs accept the app-wide §6 convention — naked
"YYYY-MM-DDTHH:mm" is server-local wall time, Z/±HH:MM honored. Week-window bounds use
server-local midnights (`dateKeyToLocalMs`), so a fast's minutes-in-window clamp at real day
edges, and an open fast clamps at the server's now rather than the window's end.

### D4 — The reference table ships in shared, keyed to canonical micro keys

The FDA Daily Values table (21 CFR §101.9) lives in `packages/shared/utils/dailyValues.ts` with
units deliberately matching the canonical micro keys and the core columns — coverage math never
converts units. `kind: 'goal' | 'limit'` keeps sodium/saturated-fat/cholesterol honest (ceilings,
not targets). Coverage is computed from **log-time snapshots** (the snapshot rule gives §2.6's
honesty for free: a label food carries only its label fields), with a `carried` flag per nutrient
so the view says "not tracked" instead of a fake 0%, and a carried-count headline. The week view
reports an average day — amount ÷ window days, identical percentages.

### D5 — Export is raw rows; import is replace-all in one transaction

Rows pass through exactly as SQLite stores them (JSON-mode text columns included), which makes
the round-trip byte-faithful and keeps ids stable so every FK web survives. The envelope carries
`format` + `version` (a future shape change refuses old imports honestly) and requires all 16
tables present — a partial import is a refused import. Import deletes in reverse FK order and
inserts in FK order inside one better-sqlite3 transaction, then runs `PRAGMA foreign_key_check`;
any failure rolls back and the database keeps what it had. The photo fence runs **at export
time** (filenames re-validated against `SAFE_STORED_FILENAME`) and in tests (the serialized
envelope scanned for data URLs / base64 runs) — bytes cannot ride out by construction.

### D6 — The summary gains blocks, the engine stays blind

`weeklySummary` appends `water` + `fasting` blocks the same way P3 appended `workouts` — assembly
at the summary surface, while the engine's intake/weight math never sees them (adherence-neutral
by construction). `dayStatus` carries the same two states in their light form. The Check-in page
renders both blocks; the diary cards render the same numbers' daily views.

### Risks / Trade-offs

- **Replace-all import is destructive by design.** NFR-4 asks for a restore, not a merge; the
  Data page says so in bold before the confirm, and the API refuses partial envelopes.
- **The instructions budget is tight with the bridge on** (1,981 of 2,000 chars). Both variants
  are pinned by test; future additions must trim, not grow — that is the point of the budget.
- **Client-clock timers.** The live readout ticks on the browser clock; the DB stays
  server-timestamped, and every review number recomputes server-side.

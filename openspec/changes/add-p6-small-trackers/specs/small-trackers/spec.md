# small-trackers — P6 delta

## ADDED Requirements

### Requirement: Fasting is a log with a live timer

The app SHALL track fasts as rows — startedAt, endedAt (null end = the running timer), a
protocol preset, optional notes — with exactly one open fast at a time, enforced at the database
level by a partial unique index (the plans' one-active pattern). One tap starts (a preset chip:
16:8, 18:6, 20:4, circadian, 36 h, custom), one tap ends; presets are informational labels only.
Timestamps stay editable after the fact. No streaks, badges, or "zone" screens.

#### Scenario: start → live timer → end → history with duration

- **WHEN** the owner taps a preset chip and later taps end
- **THEN** the card shows a ticking timer while the fast runs, and the history lists the closed
  fast with its whole-minute duration and its start/end clocks

#### Scenario: one open fast, honestly

- **WHEN** a start arrives while a fast is already running
- **THEN** the call returns the running fast unchanged — no duplicate row, no error
- **WHEN** a closed fast is re-opened while another runs
- **THEN** the edit is refused with a clear error naming the open fast

#### Scenario: mis-logged timestamps are fixable

- **WHEN** the owner edits a fast's start or end in the history sheet
- **THEN** the change validates (an end at or before the start is refused; a future start is
  refused) and the duration recomputes

### Requirement: Water is a one-tap append log

The app SHALL log water as rows (date, ml, createdAt) — a repeat call appends a new row, never an
upsert — with quick-add presets (250/500/750 ml) on the dashboard, a daily goal bar measured
against the settings-level goal (default 2,500 ml, editable), and a per-day history over the
trailing window with unlogged days shown as zero. Deleting a single entry SHALL remove exactly
that glass.

#### Scenario: one tap adds a glass

- **WHEN** the owner taps a preset on the dashboard
- **THEN** the day's total rises in the goal bar with no further confirmation

#### Scenario: the goal follows settings

- **WHEN** the goal is changed in the water card
- **THEN** the bar re-renders against the new goal on the same day total, and the day status and
  weekly roll-up follow

### Requirement: The trackers speak both surfaces

The same service functions SHALL back the tRPC routes (water log/day/history/goal/delete, fast
start/end/list/update/delete) and the MCP tools `log_water` (ml, optional date) and `log_fast`
(start/end). `get_day_status` SHALL carry the day's water against the goal and the open fast with
elapsed minutes; `get_weekly_summary` SHALL carry the water average vs goal over the 7-day review
week and the week's fasting windows, minutes clamped at the window edges.

#### Scenario: the chat half

- **WHEN** `log_water` 500 ml is called over MCP, then called again
- **THEN** two rows exist (honestly double-logged) and `get_day_status` reports 1,000 ml for the
  day
- **WHEN** `log_fast` start is called twice
- **THEN** the second call returns the running fast unchanged, and `get_day_status` shows the
  open fast
- **WHEN** `log_fast` end arrives with no fast open
- **THEN** the call errors honestly instead of inventing one

#### Scenario: the review half, hand-checked

- **WHEN** the summary is read against a seeded week
- **THEN** the water roll-up averages per calendar day (3 logged days totalling 4,500 ml over 7
  days → 642.86 ml/day) and the fasting roll-up reports the windows overlapping the week with
  edge-clamped minutes (a 16 h fast inside the window plus a straddling fast → 600 minutes)

### Requirement: Honest retry semantics, taught

The coach instructions block SHALL state that `log_water` is NOT retry-safe (a repeat adds another
glass), that `log_fast` start is idempotent per open fast, and that `log_fast` end closes the open
fast — erroring honestly when none is open. Both instruction variants (bridge off and on) SHALL
stay under the 2,000-character budget, pinned by unit test.

#### Scenario: the block teaches the rules

- **WHEN** a client initializes on either configuration
- **THEN** the idempotency paragraph names `log_water`'s double-log and `log_fast`'s idempotent
  start / honest end, and the review paragraph names the water + fasting roll-ups

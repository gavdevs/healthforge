# Workouts — rebuild from the ground up

**Status: proposal for owner approval. Plan only — no production code, nothing merged, nothing deployed.**
Card `t_282c121d` · branch `factory/hl-workouts-rebuild` · 2026-12-13 · Inkwright (designer).

Owner's words, which are the brief:

> "I want to scratch everything we had before and build from the ground up the workouts because I just
> don't like the way it is right now."
> "I said to use the design from the front page. Full screen — there's no reason to make it partial
> width of the page."

Companion artifacts: `openspec/changes/rebuild-workouts/` (`proposal.md`, `design.md`, `tasks.md`,
three spec deltas). The card table in §10 is what the board fans out to **after** the owner approves;
no cards were created by this document.

---

## 0. The answer in one paragraph

The workout feature is rebuilt as **three screens that each ask one question** — _what am I starting_,
_what is next_, _what load and how many reps_ — rendered in the **diary's own full-width table
language** on web and on the **phone's 15.24 dp row grid**, over a **normalized
session → exercise → set → band** schema that can save a session half-finished and resume it without
creating a second copy. Everything already true stays true: the five logged sessions, the 28 band set
entries, the band force model, the 65-exercise library and the muscle taxonomy. Nothing about the
existing information architecture survives.

---

## 1. Inputs, including three that do not exist

Read: this repo at `045f33e`, `README.md`, `docs/healthforge-spec-2026-11-29.md` §2.7/§5/FR-10,
`openspec/config.yaml` (locked decisions), `openspec/specs/workout-tracking/spec.md`,
`docs/research/band-force-model.md`, `docs/exercise-library.md`,
`docs/research/harambe-catalogue.md`, `apps/web/src/target-line.css`, `apps/web/src/routes/__root.tsx`,
`apps/web/src/routes/workouts.tsx` (main, 1 893 lines),
`/home/gav/Projects/.hermes/plans/2026-12-12_234500-helios-workout-app.md`,
`docs/design/helios-web/*.html` + `pages.md`, and `docs/design/helios-lp3/*` (branch
`factory/helios-lp3-design`, commit `2a418e1` — the files are **not** on `main`; the lp3 directory
does not exist at HEAD).

**Three inputs the card asked for do not exist in the repo:** `AGENTS.md`, `STATE.md` and
`DECISIONS.md` are absent from every branch (`git log --all -- AGENTS.md STATE.md DECISIONS.md` is
empty). The substitutes used instead are `openspec/config.yaml`'s locked-decisions block,
`docs/healthforge-spec-2026-11-29.md`, and the board's own handoff comments — which is where the
measurements in §3 come from. Nothing is blocked by the gap; the three files should be created (or the
card text corrected) so the next plan does not have to rediscover this.

**Two inputs on other branches, not on `main`:** the four Helios web routes exist only on
`factory/hl-web-fullbleed` (`51a5505`, `9ca1f87`), and the LP3 mockups on `factory/helios-lp3-design`
(`2a418e1`) and the surfaces branch that carried them (`4b278b7`, `factory/hl-web-verify`). Neither is
on `main`. This plan is written against `main` + those branches as references, not as shipped code. The
Helios app repo (`/home/gav/Projects/helios`) is a README and nothing else.

**One input that is a trap:** five workout-related changes sit unarchived in `openspec/changes/` as
spec-only candidates, and three of them rewrite the same requirement (_Guided session logging_). They
are listed and reconciled in `openspec/changes/rebuild-workouts/proposal.md`
§"Relationship to pending, unarchived changes"; §12 makes it a risk with an owner (card W13).

---

## 2. What is replaced, and what is kept

### Kept — non-negotiable

| Kept                                                                                                                        | Where it lives now                                              | What the rebuild does with it                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| The owner's logged history: **5 session logs, 28 band set entries**, equipment ids already remapped to the restored bands   | `workout_logs.exercises` JSON                                   | Migrated row-for-row into the new tables; `workout_logs` is **never dropped, never rewritten** (§8.5)                |
| **Band force model v2** (neo-Hookean, published-ladder calibration, `neo_hookean_v1`)                                       | `docs/research/band-force-model.md`; owned by card `t_730b7505` | Consumed as a dependency. The rebuild stores the _resolved_ interval; it never re-derives `C`, never invents a curve |
| **Exercise library: 65 rows** (14 starter from migration `0004` + 51 Harambe movements) with authored steps/cues/demo links | `exercises` + `apps/api/src/db/seeds/exercise-guides.ts`        | Unchanged. The rebuild only reads it                                                                                 |
| **Muscle taxonomy**: 14 fine tags → 6 families, legacy-nine collapse with shares                                            | `packages/shared/src/utils/muscleTaxonomy.ts`, migration `0012` | Unchanged                                                                                                            |
| Band equipment rows (identity, printed rating, lengths, `kind`)                                                             | `equipment`, migration `0008`                                   | Read; the force columns coming from `t_730b7505` are read, not duplicated                                            |
| Plan lifecycle (one active plan, archive-on-push, `dayOffset` grid)                                                         | `workout_plans`, MCP `push_workout_plan`                        | Unchanged. Today/Coach keep consuming it                                                                             |
| Units rule: imperial on screen (lb, lbf, in), canonical storage (kg, N, mm), `J` for work                                   | `packages/shared/src/utils/units.ts`                            | Unchanged, and now enforced on every new surface (§9.3)                                                              |

### Replaced — everything else

| Replaced                                                                                                                                  | Why                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The workout **information architecture** (one long `/workouts` page that is week table + logger + history + library + equipment + charts) | It asks every question at once. §5                                                                  |
| **Session/set capture** (per-exercise stack, blank rows dropped on save, re-logging replaces the row)                                     | A half-finished session has nowhere to live, so it cannot be resumed and partial work is lost. §8.4 |
| **Today / Exercise / Equipment / History** web surfaces                                                                                   | All four inherit the 672 px column, 9.6–12 px type and prose rows. §3                               |
| **The Helios phone screens** (Today / Session / Set setup / History as drawn)                                                             | Redrawn on the row spec in §7; the _geometry_ is kept, the IA and copy are rebuilt                  |
| The guided-log "set-group" concept and its copy                                                                                           | A set group is a spreadsheet cell, not a decision                                                   |

Approved mockups (`docs/design/helios-web`, `docs/design/helios-lp3`) stay in the repo as the visual
reference. Five of their decisions are superseded here and are listed in OpenSpec
`design.md` §"Superseded mockup decisions" — width cap, session-in-place, charts on Today, "missed"
wording, History-as-anchor-only.

---

## 3. Why the current one fails — measured, not argued

All counts below are reproducible with Appendix A. "On record" means the number was already written
into a board handoff or a commit message; "measured now" means this card counted it at `045f33e`.

| #   | Failure                                                              | The number                                                                                                                                                                                                                                           | Source                                                                                                                                                                    |
| --- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Width.** `/workouts` renders inside the phone column, not the page | Shell caps it at **672 px** (`max-w-2xl` = 42 rem, `apps/web/src/routes/__root.tsx:138`). At a 1440 viewport that is **47.2 %** of the 1 425 px `main` box. The diary next door puts **1 309.8 px** of content between its gutters — **1.95×** wider | On record, card `t_62fe06f5`: _"the shell capped these pages at 672px (max-w-2xl)"_; commit `9ca1f87`: the width _"is the reason the owner saw 'no change' on /workouts"_ |
| 2   | **Type the owner will not read**                                     | 7 text sizes, 93 uses; **77 of them at ≤ 12 px** (2 at 0.55 rem = 8.8 px, 27 at 0.65 rem = 10.4 px, 25 at 0.6 rem = 9.6 px, 23 at `text-xs` = 12 px). Diary body is **15 px**                                                                        | Measured now, `workouts.tsx`                                                                                                                                              |
| 3   | **Prose rows.** Sentences where a row should be                      | 55 JSX text nodes carrying **204 words** of standing copy; **10 nodes longer than 8 words**, longest **14**; 146 UI string literals                                                                                                                  | Measured now                                                                                                                                                              |
| 4   | **No iconography**                                                   | **0** `<svg>` and **0** icon components in 1 893 lines. The nav bar and mast have 7 icons; the work surface has none                                                                                                                                 | Measured now                                                                                                                                                              |
| 5   | **Inconsistent spacing**                                             | **40 distinct** spacing tokens over 200 uses — one every 9.5 source lines — plus 4 border tokens over 87 uses, with no scale                                                                                                                         | Measured now                                                                                                                                                              |
| 6   | **Verdicts instead of facts**                                        | A planned day with nothing recorded renders an amber **"missed"** chip. The approved rule is the opposite: _"a planned day with nothing recorded shows '—' … a gap in the log, not a verdict"_                                                       | Measured now + `docs/design/helios-web/pages.md`                                                                                                                          |
| 7   | **Durations are a blank input**                                      | `durationMin` is a free-text field the owner must fill in; there is no elapsed clock and no rest timer anywhere in the route                                                                                                                         | Measured now                                                                                                                                                              |
| 8   | **A partial session cannot exist**                                   | Spec: _"partial sets are honest … that set is not stored"_, and _"re-logging replaces the row"_. Close the tab and the session is gone or whole — nothing in between                                                                                 | `openspec/specs/workout-tracking/spec.md:47–50`                                                                                                                           |
| 9   | **Everything on one screen**                                         | 12 buttons and 18 inputs on a single page, 1 893 lines in one route file                                                                                                                                                                             | Measured now                                                                                                                                                              |

That is the case. None of it is a taste argument: the page is 47 % of the width of the page it sits in,
its smallest type is 8.8 px against the app's own 15 px body, and a session has no state to resume.

---

## 4. The design language: the front page, at its own width

The owner's "design from the front page" is the diary shell — `apps/web/src/target-line.css`, the
`/diary` route. The rebuild does not invent a second language; it extends that one to `/workouts*`.

### 4.1 Width and shell

| Property         | Value                                                                   | Note                                                                                               |
| ---------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Shell            | `.target-line-shell` on `/workouts*`, mast + nav identical to `/diary`  | Replaces the `dashboard = routeId === '/diary'` boolean with a shell list (`/diary`, `/workouts*`) |
| Container        | `max-width: 1512px`, `padding-inline: clamp(16px, 4vw, 64px)`           | The diary's own numbers, unchanged                                                                 |
| Measured at 1440 | gutters **57.6 px** (4 vw), content **1 309.8 px** = 91.9 % of viewport | vs 672 px today                                                                                    |
| Measured at 390  | gutter **16 px**, content **358 px**, `scrollWidth === clientWidth`     | no horizontal scrollbar at either width                                                            |
| Corners          | `var(--radius-ui)` = **0px**                                            | repo gate `scripts/check-web-corners.mjs`                                                          |
| Rule             | 1 px `--line`; the only separator. No cards, no shadows, no gradients   |                                                                                                    |
| Numerals         | `font-variant-numeric: tabular-nums` everywhere                         | counting timer and rep values never shift                                                          |

_Escape hatch, stated once:_ if the owner wants the 1512 px cap gone entirely, it is one declaration on
`.tl-work`; default is to mirror the diary exactly, because "use the design from the front page" is a
consistency request, not a max-width request.

### 4.2 Tokens — the whole scale, nothing else

| Kind        | Allowed values                                                                                                                                                     | Replaces           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| Type        | **11 / 13 / 15 / 19 / 24 / clamp(34, 4vw, 56)** px                                                                                                                 | 7 arbitrary sizes  |
| Type use    | 11 = uppercase column heads only (**never** running text); 13 = secondary/meta; 15 = body and row labels; 19 = row lead and door labels; 24 = section h2; h1 clamp | —                  |
| Spacing     | **4 / 8 / 12 / 16 / 24 / 32 / 48** px                                                                                                                              | 40 distinct tokens |
| Rule weight | 1 px                                                                                                                                                               | 4 border tokens    |
| Row height  | **46 px** desktop, **52 px** at ≤ 640 px                                                                                                                           | ad-hoc paddings    |
| Icon        | 20×20, `viewBox 24`, `stroke-width 1.8`, `currentColor`, `aria-hidden` — the nav's own weight                                                                      | 0 icons            |
| Focus       | 2 px `--pulse-deep`, offset 2 px                                                                                                                                   | inherited          |

A card that adds a value outside these tables is a design bug, and the check is mechanical (§9.4).
Token names live in `apps/web/src/tl-work.css` with a `tl-` prefix; the diary's global classes are not
renamed.

### 4.3 Row anatomy

One row shape, everywhere:

```
[icon 20] [label 15px ................] [meta 13px soft] [value 15px tabular, right] [chevron?]
```

Rules: the icon is never the only channel (label always present); the value is right-aligned and
tabular; a row navigates **only** if it ends in a chevron; nothing wraps past two lines at any width;
row copy ≤ 10 words (§9.2).

---

## 5. Information architecture

One decision per screen. Today has three doors and nothing else competing with them.

| Screen        | Route                                  | The one decision            | Content, in order                                                                                                                                                     |
| ------------- | -------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Today**     | `/workouts`                            | _What am I starting?_       | lapse line (only when lapsed) → resume row **instead of** the three doors while a session is open → three doors → week strip → if–then row → History / Equipment rows |
| **Session**   | `/workouts/session/$ref`               | _What is next?_             | title + elapsed + honest time left → rest block (only while resting) → exercise rows with set rows, current set marked NEXT → session close                           |
| **Set**       | `/workouts/session/$ref/set/$position` | _What load, how many reps?_ | load kind → band stack / mass → ROM → reps → RIR → estimate line → pinned Save                                                                                        |
| **History**   | `/workouts/history`                    | _What did I do?_            | filter chips → session rows (expandable receipt) → effort calibration table                                                                                           |
| **Exercise**  | `/workouts/exercise/$exerciseId`       | _How do I do this?_         | steps → cues → safety line → last 5 → one chart at a time → demo                                                                                                      |
| **Equipment** | `/workouts/equipment`                  | _What do I own?_            | one row per item → add/correct form                                                                                                                                   |

Six addresses, no new top-level nav entry (the seven-tab masthead is unchanged; Workouts stays active).
Two of the six are new: the session and the set are **own routes**, not regions of `/workouts`, because
a half-finished session needs an address the phone, a reload and Coach can all return to. That is a
deliberate break from the approved mockups (which kept the session in place) and the single most
important IA change in this rebuild.

### 5.1 Today, drawn

```
Workouts                                             Sun 13 Dec
Last trained 9 days ago · Wed 2 Dec · one set counts as a session

◉  01  One set                                3 min      last: White · 17 reps   ›
⬒  02  Upper A                                42 min     6 exercises · est.       ›
＋ 03  Upper A + finisher                     52 min     +2 sets core             ›

Mon Tue Wed Thu Fri Sat Sun
 ●   —   ●   —   —   ○   —          today ○ · a gap is a gap, not a debt

→  If Sunday morning → Upper A                                        Change ›

◷  History                                                         12 sessions  ›
⚙  Equipment                                                    5 bands · 3 plates  ›
```

- **Doors.** Exactly three, always in that order, smallest first, equal typographic weight; only the
  first is a filled element. Durations are honest (§5.3).
- **An open session removes the doors.** If a session is `active` or `paused`, Today shows one row —
  `Resume · Upper A · 22 min in · set 3 of 18` — and `Discard` behind a confirm. One decision means one
  decision: you cannot start a second session while one is open.
- **No charts.** The band-work trend and the week bars move to History. Today is a chooser.
- **Week strip.** Seven 46 px cells, state by mark only (● recorded, ○ today, — nothing), no colour
  meaning alone, never the word "missed".

### 5.2 Session, drawn

```
‹ Today                        Upper A                    22:41 · est. 18 min left
────────────────────────────────────────────────────────────────────────────────
Rest 1:12 · next: set 3, 8 reps                           −15 s   +15 s   skip
────────────────────────────────────────────────────────────────────────────────
Z Press                                          3 × 8 · White single
  1  8 reps · White single · 2 RIR · est. 21–35 lbf · 208 J                       ✓
  2  8 reps · White single · 1 RIR · est. 21–35 lbf · 208 J                       ✓
  3  NEXT                                                                    Log ›
Floor Press                                      3 × 12
  1  — not logged
```

- Elapsed is a real clock; "left" is the median duration of this title in this profile's own logs, and
  reads `est.` until there are three.
- The rest block appears only while resting, is the only amber element on the screen, and names the
  next set rather than counting abstractly.
- A saved set is marked `✓` only after the server confirms. Before that it reads `kept here` (amber,
  same row). A failed save is red on the row itself — never a toast, never silent.
- One primary action per screen: the row that says NEXT.

### 5.3 Set capture, drawn

```
‹ Upper A · set 3                                Z Press · target 8 reps

Load            [ Bands ]  Mass
Bands           White ✓ single │ doubled      Yellow  single │ doubled
                longways ▾   bar ▾   spacers − 0 +      platform: plate ▾
Range of motion   − 12 in +                  304 mm stored
Reps              − 8 +
Reserve (RIR)     − 2 +                      0 is failure
Tempo ›                                        (collapsed: down / pause / up)
────────────────────────────────────────────────────────────────────────────────
est. 21–35 lbf · 208 J
                                                    [ Save set ]
```

- **Load kind first**, because it changes everything below it; a set is one kind of load and the UI
  never lets both be filled.
- Only owned bands are offered. A band that is in the stack gets its own inline `single │ doubled` and
  its own routing — never inherited from another band or the previous set.
- Est line has three states, all honest: `est. 21–35 lbf · 208 J`; `no estimate — ROM missing`;
  `no estimate — band spec missing`. There is no fourth state that shows a number without a basis.
- Tempo is collapsed: it exists in the model, it is not a decision on a normal set.

### 5.4 Honest durations — the rule

A duration is printed only if it can be defended:

1. **Measured** (`n ≥ 3` sessions of that title): median of the last 10, `42 min`.
2. **Estimated** (`n < 3`): set count × 2.5 min, rounded to 5, prefixed `est.`.
3. **Unknown** (no plan, no history): the row says `—` and the door still opens.

Never a bare number with no basis, and never a countdown that ends in "you are behind".

---

## 6. Screen states (the part that usually gets skipped)

Every screen ships all five. Empty never means a zero, and error never means a toast.

| Screen    | Loading                                           | Empty                                                            | Partial                                                                                  | Offline / stale                                                | Error                                  |
| --------- | ------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------- |
| Today     | 3 skeleton door rows at final height (no spinner) | `No plan yet — log one set and the week starts here` + door 01   | resume row replaces doors                                                                | last week strip + `showing 18:04 · sets stay here` status line | one row `Couldn't load today · Retry`  |
| Session   | header + 3 skeleton set rows                      | `Nothing logged yet` + first set row                             | rows as saved, NEXT marked, `kept here` on unsent                                        | `offline · 2 sets kept here`, all rows readable                | red row `not saved · retry` on the row |
| Set       | form with last-used values                        | n/a (always has a target)                                        | `Save` blocked only while the load is incomplete (bands chosen but no band in the stack) | `unsent` label on Save, form stays                             | inline field error, never a modal      |
| History   | 5 skeleton session rows                           | `No sessions yet — history starts with one set`                  | session rows with `unfinished` tag, no work total                                        | `read is 3 h old` in secondary                                 | `Couldn't load history · Retry`        |
| Exercise  | title + 5 skeleton lines                          | `Never logged — no performances yet` (steps and cues still show) | n/a                                                                                      | cached copy, age shown                                         | `Couldn't load this movement · Retry`  |
| Equipment | 3 skeleton rows                                   | `No equipment yet` + `Add a band`                                | `not rated` / `— not entered` per field                                                  | cached, age shown                                              | inline form error                      |

Rules that hold on all six: no spinner anywhere (skeleton rows at the final height); `—` for missing,
never `0`; the page keeps its shape when offline; a stale read states its age; every error names the
retry.

---

## 7. Phone: the Helios row spec

The phone is not a responsive web page. It is a 411 × 472 dp pane driven by a wheel. The geometry below
is measured from the device dumps and re-asserted by the approved LP3 mockups
(`docs/design/helios-lp3/README.md`); the rebuild keeps the geometry and replaces the IA and copy.

| Thing       | Value                                                                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frame       | 1080 × 1240 px = **411.4 × 472.4 dp** @ 420 dpi                                                                                                       |
| Grid unit   | **1 u = 40 px = 15.24 dp** (screenWidthDp / 27); 27 columns                                                                                           |
| Bars        | top **3 u**, bottom **4 u**, status line **2 u** (outside the scroll pane)                                                                            |
| Pane        | remainder; one scrollable element per screen; inset **1 u** each side                                                                                 |
| Row heights | single line **2 u (80 px / 30.5 dp)**, two-line **3 u (120 px / 45.7 dp)**, commit/primary **4 u (160 px / 61 dp)**. Every vertical step is a whole u |
| Type        | 19 dp values/meta · 18 dp sub-lines · 24 dp row labels · 28 dp the three doors · 40 dp the one big number                                             |
| Colour      | three values only: `#000`, `#FFF`, `#BBB`                                                                                                             |
| Separator   | one 1 dp rule; selection = filled mark or white underline; no cards, boxes, shadows, radii                                                            |
| Wheel       | one notch = **150 px ≈ 1.25 rows**; the only input already implemented                                                                                |

**The ROW-SPEC rules** (this is the discipline the build cards are held to):

1. A row is one fact: **label left, value right**, both on one line; a second line is 18 dp `#BBB` and
   is metadata, never a sentence.
2. A row is tappable only if it carries a `›` or an underlined option cell. No hidden interactions.
3. Every vertical position is a multiple of 1 u; the status line is pinned outside the pane.
4. The one primary action is a 4 u rule + white uppercase label, not a boxed button.
5. Selection is a filled mark, never colour alone (the screen is monochrome).
6. The phone never claims `saved` before the server confirms — the word is `kept here` / `unsent`.
7. **Every action has a touch path.** Wheel _press_ and _hold_ are not implemented in the SDK
   (`ui.kt` claims 317/318 and camera 27/80 only), so no screen may require them.
8. No video, ever: steps + cues + a `Watch on web` row that names the route.

Screens: Today (three doors), Session (rows + rest), Set (the same fields as web, in phone order),
History (last time + effort line). Same six addresses map to the same data; the phone simply never
renders two of them (Exercise, Equipment) — those are two-handed jobs and live on the web.

---

## 8. Data model

### 8.1 Shape

```
workout_sessions ──< workout_session_exercises ──< workout_sets ──< workout_set_bands
        │
        └── plan_id → workout_plans (unchanged)     equipment_id → equipment (unchanged)
```

A session is the unit that can be **open**, the exercise is a slot, the set is the row the owner
touches, and the bands are the load. `workout_logs` stays as the migrated archive (§8.5).

### 8.2 Tables

```sql
CREATE TABLE workout_sessions (
  id                integer PRIMARY KEY AUTOINCREMENT,
  profile_id        integer NOT NULL DEFAULT 1,
  ref               text    NOT NULL,          -- client-minted uuid; the resume key
  date              text    NOT NULL,          -- local date key
  plan_id           integer REFERENCES workout_plans(id),
  week_index        integer,
  session_index     integer,
  title             text    NOT NULL,          -- 'Upper A' | 'One set'
  status            text    NOT NULL DEFAULT 'active',
                                               -- active | paused | complete | abandoned
  version           integer NOT NULL DEFAULT 0,-- CAS for status transitions
  started_at        integer, ended_at integer, duration_min real,
  felt_rpe          real,                      -- 0–10, the felt half of calibration
  notes             text,
  health_session_id integer,
  legacy_log_id     integer,                   -- the workout_logs row this came from
  created_at integer NOT NULL, updated_at integer NOT NULL
);
CREATE UNIQUE INDEX workout_sessions_ref  ON workout_sessions(ref);
CREATE UNIQUE INDEX workout_sessions_slot ON workout_sessions(plan_id, week_index, session_index)
  WHERE plan_id IS NOT NULL AND status <> 'abandoned';

CREATE TABLE workout_session_exercises (
  id          integer PRIMARY KEY AUTOINCREMENT,
  session_id  integer NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
  position    integer NOT NULL,                -- 0-based slot
  exercise_id integer REFERENCES exercises(id),
  name        text    NOT NULL,                -- denormalised: the log must survive a library edit
  target_sets integer, target_reps text, target_load text, target_rpe real, notes text,
  UNIQUE(session_id, position)
);

CREATE TABLE workout_sets (
  id                  integer PRIMARY KEY AUTOINCREMENT,
  session_exercise_id integer NOT NULL REFERENCES workout_session_exercises(id) ON DELETE CASCADE,
  position            integer NOT NULL,        -- 0-based; stable across retries
  state               text    NOT NULL DEFAULT 'pending',   -- pending | logged | skipped
  reps                integer, kg real,        -- exactly one load kind is ever set
  rir                 real, rpe real,
  cadence_down_s real, cadence_pause_s real, cadence_up_s real,   -- all null or all recorded
  rom_mm              real,                    -- the sweep; null = basis missing
  force_lo_n real, force_hi_n real,            -- the model interval at the ROM ends
  work_j              real,                    -- reps × ∫F dλ·L0 (Simpson), from the model card
  lambda_lo real, lambda_hi real,              -- the elongation the interval was taken at
  force_method        text,                    -- 'neo_hookean_v1' | null
  force_basis         text,                    -- complete | rom_missing | spec_missing | model_missing
  computed_at         integer,
  created_at integer NOT NULL, updated_at integer NOT NULL,
  UNIQUE(session_exercise_id, position)
);

CREATE TABLE workout_set_bands (
  id           integer PRIMARY KEY AUTOINCREMENT,
  set_id       integer NOT NULL REFERENCES workout_sets(id) ON DELETE CASCADE,
  position     integer NOT NULL,
  equipment_id integer NOT NULL REFERENCES equipment(id),
  doubled      integer NOT NULL DEFAULT 0,
  orientation  text,                           -- longways | shortways | unknown | not_applicable
  attachment   text,                           -- bar | handle | plate | foot | door_anchor | other | …
  spacers      integer,                        -- 0–8
  UNIQUE(set_id, equipment_id)                 -- two of the same band = doubled, not a second row
);
```

`force_basis` exists so that "no estimate" is never silent: every set that has bands says _why_ it has
no number. `force_method` versions the model, so a future measured curve can coexist (the model card's
own rule).

### 8.3 Invariants (service-enforced, each with a test)

1. A set is one kind of load: positive mass **or** a band stack, never both. A bodyweight set records
   `kg = 0`, and zero is never presented as a measured load.
2. `state = 'logged'` requires a reps value (`0` is a legal recorded attempt); `pending` carries no
   actuals; `skipped` keeps the row for the receipt and contributes nothing to totals.
3. Bands + `rom_mm` null → `force_lo_n/force_hi_n/work_j` null, `force_basis = 'rom_missing'`. A missing
   basis is a null, never a zero.
4. An equipment row appears once per set; the second one is `doubled = 1`.
5. `workout_session_exercises.name` is denormalised on purpose: renaming a library row must not rewrite
   history.
6. A logged set is corrected by update, never deleted; positions are stable.

### 8.4 Partial sessions, resume, and no duplication

| Mechanism        | Rule                                                                                                                                                                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session identity | The client mints `ref` (uuid v4) when the session opens; `PUT /workouts.sessions{ref}` is an idempotent upsert. Reopening the same ref never creates a second session                                                                                |
| Set writes       | `PUT /workouts.sessions/{ref}/exercises/{i}/sets/{j}` — upsert keyed by `(session_exercise_id, position)`. A retry of the same write is a no-op, an edit is an update                                                                                |
| Status           | `active → paused` (Not today) → `active` (Resume) → `complete` (Finish) or `abandoned` (Discard, confirmed). Only `complete` counts toward completion and totals; `active`/`paused` show on Today as the resume row and in History tagged unfinished |
| CAS              | Status transitions carry `version`; a stale write gets a 409 and the UI re-reads instead of overwriting. Abandoning a session frees the plan slot (the partial index excludes `abandoned`)                                                           |
| Offline          | The phone writes the draft to its own store on every set, marks `kept here`, and retries in order. Nothing is marked `saved` before the server confirms                                                                                              |
| Migration        | `legacy_log_id` links a migrated session to its `workout_logs` row so the mapping is auditable both ways                                                                                                                                             |

### 8.5 Migrating the 5 logs and 28 band sets

`0016_workout_sessions.sql` (number = next free at dispatch; it must be created **after** the band-force
migration from `t_730b7505` lands so the two do not race) creates the four tables. A module
`apps/api/src/db/migrate-workout-logs.ts` then backfills, idempotently:

- one `workout_sessions` row per `workout_logs` row: `status = 'complete'`, `ref = 'legacy:<id>'`,
  `legacy_log_id = id`, date/title/duration/notes/plan triple copied verbatim;
- one `workout_session_exercises` row per JSON exercise (`position` = array index, name + exerciseId
  as stored);
- one `workout_sets` row per JSON set (`position` = stored `setIndex` when present, else array index),
  carrying reps/kg/rpe/rir/cadence/rom;
- one `workout_set_bands` row per stack entry, preserving order, `doubled`, orientation, attachment,
  spacers, and the equipment id **as remapped** — the remapped ids are the truth, not the band name;
- the force interval recomputed from the current model for sets that have a ROM and a full spec;
  otherwise `force_basis` names the missing piece.

**`workout_logs` is never altered or dropped.** No `UPDATE`, no `DROP`, no rename. The new tables are
additive; rolling back means deleting the new rows.

**Proof it did not lose anything** (the acceptance gate for that card): run against a **copy** of the
live database, then assert

1. sessions = **5**;
2. set rows whose set has ≥ 1 band = **28**;
3. total set rows = the number of set objects in the old JSON, and total band rows = the number of
   stack entries;
4. a per-set digest `(date, title, exercise name, position, reps, kg, rir, romMm, sorted band tuple)` is
   **identical** before and after;
5. re-running the migration changes nothing (idempotent).

The copy stays on the owner's machine. No owner row is pasted into any document, ticket or model.

### 8.6 Writes that disappear

| Old path                                       | New path                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| `workouts.logSession` (replace whole JSON row) | `sessions.open/upsert`, `sets.upsert`, `sessions.close` — no whole-row replace anywhere |
| `workouts.logReps` (reps patch)                | `sets.upsert` on one position (the same CAS)                                            |
| History read from JSON                         | History read from the tables, with a `legacy` flag for migrated rows                    |

MCP keeps `log_workout` as the _bulk_ path (Coach logging a whole session in one call), but it now
writes the same tables through the same service, with `dry_run` and `confirm` unchanged.

---

## 9. Copy, states, accessibility, and the mechanical gates

### 9.1 Voice

Facts, not encouragement. No exclamation marks. No "great job", no "you're behind", no "missed", no
"streak". Every number carries its unit and, when it is a model output, the word `est.`. A gap is
"a gap is a gap, not a debt".

### 9.2 Copy budget (a test, not a style note)

- A row's copy ≤ **10 words**.
- A page-level statement (lapse line, empty state) ≤ **16 words**, at most one per screen.
- A row's rendered string ≤ **60 characters**; page-level statements are exempt from the character cap
  and bounded by the word cap instead.

These encode the actual failure in §3 row 3, and they are cheap to enforce: the copy lives in
`apps/web/src/features/workouts/copy.ts` and one test walks it.

### 9.3 Units

Imperial is primary on every surface: `lb`, `lbf`, `in`, and `J` for work (there is no imperial unit for
work, so it is labelled `est. … J`). Millimetres and newtons appear **only** as a secondary note
(`304 mm stored`) and in the Equipment explainer. `kg` never appears as a primary value while display
is US.

### 9.4 Mechanical gates

| Gate                                                     | What it proves                                                                                                                                                                                |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node scripts/check-workout-tokens.mjs` (new, ~60 lines) | every spacing/type/radius/row-height class in `apps/web/src/features/workouts/**` and `tl-work.css` is in the token table of §4.2; no inline `border-radius`; no `text-[…]` outside the scale |
| `node scripts/check-web-corners.mjs`                     | 0 px corners preserved                                                                                                                                                                        |
| `pnpm exec vitest run apps/web`                          | copy budget, row anatomy, door ordering, states, unit labels                                                                                                                                  |
| `pnpm exec vitest run apps/api`                          | §8.3 invariants + §8.5 migration digest                                                                                                                                                       |
| Chromium measurement (one script, both widths)           | content width, no horizontal overflow, row heights, touch targets ≥ 44 px at 390 px                                                                                                           |
| `npx -y @fission-ai/openspec validate --all --strict`    | this change is valid and does not break another                                                                                                                                               |

### 9.5 Accessibility

Body ink 13.7:1, secondary 5.7:1, faintest 5.1:1 on the ground and 4.8:1 on alternate rows (the
approved values). Every row is a `button`/`link` with the value in its accessible name
("Set 3, 8 reps, White single, 2 in reserve"). Focus 2 px. No meaning by colour alone — the week strip
uses marks, not just hue. Tabular numerals. `prefers-reduced-motion` removes the only transition
(rest block fade).

---

## 10. Build order — discrete cards, with dependencies

Thirteen cards (W1–W13), fan-out after approval. No card needs another design decision: the row spec,
tokens, copy, states and DDL are all in this document. Assignees are real profiles (`forge`, `designer`);
boards are `healthforge` and `helios`.

| #       | Card                                                                                                                                                                                                                   | Board       | Assignee | Depends on                                             | Done when                                                                                            |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| **W1**  | `db: session/exercise/set/band tables + migrate the 5 logs (additive, workout_logs untouched)`                                                                                                                         | healthforge | forge    | `t_730b7505` merged (soft: next free migration number) | §8.5 proofs 1–5 pass on a copy of the live DB                                                        |
| **W2**  | `api: session write path — open/upsert/close, per-set upsert, CAS, partial + resume`                                                                                                                                   | healthforge | forge    | W1                                                     | invariants §8.3 tested; a retried set write creates no second row; a paused session resumes by `ref` |
| **W3**  | `api: reads — today, session, history receipt, last performance, exercise history`                                                                                                                                     | healthforge | forge    | W1                                                     | every read returns `null`/`—` where data is missing, never 0                                         |
| **W4**  | `web: the appliance` — `/workouts*` on the diary shell, tokens, icons, copy module                                                                                                                                     | healthforge | forge    | — (design is this doc)                                 | 1 309.8 px at 1440, 358 px at 390, token gate clean, 0 px corners                                    |
| **W5**  | `web: Today — three doors, resume row, week strip, if–then, footer rows`                                                                                                                                               | healthforge | forge    | W3, W4                                                 | doors ≤ 3, order fixed, open session hides doors, no "missed" string in the bundle                   |
| **W6**  | `web: Session + Set — rows, rest timer, elapsed, load capture, honest estimate line`                                                                                                                                   | healthforge | forge    | W2, W3, W4                                             | a session survives a reload mid-way; Estimate line's three states all render; no toast               |
| **W7**  | `web: History + Exercise + Equipment`                                                                                                                                                                                  | healthforge | forge    | W3, W4                                                 | receipts match the tables; one chart mode at a time; imperial primary                                |
| **W8**  | `web: effort calibration — felt vs measured, Δ, 28-day line`                                                                                                                                                           | healthforge | forge    | W3, W7                                                 | missing = `—`; `Δ` labelled calibration; no grade, no colour by good/bad                             |
| **W9**  | `helios: Today / Session / Set / History on the ROW-SPEC`                                                                                                                                                              | helios      | forge    | W2, W3                                                 | rows on whole u, one pane, touch path for every action, `kept here` before server confirm            |
| **W10** | `mcp: log_workout + get_comparable_sets + sessions read on the new tables`                                                                                                                                             | healthforge | forge    | W2, W3                                                 | dry_run previews, confirm writes once, tool count pinned                                             |
| **W11** | `acceptance: cross-surface fixture, gates, owner review`                                                                                                                                                               | healthforge | forge    | W1–W10                                                 | one session logged on web and phone reads back identically; all gates green; owner verdict           |
| **W12** | `retire: delete the old web workouts route and the old phone guided screens`                                                                                                                                           | healthforge | forge    | W11 (never in the same card that adds the replacement) | old route and old screens gone; no read path on `workout_logs` besides the archive                   |
| **W13** | `docs: reconcile the unarchived workout changes` — archive `add-lp3-guided-workouts` and the superseded parts of `add-workout-instance-logging` / `redesign-healthforge-workflows`; point `pages.md` at the shipped IA | healthforge | designer | W11                                                    | each remaining change validates alone; no two deltas for _Guided session logging_ coexist            |

Parallel from day one: **W1** and **W4** (schema and appliance touch different trees). Then W2/W3 and
W5 fan out; W6 and W9 both need W2+W3 but not each other; W7 and W8 are last in the web lane; W11 is
the only card that may declare `done` for the rebuild.

What is deliberately **not** a card: any change to the band force model (owned by `t_730b7505`), any
change to the exercise library content, any new chart on `/progress` (blocked card `t_70203bfb` owns the
tonnage/e1RM move), and anything that touches deployment.

---

## 11. Non-goals

Explicit, so no card drifts into them:

- **No streaks, no day counters, no loss framing.** Nothing counts consecutive days on any surface,
  including the phone. A lapse is stated once, positively.
- **No badges, points, levels, leaderboards, personal-record boards, social feed, sharing, or comparison
  with another person.** One reward axis: the owner's own numbers.
- **No metric units as primary.** kg/N/mm never lead a value while the display setting is US.
- **No auto-adjusted loads, no auto-deloads, no recovery-gated volume that is not explicitly labelled
  and switchable.** An unexplained smaller session teaches avoidance.
- **No score for a session.** Felt and measured stay separate columns with a calibration Δ.
- **No video on the phone**, no thumbnail pipeline for it.
- **No new top-level nav entries**, no per-session _receipt_ route (a finished session expands in place
  in History; the live session route of §5 is not a history page), no eighth tab in the masthead.
- **No plan authoring in the work surface.** Coach pushes plans; the owner starts and logs sessions.
- **No deletion of history** — including the migrated rows — from any UI or MCP tool.

---

## 12. Risks and how the plan absorbs them

| Risk                                                                                                                                                         | Mitigation written into the cards                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The band-force card lands mid-rebuild and changes force numbers                                                                                              | The set stores a **snapshot + `force_method` + `force_basis`**; recompute is an explicit job, never a silent read-time calculation. W1 is sequenced after that migration exists                                                                                |
| Normalizing JSON → tables is a one-way door                                                                                                                  | `workout_logs` is untouched, `legacy_log_id` links both ways, the digest test proves equality, rollback = delete new rows. W12 (delete the old route) is a separate card after acceptance                                                                      |
| 5 logs is a thin sample for duration medians                                                                                                                 | Honest-duration rule falls back to `est.` below n = 3, and to `—` with nothing                                                                                                                                                                                 |
| The old route's tonnage/e1RM charts are still used by `/progress`                                                                                            | W12 is gated on the blocked `t_70203bfb` card; the work surface never renders a combined chart in the meantime                                                                                                                                                 |
| Copy discipline erodes after the cards land                                                                                                                  | The copy module + the ≤ 10-word test is a gate, not a guideline                                                                                                                                                                                                |
| **Three pending spec-only changes already modify `Guided session logging`** (`add-workout-instance-logging`, `redesign-healthforge-workflows`, and this one) | `openspec validate` passes for each alone and proves nothing about composition. W13 reconciles them after acceptance; no two workout-tracking deltas may be applied in the same window (OpenSpec `proposal.md` §"Relationship to pending, unarchived changes") |
| Phone wheel press is not in the SDK                                                                                                                          | ROW-SPEC rule 7: every action has a touch path; no screen depends on press/hold                                                                                                                                                                                |
| The owner approves by trust without opening the mockups (as on 2026-12-13)                                                                                   | The plan is written so approval does not require reading a picture: every screen has an ASCII layout, exact copy, and a measurable acceptance line                                                                                                             |

Open question that does **not** block: whether History keeps its own address in the nav or is reached
from the Today footer row only. Plan assumes footer row + address (already the case on
`factory/hl-web-fullbleed`); it is one line either way.

---

## 13. How this gets accepted

The rebuild is done when a single session is started on the web, half-logged, closed, resumed on the
phone, finished, and read back on both surfaces with **identical** sets — and each of the five migrated
sessions still shows the same date, title, exercises, reps, load, RIR and band stack it showed before
the rebuild.

Gates, all of them, on the acceptance card:

```
pnpm nx run-many --target=test --all --skip-nx-cache
pnpm biome check .
pnpm exec tsc -p apps/api --noEmit && pnpm exec tsc -p apps/web --noEmit
node scripts/check-workout-tokens.mjs && node scripts/check-web-corners.mjs
npx -y @fission-ai/openspec validate --all --strict
```

This document's own check, run before handoff: `npx -y @fission-ai/openspec validate rebuild-workouts
--strict` → **valid**, and `--all --strict` → **39 passed, 0 failed** (38 before this change).

---

## Appendix A — how the measurements were taken

Reproducible, no owner data:

| Number                                                                                  | Method                                                                                                                                                            |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 672 px                                                                                  | `apps/web/src/routes/__root.tsx:138` — `max-w-2xl` = 42 rem; 672 / 1 425 (main at a 1440 viewport) = 47.2 %                                                       |
| 1 309.8 px                                                                              | 1 425 − 2 × `clamp(16px, 4vw, 64px)` at 1440 = 1 425 − 2 × 57.6; `target-line.css:21,44–47`                                                                       |
| 1 893 lines, 0 svg, 12 buttons, 18 inputs, 55 text nodes, 204 words, 10 nodes > 8 words | `git show main:apps/web/src/routes/workouts.tsx` + a regex count over JSX text nodes and class tokens (throwaway script in the card's scratch dir, not committed) |
| 40 spacing tokens / 200 uses, 7 type sizes / 93 uses                                    | same scan, counting `p*/m*/gap-*/space-*` and `text-*` utilities                                                                                                  |
| 5 logs, 28 band sets                                                                    | card statement, verified by the W1 migration gate against a copy of the live DB (not by this document)                                                            |
| 65 exercises                                                                            | 14 starter (`0004_workouts.sql`) + 51 Harambe (`exercise-guides.ts`, asserted by `expect(MOVEMENTS).toHaveLength(51)`)                                            |
| Phone geometry                                                                          | `docs/design/helios-lp3/README.md` (1080×1240 = 411.4×472.4 dp @420 dpi; 1 u = 40 px)                                                                             |

## Appendix B — the icon set (closed)

`set-one` · `session` · `finisher` · `exercise` · `band` · `plate` · `rope` · `timer` · `check` ·
`alert` · `chevron` · `gear`

20×20, `viewBox 24`, `stroke-width 1.8`, `currentColor`, `aria-hidden`, one per row type. A new icon
means a new row in this table and a review, not an inline path in a component.

## Appendix C — exact copy (the strings the cards use)

| Slot              | Copy                                                                |
| ----------------- | ------------------------------------------------------------------- |
| Lapse line        | `Last trained 9 days ago · Wed 2 Dec · one set counts as a session` |
| Door 01 / 02 / 03 | `One set` · `Upper A` · `Upper A + finisher`                        |
| Door meta         | `3 min` · `42 min · 6 exercises` · `52 min · +2 sets core`          |
| Resume row        | `Resume · Upper A · 22 min in · set 3 of 18`                        |
| Week legend       | `today ○ · a gap is a gap, not a debt`                              |
| If–then           | `If Sunday morning → Upper A` + `Change`                            |
| Rest block        | `Rest 1:12 · next: set 3, 8 reps`                                   |
| Set estimate      | `est. 21–35 lbf · 208 J`                                            |
| No estimate       | `no estimate — ROM missing` · `no estimate — band spec missing`     |
| Unsaved           | `kept here` / `unsent`                                              |
| Session close     | `How hard was that? 0–10 · skip`                                    |
| History empty     | `No sessions yet — history starts with one set`                     |
| Exercise empty    | `Never logged — no performances yet`                                |
| Equipment empty   | `No equipment yet` + `Add a band`                                   |
| Effort block      | `Calibration, not a score`                                          |
| Today empty       | `No plan yet — log one set and the week starts here`                |

---

## 12. Owner iteration — 2026-12-14 (supersedes anything above that conflicts)

Three decisions from the owner while using the live surface. They are binding on every remaining card.

1. **Capture asks for too much. Remove ROM and cadence from set entry.** Owner: "the room and the
   cadence: we don't need, so let's get rid of the room and the cadence … RIR: fine. RPE: fine."
   - Keep: band stack (identity, singled/doubled), attachment, spacers, RIR, RPE.
   - Remove: any cadence control (down/pause/up) and any per-set ROM control.
   - ROM still exists as data — it is required by the band force model — but it is **remembered, not
     typed**: the set uses the last ROM saved for that exercise/setup, falling back to the exercise's
     stored setup, then the model default. The estimate line must say which stroke it used
     (`est. per 11.8 in stroke — remembered`), so a number is never silently invented.
   - Nothing else on the row grows: fewer inputs, not rearranged inputs.
2. **The next step is hidden by default** — an accordion, closed on first paint, one summary row with a
   chevron; opening it reveals the step. It must not auto-open on navigation, and the state must survive
   a reload within the session. Same behaviour on Today and on Session.
3. **Every page is full-width.** `/check-in`, `/plans`, `/progress`, `/recipes`, `/data` still centre
   themselves in a narrow column while `/diary` and `/workouts*` are full-bleed. All routes use the
   diary's shell: no centring cap, width = viewport minus the shell's own padding (99% of viewport at
   1440), and the phone breakpoint stays sane at 390 with no horizontal overflow.

   _Landed 2026-12-14 (card `t_ba76bb61`)._ The cap was never a page's to remove: `__root.tsx` wrapped
   every route that was neither `/diary` nor `/workouts*` in `mx-auto w-full max-w-2xl`. That branch is
   deleted — `lib/nav`'s `shellFor` now returns `frame` for those routes, the shell renders the outlet
   bare, and the page brings `.page-frame` (the diary's geometry: `max-width: 1512px`, gutter
   `clamp(16px, 4vw, 64px)`) with `.page-split` for its readable two-column measure. There is no `null`
   container left to fall back into, and `-root.shell.test.tsx` asserts the _absence_ of any capped
   wrapper on all twelve addresses rather than the presence of the old column.

Band entry itself stays as-is for now: owner said it is needed but "doesn't look very good", and will
iterate on it later — no card should redesign it in this pass.

## 13. Owner iteration — 2026-12-14 (b): setup is stack-level, and attachments are plural

Two corrections from using the logger. They supersede §8.2's per-band columns and every card that
reproduces them.

1. **Setup is entered once per set, not once per band.** Owner: "when I'm stacking bars, I don't want to
   enter doubled, attachment, orientation, spacers for each band. That goes for the whole thing. If I'm
   stacking, it's the same for each band, so I should only see that once."
   - A set carries: `doubled`, `orientation`, `spacers`, `platform_id`, `rope_loops` — once.
   - `workout_set_bands` shrinks to `(set_id, position, equipment_id)`. No per-band setup columns.
   - The UI shows one **Stack setup** block above the band rows; the band rows are identity only
     (which band, remove/reorder). Adding a second band must not double the number of controls.
   - Legacy fidelity: the 28 already-logged set entries each carry per-band values. Migration hoists the
     shared value when all bands agree; when they disagree it sets `setup_variance = 1` on the migrated
     set and keeps the original per-band JSON in `legacy_band_setup` so nothing is lost or silently
     rounded. New sets cannot create variance — the model has no place for it.
2. **Attachments are plural.** Owner: "I can have multiple attachments … a bar plus a door anchor, or a
   handle plus a door anchor."
   - New table `workout_set_attachments (id, set_id, position, attachment text, equipment_id integer
     NULL, label text NULL)` — a list, ordered, ≥ 0 rows per set.
   - `attachment` is one of `bar | handle | plate | foot | door_anchor | rope | other` and `label` carries
     whatever the owner typed for `other`, so the vocabulary can grow without a migration.
   - `equipment_id` is optional and points at a real catalog row when the implement exists (K Bar,
     handles, plate); it is how a specific bar becomes distinguishable later without changing shape again.
   - One attachment is the common case and must look like one row with a `+` to add another; two rows must
     read as "bar + door anchor" in the receipt and in the MCP echo.
   - The band force numbers do not change: attachments do not add or remove force in the model (they do
     change the geometry, which is why `rom_mm`'s basis is remembered per attachment combination — see
     §12).

Wire impact, for the cards that own it: shared schema (`BandStackItemSchema` loses the setup fields and a
new `StackSetupSchema` holds them), `workout_sets` + `workout_set_attachments` + slimmer
`workout_set_bands`, the service write/read paths, the MCP `log_workout` input (setup once, attachments as
an array), the web logger, the phone logger, and the receipt/summary lines on every surface.

## 14. Docs reconciliation — 2026-12-14 (card W13)

The rebuild shipped (§13's cards, `main` `ccecbdd`), so the OpenSpec tree was reconciled with it. Nothing
here changes a design decision; it makes the written record say what the code does.

| Before                                                                                               | After                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rebuild-workouts` unarchived, so `specs/workout-tracking` still described `workout_logs` JSON       | archived — its deltas _are_ the base spec, and `workout-surface` + `helios-workouts` now exist as capabilities                                                         |
| three changes each replacing _Guided session logging_ and _Workout completion in the weekly summary_ | one: the shipped spec. `add-workout-instance-logging` keeps only what is still ahead of the code; `redesign-healthforge-workflows` carries no `workout-tracking` delta |
| `add-lp3-guided-workouts` pending, describing screens W12 retires                                    | archived **superseded** with `--skip-specs` — it never enters `specs/`, so the phone has one spec, not two                                                             |
| `docs/design/helios-web/pages.md` told a reader the session has no route and History is an anchor    | its header now states the shipped six addresses and lists the nine mockup decisions the rebuild replaced                                                               |

The surviving candidate is `add-workout-instance-logging`: session-level skip/undo, durable operation
receipts and receipts-before-preconditions, restart as a reviewed schedule generation, and the optional
check-in. Those are the parts the shipped surface does not do yet; everything else it used to specify is
now the base spec's. `npx -y @fission-ai/openspec validate --all --strict` → **42 passed, 0 failed**.

# Helios web — workout surface: page inventory and design decisions

**Shipped IA — read this first (2026-12-14).** These mockups were the visual brief for card 1.1. The
workouts rebuild kept their language (full-bleed width, rules not cards, three doors, no streaks) and
replaced their information architecture. Where this file and the shipped surface disagree, the shipped
surface is right, and the authoritative text is `openspec/specs/workout-surface/spec.md` (web),
`openspec/specs/helios-workouts/spec.md` (phone) and `docs/plans/workouts-rebuild.md` (§12–§13 supersede
earlier sections of that plan).

| Address                                       | Screen    | Code (all under `apps/web/src/`)         | The one question it asks      |
| --------------------------------------------- | --------- | ---------------------------------------- | ----------------------------- |
| `/workouts`                                   | Today     | `features/workouts/Today.tsx`             | What am I starting?           |
| `/workouts/session/$ref`                      | Session   | `features/workouts/SessionScreen.tsx`     | What is next?                 |
| `/workouts/session/$ref/set/$position`        | Set       | `features/workouts/SetScreen.tsx`         | What load, how many reps?     |
| `/workouts/history`                           | History   | `features/workouts/HistoryScreen.tsx`     | What did I do?                |
| `/workouts/exercise/$exerciseId`              | Exercise  | `features/workouts/ExerciseScreen.tsx`    | How do I do this?             |
| `/workouts/equipment`                         | Equipment | `features/workouts/EquipmentScreen.tsx`   | What do I own?                |
| `/workouts/log`                               | the old logger, still reachable | `routes/workouts_.log.tsx` | *retired by W12* |

The shell is `.tl-work` — the diary's own numbers from `tl-work.css`, `max-width: 1512px` and
`padding-inline: clamp(16px, 4vw, 64px)` — chosen by `lib/nav.ts`'s `appliance` container in
`routes/__root.tsx`. A workout page carries no gutter of its own. `/workouts/log` still imports
`helios-workouts.css` (`.hw`); nothing else in the rebuilt surface does.

### What the mockups drew that the shipped surface does not do

| Mockup decision here                                  | Shipped instead                                                                    |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `--maxw: 1280px` centring cap                         | the diary shell: 1512 px max + 4 vw gutter (1 309.8 px of content at 1440)          |
| Session opens **in place** on `/workouts`             | own route `/workouts/session/$ref` — a half-finished session needs an address       |
| Set entry is a row inside the session page            | own screen `/workouts/session/$ref/set/$position`                                   |
| History is a `#history` anchor only                   | own route `/workouts/history` (and the anchor decision is closed — see Decision 1)  |
| Band-work trend and week bars on Today                | History only; Today is a chooser and carries no chart                               |
| Week strip may read "missed"                          | never — marks only, `today ○ · a gap is a gap, not a debt`                          |
| Charts on the exercise page share a panel             | one chart mode at a time, separate units, never combined                            |
| Per-set ROM and cadence controls (plan §5.3)          | removed at the owner's request (plan §12); ROM is remembered per exercise/setup and the estimate names its stroke |
| Per-band setup controls (`doubled`, orientation, spacers, per band) | one **Stack setup** block per set; band rows are identity only (plan §13) |

Five standalone HTML files, drawn at **1440 CSS px** and checked at **390 CSS px**. Mock data only —
no owner data, no server, no build step needed to open them.

```
docs/design/helios-web/
  today.html            /workouts                       (Today + three doors)
  session.html          /workouts, session open         (guided log)
  history.html          /workouts, history region       (receipts + effort)
  exercise-detail.html  /workouts/exercise/$exerciseId  (new leaf)
  equipment.html        /workouts/equipment             (new leaf, web-only)
  pages.md              this file
  _build/               style.css, build.mjs, pages/*  (edit the parts, not the output)
```

Rebuild with `node docs/design/helios-web/_build/build.mjs`. Each output file inlines its CSS and its
small state script; there are no fonts, images, CDN links or fetches. The only external reference in
the whole set is the demo link on the exercise page (`harambe.fit`), which is a link, not a load.

A dark strip at the top of every file is design chrome, not product: it names the route, and its
buttons switch the page state so every empty/error case is reviewable without a server.

## Routes

*The tables in this section are what the **mockups** drew (card 1.1). The shipped addresses are the
table at the top of this file; the two columns below that no longer hold are the session-in-place row
and the chart on Today.*

No new top-level navigation entries. One masthead — the diary's own, drawn by the root layout — sits
at the top of every route (Diary, Check-in, Workouts, Plans, Progress, Recipes, Data), and Workouts
stays the active tab on all five surfaces.

| Route | File | What the page shows | Deliberately absent |
| --- | --- | --- | --- |
| `/workouts` | `today.html` | Today: the three doors (one set · planned session · plan + finisher) as the first content block, the lapse line above them, the week strip, the if–then plan verbatim with the restart prompt, the band-work trend, and a "where things are" table linking to History, Equipment and how-to cards. States: after a lapse · rest day · no plan · recorded. | No streak, no day counter, no percentage-of-plan ring, no leaderboard, no badge. The week strip never says "missed" — a planned day with nothing recorded shows "—" and the footnote says it is a gap in the log, not a verdict. |
| `/workouts` (session open) | `session.html` | The guided log for one session: elapsed time, rest timer with the next set named, per-set rows (reps, load, RIR, RPE, estimated work) with column headers, the per-set setup editor (band, singled/doubled, orientation, attachment, spacers, platform, range in inches, rope loops, stack), last-time recall with autofill, "Not today?" exits, an honest missing-basis example, and session notes. States: logging · partial saved · save failed. | No end-of-session score, no streak or chain, no "you're behind" framing, no auto-adjusted loads. A failed save is red and says the set is still in this tab — it never silently drops a set. |
| `/workouts` (history region) | `history.html` | Sessions newest first with filters by session type, an expandable receipt per session (reps · RIR · estimated work per exercise, with mass sets named as mass sets and missing basis named as missing), the effort comparison (felt · strength estimate · HR · device strain · Δ), session counts per completed week, and the adherence rules this page obeys. States: 12 sessions · no sessions. | No per-session route, no personal-record board, no deletion, no combined effort score, no "days since" counter, no comparison with anyone else. |
| `/workouts/exercise/$exerciseId` | `exercise-detail.html` | How-to: our own numbered steps and cues, the safety line whenever a plate is involved, the demo link (or the honest fallback when the local file is absent), one chart mode at a time (mass · band work · reps by setup — never mixed), last five performances, setup history, which planned sessions use the movement. States: with history · never logged · no range recorded. | No video player when the local file is missing, no personal-best marker, no rank, no combined "total work" that adds joules to pounds, no editing of a setup from this page (setups are edited on the set). |
| `/workouts/equipment` | `equipment.html` | Bands, plates and platforms, ropes, spacers — one row per physical item, imperial entry (lbf, in), used-by counts, and add/correct forms. States: list · add a band · validation. | No equipment editing on the phone (two-handed job), no kg or mm in primary fields while imperial is on, no calibration claim — these are printed ratings, not measured curves. |
| `/workouts/history` | `history.html` | The receipts at their own address: the same `#history` region, unchanged, rendered as a page so the nav and Coach can hand out a link that resolves. State: whatever the region shows. | Everything the region is without, plus nothing new — no second copy of the numbers, no summary the region does not already draw. |

History and the open session are **regions of `/workouts`, not new routes** — *as drawn*. **Superseded
on 2026-12-14:** the shipped surface gives the session its own address (`/workouts/session/$ref`) and
the set its own screen under it, because a half-finished session has to be resumable by a reload, by the
phone and by a Coach link, and a region cannot be. `/workouts/history` keeps the address the mockups
already gave it. The paragraph below is the mockup-era reasoning, kept as history:

The plan deliberately declines a Workouts-by-week page and a per-session history page; the mockups draw
each region as a whole page so it can be judged on its own, and `#history` / `#session` anchors keep deep
links inside the one route. `/workouts/history` is the one exception, added on the owner's card of
2026-12-13 as an address for the region that already exists (decision 1's escape hatch) — it renders
`HistoryRegion` and nothing else, so the region stays the only copy of the numbers.

## Width: full-bleed, like the diary (owner decision, 2026-12-13)

The owner, after seeing `/workouts` in production: *"I said to use the design from the front page.
Full screen — there's no reason to make it partial width of the page."* The mockups' `--maxw: 1280px`
centring cap is therefore **superseded** (the mockup HTML is left as drawn, as a historical artifact):

- Every workout surface — `/workouts` (Today), `/workouts/session/$ref`, its `/set/$position`,
  `/workouts/history`, `/workouts/equipment`, `/workouts/exercise/$exerciseId` — is the viewport minus
  the **diary's own horizontal gutter** (`--tl-gutter`, `clamp(16px, 4vw, 64px)`), with **no centring
  cap**. This paragraph was first written against `.hw` / `.hw-page` in `helios-workouts.css`; since the
  rebuild the shell supplies the container (`.tl-work` in `tl-work.css`, from `lib/nav.ts`'s `appliance`
  entry), so a page brings no gutter of its own. `helios-workouts.css` now styles only the transitional
  `/workouts/log`.
- The masthead is the same bar on every route: the diary's own, drawn once by the root layout
  (`apps/web/src/routes/__root.tsx` → `components/AppMasthead.tsx`), so a page cannot forget it. The
  fixed bottom navigation these surfaces used to carry (`.hw-nav-row`, glued to the viewport bottom)
  is deleted, along with the `pb-24` that existed only to clear it: the header is in normal flow, so
  `main` starts below it by construction (header 66 px, `main` top 66; the diary's own 29 px intro
  margin is why its `main` top reads 95).
- Measured: at a 1440 viewport `main` is 1425 px (**99.0 %**, identical to the diary), the header is
  1425 px and 66 px tall on every route, and `.hw-page` content starts at 57.6 px; at 390 the header
  is the client width, one row of the same seven links at 11 px with 16 px insets. No horizontal
  scrollbar at either width (`scrollWidth === clientWidth`). (The rebuild re-measured the same numbers
  on `.tl-work`: row 1 309.8 px at 1440 and 358 px at 390.)

## The ADHD rules (plan §4B) and where they are visible

| Rule | Where it shows |
| --- | --- |
| 1. No streaks, no loss framing | Nothing counts consecutive days, on any page. The lapse is stated once and positively: "Last trained 9 days ago — Wednesday 2 December. Start with one set." |
| 2. Three doors, smallest action first | `today.html` — the doors panel is the first content block under the page title, and door 01 ("One set", 3 min) is the only filled button on the page. |
| 3. Honest durations and a visible rest timer | Every door, week cell, exercise row and session row carries a duration. The session shows "1:12 left of 1:30 · next: Z Press set 3, 12 reps" and ±15 s controls. |
| 4. If–then plan rendered verbatim | `today.html` prints the stored sentence as text ("if Friday after work → Upper A") and marks today's row; the restart prompt ("Coming back after 9 days: is this still right?") appears once on the day of return. |
| 5. Coach is the named other party | "Ask Coach instead" on the restart prompt; "Coach reads these rows back word for word" under the if–then plan. No Coach writes happen silently. |
| 6. One reward axis, own numbers only | No leaderboards, badges or points anywhere. History counts sessions and nothing else; the band-work trend is compared only with your own previous sessions. |
| 7. Felt-vs-measured is calibration, not scoring | The effort table keeps felt, our estimate, HR and device strain in separate columns, labelled, with Δ explained as calibration; no grade, no colour coding by good/bad. |
| 8. Recovery-gated volume is never silent | Missing basis is drawn as a real, explained gap ("estimate unavailable — setup recorded"), never a zero, never a guess. |

## Units on these pages

Imperial is the only primary unit: `lb`, `lbf`, `in`. Millimetres appear only as a secondary note
(for example "12 in is what the maths uses · 304.8 mm stored") and newtons/kilograms only inside the
equipment page's explanation of what the server stores. Estimated band work stays in joules — there
is no imperial unit for work — and it is always labelled `estimated` and kept off every mass chart.

## Decisions taken here that the owner should confirm

*Status of each decision after the rebuild (2026-12-14):* 1 and 2 are **closed by the shipped IA** — the
rebuild made both addresses real; 3–8 were carried into the build as drawn, except that the band-work
trend moved off Today to History (D10 in `openspec/changes/archive/2026-12-14-rebuild-workouts/design.md`).

1. **History is a region, not a route.** ~~`history.html` is drawn as a page but lives at
   `/workouts#history`.~~ *Closed: it is its own address, `/workouts/history`, and the nav and Coach hand
   it out.*
2. **The open session is not its own route either.** ~~`/workouts` switches to the session view in
   place, because the session already is the week's unit.~~ *Closed: `/workouts/session/$ref`, with the
   set at `/set/$position`. In-place cannot survive a reload with a half-finished session.*
3. **The if–then plan sits beside the doors, not under them.** It is in the right rail on desktop and
   directly under the week strip at 390 px. If it should outrank the week strip, that is a one-block
   move.
4. **Δ is felt − strength/10.** Felt is 0–10 and our strength estimate is 0–100, so Δ puts the
   estimate on the same 10-point scale (62 reads as 6.2) before subtracting. HR and device strain
   never enter Δ. If you want Δ defined differently, now is the cheap time to say so.
5. **Band work joins the trend when the session closes.** The "recorded" state of Today shows today's
   joules as the last column; the in-progress states do not, so an unfinished session never appears as
   a low bar.
6. **Week strips count completed weeks only.** A week in progress is not drawn as a shortfall — the
   history chart stops at the last finished week and says so.
7. **Plate height is optional and drawn empty** ("— not measured") rather than guessed.
8. **The demo link is live during review.** The exercise page links to Harambé's site when the local
   file is absent, matching the media policy in the plan; it opens in a new tab and nothing is fetched
   on load.

## What was verified, and how

- Every file opened in a real Chromium session at **1440 px** and **390 px**; each of the 15 page
  states was rendered and inspected (screen captures reviewed per state).
- **No external requests**: `performance.getEntriesByType('resource')` returns zero on all five pages.
- **No horizontal page overflow** at either width (`scrollWidth === clientWidth`).
- **Square corners, no gradients**: no `border-radius` other than `0`, no gradient declarations, no
  shadows; `node scripts/check-web-corners.mjs` is not needed because no CSS was copied into
  `apps/web` — this card touches `docs/design/` only.
- **Contrast**: body ink 13.7:1, secondary 5.7:1, faintest text 5.1:1 on the page ground and 4.8:1 on
  alt rows (AA), white on the primary button 4.9:1.
- **Touch targets**: every product control is at least 36 px tall at 390 px, and small buttons,
  chips, steppers, selects and inputs are 40 px. Only the design-chrome state buttons in the dark
  review strip are smaller, and they are not product UI.
- **No overlapping controls** at 390 px on any page (pairwise bounding-box check over every button,
  chip, door, set row and table row).

## Open questions for the owner

- ~~Does History need its own address, or is `#history` enough?~~ *Answered by the build: `/workouts/history`.*
- Is Δ defined the way you read effort, or should the strength estimate be left on 0–100 and shown
  beside felt without a delta? *(Still open. The shipped effort block prints felt · strength · Δ with Δ
  labelled calibration, not a score.)*
- On a rest day, Today offers "one set anyway" and "pull Saturday forward". Is pulling a session
  forward a thing you actually want, or should rest days offer only the one-set door? *(Still open. The
  shipped Today offers the doors it is given; it has no "pull forward" action.)*

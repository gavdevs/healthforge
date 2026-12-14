# Band equipment (P18)

How HealthForge P18 models resistance bands: its own incomplete physics
model, labeled as an estimate. This is not a verified description of the
original Harambe calculator. See the [Harambe setup evidence matrix](research/harambe-setup-evidence.md)
for the original app, hardware and the proposed per-set workflow.

Two models live here and they answer different questions. **P18** (below) is the
owner-entered _force spec_: a linear curve between two numbers typed off a label or
measured with a luggage scale, integrated for a set's stored volume. **v2** (after
it) is the _derived_ model: `F(λ) = C·(λ − 1/λ²)` calibrated to the published
Harambe rating — the read Coach quotes a force from. P18 keeps working unchanged
and no logged set is rewritten; a seeded band still carries no P18 spec, so its
logged sets still store no P18 volume.

A band's _force spec_ is owner-entered: the migration seeds the owner's
inventory with published dimensions and ratings, but no measured curve. The
Workouts page lists those seeded rows as **"no force spec yet — band volume
stays unavailable until you enter one"**, and the equipment form takes the
numbers off the band's printed labeling (or a luggage scale).

## The model

**Equipment is data.** An `equipment` table (migration 0008, extended by 0012)
holds `label`, `kind` (`band` | `free_weight` | `machine` | `bodyweight` |
`platform`) and, for bands only, a force spec flattened into columns:

- `min_force_n` — force at rest, newtons
- `max_force_n` — force at maximum elongation, newtons
- `rest_length_mm` — band length at rest
- `max_elongation_mm` — length at which `max_force_n` applies

Migration 0012 adds the published, non-curve columns: `length_in`,
`width_in`, `thickness_in`, `rated_lbf_min`, `rated_lbf_max` (bands), and
`working_load_lbf`, `routing`, `handling`, `notes` (platforms and seeded
notes). The seeded bands leave every force-spec column `NULL` — a published
lbf range is a **rating**, not a rest-force value.

## The seeded inventory

Five 38 in bands (Orange through Heavy Green) and the three platforms the
owner owns. Band rows carry length × width × thickness, latex layers in the
notes, the published singled rating, its doubled value, the 3× rest = 114 in
stretch ceiling, and "no measured force curve". Platforms carry a 1,000 lb
working load plus the manufacturer's routing and handling notes; no plate
dimensions are stored because none are published.

The picker sorts a spec'd band by its minimum force; a seeded spec-less band
sorts with the rest and is selectable, but its preview says "force spec
missing" and the server stores `volumeJ: null` for the set.

Newtons are the internal unit (kg display converts via the one constant,
`NEWTONS_PER_KG = 9.80665` in `packages/shared/src/utils/bands.ts`).
Band pickers sort by minimum force, then label — the force that starts
the rep is what you reach for first, so "light band (2.5 kg)" lists
before "heavy band (15 kg)".

**The force curve is linear between the two spec points.** For a stretch
`e` mm beyond rest, reaching `R` mm at max:

$$F(e) = F_{min} + (F_{max} - F_{min}) \cdot e / R$$

clamped at both ends (`minForceN` below rest, `maxForceN` past max).
`stackForceCurve` sums the stack; a doubled band contributes twice at
every point — doubling a band is exactly two copies of it.

**Volume is the integral of the stack's curve over the rep's range.** A
band set carries `equipment { romMm, stack[] }` with each stack entry
`{ equipmentId, doubled }` — `romMm` is the elongation range the rep sweeps,
anchor-to-endpoint. Per set:

$$V = \int_0^{rom} F(x)\,dx \times \text{reps}$$

computed by composite Simpson's 1/3 (64 panels, `bandSetVolume`) and
stored in **joules** (N·m) at log time, with the mean force
(`bandMeanForce`) alongside. The rep-level readout is mean force — the
one number that is comparable across band sessions.

The linear model is exact to integrate on paper; Simpson is there so the
code stays honest if the curve ever stops being piecewise linear.

## Snapshots, not references

Volume and mean force are computed **at log time** from the equipment rows
as they are _then_, and stored on the set — the same snapshot rule as food
entries. Editing or removing a band later never rewrites logged history;
only future sets use the corrected spec. Re-saving an already-logged
session keeps every unchanged set's snapshot where it is — the stack,
ROM and reps identify the measurement, so only genuinely new or changed
band sets re-derive. Tests pin this.

## The honest fences

- **A set is one kind of load.** A set with both a weight and a band stack
  is refused by schema validation ("a set is one kind of load").
- **Band sets never enter weight math.** No tonnage, no Epley e1RM, no
  best-set, no PR. Comparability is the point — a band set and a barbell
  set with the same "number" are different loads, so they stay in separate
  leaderboards. The exercise detail charts gain a _band volume_ series of
  its own instead.
- **Underspecified stacks store no volume** — `volumeJ: null`, not zero —
  when a stack references a missing band, a spec-less row, or when `romMm`
  is absent. The UI says the force basis is missing; nothing is padded
  with a guess. A seeded band starts exactly here.
- **A published rating is not a force spec.** The vendor's singled/doubled
  lbf range describes a label, not force at a stated elongation. P18 volume
  stays unavailable until the owner enters a measured spec — the v2 model
  reads a _derived_ force beside it instead of pretending the rating is one.
- **Every band number renders as an estimate.** Wherever band volume or
  force appears — the logger's live preview, the session summary, the
  charts — it says **"estimate — from band specs."** These are tunable
  defaults, not scientific claims.
- **No automatic band progression.** Progress on bands = band identity +
  ROM + reps, exactly as the app-landscape research framed it. Coaches read
  those three off the chart; no rules engine guesses for them.

## Where the code lives

| Piece                                            | File                                                          |
| ------------------------------------------------ | ------------------------------------------------------------- |
| Pure math (curve, Simpson, mean)                 | `packages/shared/src/utils/bands.ts`                          |
| Property tests (monotonicity, doubling, scaling) | `packages/shared/src/utils/bands.test.ts`                     |
| Equipment CRUD service + stack resolution        | `apps/api/src/features/equipment/service.ts`                  |
| tRPC surface (`equipment.*`)                     | `apps/api/src/features/equipment/router.ts`                   |
| Set-shape validation + log-time snapshots        | `apps/api/src/features/workouts/service.ts`                   |
| Migration 0008 (`equipment` table)               | `apps/api/src/db/migrations/0008_band_equipment.sql`          |
| Migration 0012 (dimensions, rating, inventory)   | `apps/api/src/db/migrations/0012_muscle_taxonomy_library.sql` |
| Typed seeded inventory                           | `apps/api/src/features/equipment/inventory.ts`                |
| Logger picker, ROM field, preview                | `apps/web/src/routes/workouts.tsx`                            |
| API integration tests (worked example, fences)   | `apps/api/src/band-equipment.test.ts`                         |

## The worked example

A doubled band printed "15–35 kg" (1000 mm rest, 2500 mm max), logged with
`romMm` 300 and 10 reps:

- at rest: 15 kg ≈ 147.10 N; at 300 mm stretch:
  147.10 + 196.13 × 300/1500 ≈ 186.33 N
- mean force: (147.10 + 186.33)/2 ≈ 166.71 N, doubled → **333.43 N**
  (≈ 34 kg) — exactly twice the single-band curve at every point
- per rep: 333.43 N × 0.3 m ≈ 100.03 J, × 10 reps → **≈ 1000.28 J**

Both numbers are hand-checked in `apps/api/src/band-equipment.test.ts` and
`packages/shared/src/utils/bands.test.ts`.

## v2 — the derived force model (migration 0016)

Full derivation and its honesty fences: [`research/band-force-model.md`](research/band-force-model.md).

The published ladder fixes one point per band and the composition rules; the band
manual fixes the ceiling. From those, an elastomer curve falls out:

$$F(\lambda) = C \cdot (\lambda - 1/\lambda^2), \qquad C = \frac{\text{rated max}}{f(3.0)}$$

`equipment` carries the model per band: `stiffness_lbf` (C), `lambda_hi` (3.0, the
manual's _"never stretch a band more than 3x its original length"_), `lambda_lo`,
`lambda_lo_basis`, `force_model` (`neo_hookean_v1`) — plus a one-line `notes` for the
equipment card. The five published bands are backfilled from their singled rating
(White 20–40 lbf → C = 13.846).

**λ_lo is the ratio-derived root, and the row says so.** The model's own prediction
for the bottom of a 2:1 rating is λ ≈ 1.765 (the card's 1.766). Deriving that from rig
geometry needs a platform attachment height, a bar height at the bottom of a rep and a
sling/hook offset — the bar, plate, T-plate and CyberPlate manuals publish none of
them, so `lambda_lo_basis` reads `ratio_half_force` on every row today and would read
`rig_geometry` only for a measured rig.

**A rep is a length, not a ratio.** The stroke's top sits at the band's ceiling; its
bottom is `romIn / restLengthIn` of λ earlier, so a 20 in rep on a 38 in band sweeps
λ 2.474 → 3.0 and reads 32.0–40.0 lbf where the chart's full-range pair reads 20–40.
`setWork` integrates `L0 · ∫F(λ)dλ` over that window by composite Simpson 1/3 (doubled
bands ×2, × reps) in **in·lbf**.

Imperial only: lbf, in·lbf. The published ladder and every manual are imperial, so
nothing crosses a unit boundary — no kg, no mm, no joules.

### Where the v2 code lives

| Piece                                                | File                                                   |
| ---------------------------------------------------- | ------------------------------------------------------ |
| Pure model + calibration + Simpson work              | `packages/shared/src/utils/bandForce.ts`               |
| Maths and the 127-row ladder fixture                 | `packages/shared/src/utils/bandForce.test.ts`          |
| Model reads (`forceBandFor`, `bandForceRead`)        | `apps/api/src/features/equipment/service.ts`           |
| tRPC (`equipment.forceList`, `.usage`, `.bandForce`) | `apps/api/src/features/equipment/router.ts`            |
| Migration 0016 (columns + backfill)                  | `apps/api/src/db/migrations/0016_band_force_model.sql` |
| API tier (backfill, reads, refusals)                 | `apps/api/src/band-force-model.test.ts`                |
| MCP (`list_equipment`, `band_force`)                 | `apps/api/src/mcp/server.ts`                           |

### Where it surfaces (the UI half)

The web surfaces consume the reads, never re-derive a number of their own: the
equipment card joins `equipment.list` with `equipment.forceList`, and the logger
runs the same `bandForce.ts` module the server does, so a logger reading and a
quoted Coach number cannot drift apart.

- **Equipment card** (`apps/web/src/components/workouts/EquipmentPanel.tsx`, the
  `/workouts/equipment` leaf): each band row keeps the printed rating in its Force
  cell and adds the model's own line under it —
  `est. 20–40 lbf · C 13.85 lbf · λ 1.765–3.0 · λ_lo ratio-derived, not rig-measured`.
  A band with `forceRangeLbf: null` reads "no published rating — no force model".
  The panel foot carries the one-line honesty note: the number is a model
  calibrated to the rating, not a measured curve. P18's fence survives in shorter
  words — "no measured spec yet — logged band volume (J) stays unavailable" —
  because the derived curve is not a P18 spec either.
- **Used-by column** (same file): the count comes from `equipment.usage`, which
  walks **every** workout log and counts each logged set entry that carries the
  row, once per set. It is deliberately not the history page's page of logs (a
  clipped window understates a lifetime count) and not the active plan's
  prescription (a prescribed stack is not usage) — that confusion is why the
  column read "0 sets" against real history.
- **Logger** (`apps/web/src/routes/workouts.tsx`): a band set row with a stack and
  a ROM reads `est. mean 72.1 lbf · 14,412 in·lbf this set — v2 derived curve, not
  the P18 spec`. The joule figure sits beside it, computed from the P18 spec; the
  two are never added together, and the row's tooltip says so in full. No stroke
  length means no estimate at all.
- **Band picker** (same file): a band is offered when either basis exists — the
  P18 spec or the derived model. Before v2 the picker filtered on
  `bandSpec != null`, which quietly made the entire seeded inventory
  unselectable; its line now reads `est. <min>–<max> lbf` when only the model
  exists.
- **Comparability is untouched**: identity + stack + doubled + ROM, never a derived
  lbf. Two setups can read the same mean force and still not be comparable.

### The doubled-White worked example

White singled is published 20–40 lbf and 38 in long, so C = 40 / (3 − 1/9) = 13.8462.
A doubled White over a 20 in rep, 10 reps:

- λ sweeps 20/38 = 0.5263: 2.4737 → 3.0
- F(3.0) = 40 lbf, F(2.4737) = 31.988 lbf; doubled → **80** and **63.98 lbf**
- work per rep = C·L0·[λ²/2 + 1/λ] over the stroke ≈ 720.58 in·lbf, doubled →
  1,441.16; mean 72.06 lbf; × 10 reps → **14,411.58 in·lbf**

Hand-checked in `apps/api/src/band-force-model.test.ts`.

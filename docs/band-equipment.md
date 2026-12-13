# Band equipment (P18)

How HealthForge P18 models resistance bands: its own incomplete physics
model, labeled as an estimate. This is not a verified description of the
original Harambe calculator. See the [Harambe setup evidence matrix](research/harambe-setup-evidence.md)
for the original app, hardware and the proposed per-set workflow.

A band's _force spec_ is still owner-entered: the migration seeds the owner's
inventory with published dimensions and ratings, but no force curve. The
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
  lbf range describes a label, not force at a stated elongation. Band volume
  stays unavailable until the owner enters a measured spec.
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

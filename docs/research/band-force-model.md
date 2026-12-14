# Band force model — basis and derivation (v2)

Status: proposed, awaiting implementation. Supersedes the "no force spec, volume unavailable" stance
(that was honest but useless: it left every band set without a load number).

## What the manufacturer actually publishes

From harambesystem.com (crawled 2026-12-12, raw captures under the factory scratch `harambe/raw/`):

1. **Band stacking chart** — 127 combos, each with a singled range and a doubled range, in lb and kg.
   Committed as data: `band-ladder.json`. Structure is exactly additive and exactly proportional:

   | band        | singled (lb) | doubled (lb) |
   | ----------- | ------------ | ------------ |
   | Orange      | 5–10         | 10–20        |
   | Yellow      | 10–20        | 20–40        |
   | White       | 20–40        | 40–80        |
   | Light Green | 40–80        | 80–160       |
   | Heavy Green | 80–160       | 160–320      |

   Every band's range is a factor of exactly 2 (min → max), every stack simply sums its components
   (White + Yellow + Orange = 35–70), and doubling multiplies by 2. So the published data fixes
   **per-band force magnitude at a reference configuration** and the **composition rules**, and nothing else.

2. **Construction** — 38 in resting length, 0.25 in wide, layered latex (Orange 12 layers at 0.125 in,
   Yellow/White 25 layers at 0.25/0.25 in, Light/Heavy Green heaver stock). Layer count matters: it is
   the only published stiffness proxy beyond the rating itself.

3. **Stretch limit** — band manual: _"Never stretch a band more than 3x its original length."_
   So the usable extension ratio ceiling is λ = 3.0.

4. **What is NOT published** — no force-vs-elongation curve, no calibration table, no per-% tension
   series. `pages__thescience` is marketing prose about roller friction; the stacking chart is the only
   quantitative source. **Do not invent a curve and call it measured.**

## The model to implement

A band is an elastomer: force rises non-linearly with extension ratio λ = (L0 + ΔL) / L0. Use the
standard neo-Hookean nominal-stress shape for an incompressible elastomer in uniaxial extension:

    f(λ) = λ − 1/λ²          (dimensionless shape)
    F(λ) = C · f(λ)          (C = per-band stiffness, lbf)

This gives the correct qualitative behaviour for latex (stiffening as λ grows, monotonic, F(1) = 0)
from zero free parameters beyond C, and it is the textbook rubber-elasticity form rather than an
ad-hoc polynomial.

**Calibration.** The published range is not a curve, but it does pin one point and one ratio:

- The rating max is the force at the reference rig's fully-stretched position, which the manual caps at
  3× rest → `λ_hi = 3.0`, `F(λ_hi) = rated_lbf_max`.
- Therefore `C = rated_lbf_max / f(3.0)` and the whole curve for that band is determined.
- The rating min is then a _prediction to check_: the model says min force occurs where f(λ) = f(3)/2,
  i.e. λ ≈ 1.766. The implementation must **derive λ_lo from the actual rig geometry** (platform height,
  bar hook offset, bar length — see `pdf__barmanualv1.ocr.txt`, `pdf__bar-manual`, platform docs) and
  report the modelled `F(λ_lo)` beside the published `rated_lbf_min`. If they disagree by more than ~15%,
  surface the discrepancy in the equipment card instead of silently rescaling.

**Composition rules (from the chart, not from physics):**

- Stack: forces add → `F_stack(λ) = Σ C_i · f(λ)`; report the stack's own min/max as the sum of component
  ranges, which reproduces the published ladder exactly (test fixture: all 127 rows).
- Doubled: `× 2`.
- Bands of different stiffness in the same stack share λ (same rig, same stretch) — this is why the sum
  is legitimate and why a stack's range sums linearly.

**Volume / work per set.** Volume is the integral of force over the movement, not force × reps:

    W = rom_count × ∫[λ_bottom → λ_top] F(λ) · L0 dλ

computed with composite Simpson's rule (same method Harambe uses, and the one already specified in the
workout domain). Report in **in·lbf** (imperial only — no mm, no kg as primary).

## Required honesty in the UI

Every band number is a **model estimate calibrated to a published rating**, not a measured trace. Label it:
`est. 42 lbf` with a one-line note in the equipment detail ("derived from the published 20–40 lbf rating;
no manufacturer force curve exists"). Comparable-load logic must treat two band sets as comparable when
band identity + stack + doubled state + ROM agree — never by lbf alone, since two bands at equal modelled
force but different elongation are different stimuli.

## Deliverables for the implementing card

1. Migration + domain: per-band `stiffness_lbf` C, `lambda_hi`, derived `lambda_lo` from rig geometry,
   method tag (`neo_hookean_v1`), replaced when a measured curve ever exists.
2. `bandForceAt(band, λ)`, `stackForceAt(stack, λ)`, `setWork(bands, rom, reps)` — pure, unit-tested.
3. Tests: all 127 published combos reproduce within 1%; doubled = 2×; stack additivity; monotonicity;
   F(λ≥3.0) refused with a clear error (manual's stretch limit).
4. Expose via API + MCP read so Coach can quote a number, and via the equipment UI.
5. `openspec validate --strict` clean; no changes to logged history.

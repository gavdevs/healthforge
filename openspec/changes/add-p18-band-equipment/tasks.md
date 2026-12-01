# Tasks: add-p18-band-equipment

Fixture/property-driven; CI makes no live calls. Implements independently of
the v2 wave worktree; merge order lands after P17 regardless of timing.

## 1. Schema + shared math

- [ ] Drizzle migration: `equipment` table (label, kind, force spec cols for
      bands, createdAt/updatedAt); `workout_logs.exercises` JSON set shape
      gains optional `equipmentIds[]`, per-band `doubled`, `romMm`,
      computed-at-log `meanForceN` + `volumeJ` snapshot fields; migration +
      parse tests for pre-P18 logs.
- [ ] `packages/shared/src/utils/bands.ts`: `bandForceCurveAt(band, mm)`,
      `stackForceCurve(bands, mm)`, `bandSetVolume` (composite Simpson 1/3),
      `bandMeanForce`. Force spec in newtons internally; kg display converts
      via one constant.
- [ ] Property tests (fast-check): per-band monotonicity in elongation,
      doubling doubles force at every point, volume ∝ reps and ROM,
      zero-ROM → zero volume, single-band = halved doubled-band.

## 2. Service + validation

- [ ] Workouts service: set-shape validation — equipment sets carry no
      weight values; missing force spec or ROM stores no volume with the
      missing-basis message; snapshots computed at log time (later
      equipment edits never rewrite).
- [ ] tRPC procedures: equipment CRUD (list sorted min-force then label in
      every picker), log-path integration.

## 3. Web

- [ ] Session logger: band stack picker (multi-select, per-band doubled
      toggle), ROM field with per-exercise remembered default; volume + mean
      force render labeled "estimate — from band specs".
- [ ] Exercise detail: separate band-volume series; PR/1RM panels exclude
      band sets; honesty line on the charts where band volume appears.

## 4. Docs

- [ ] `docs/band-equipment.md`: the model in one page — linear interpolation
      basis, doubled flag, Simpson volume, estimate disclosure ("tunable
      defaults, not scientific claims" posture), and why band sets never
      enter weight-PR math.

## 5. Gates

- [ ] Worked example fixture: doubled 15–35 kg band, 300 mm ROM, 10 reps —
      mean force and volume hand-checked in tests.
- [ ] `nx run-many --target=test` no-cache; `biome check .`; `tsc --noEmit`
      api + web; `openspec validate --all --strict`; `kanban_request_review`.

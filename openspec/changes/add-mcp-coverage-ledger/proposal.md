# add-mcp-coverage-ledger

Status: draft — owner directive 2026-12-11, verbatim: _"anything he can do in the app, agents must be
able to do via MCP — and more"_. Measured: **86 tRPC procedures** across 15 routers versus **21 MCP
tools**; the tools are hand-curated, so every new route silently drifts out of reach of the agent.

## Why

The v1 MCP surface was designed as a small review-shaped coach loop, and that was right for v1. It is
now also the only way Coach touches HealthForge, and it has become a curated subset with no guard
against the subset shrinking: `settings.setUnitsDisplay`, `trackers.waterDelete`,
`weekly.timeOffCreate`, `equipment.create`, `recipes.setCookedWeight` and 60 other procedures are
reachable from the web and from nothing else. Nothing in CI notices.

The fix is not "mirror 86 routes as 86 tools" — that is an unusable, context-blowing surface with
ambiguous names. It is: name a tool per user intent, and make coverage a _tested property_ rather than
a curator's memory. Every procedure is either wrapped by a named tool or listed as deliberately
unexposed with a reason, and the same table generates the write contract, the `initialize` guidance
and the docs, so the three cannot drift.

## What Changes

- **A coverage ledger** (`apps/api/src/mcp/coverage.ts`): one entry per tRPC procedure —
  `{ procedure, tool | unexposed, reason }`. A test enumerates `appRouter` and fails when a procedure
  is missing from the ledger or the ledger names a procedure that no longer exists.
- **The remaining domains become tools**: trackers (water history/goal/delete, fasting
  update/delete/list), settings (goals, units, trend config — read and write), plans history, weekly
  time-off, recipes (list/get/map/setCookedWeight), coverage (day/week), equipment
  (list/create/update/delete), progress (metrics and entries).
- **Deliberate exceptions, written down**: progress photo bytes stay unreachable (large binary, not a
  nutrition action); `data.import` is destructive and confirm-gated at minimum or left unexposed with
  a reason; `device.*` stays phone-only; `foods.externalLog` and `packStatus` are diagnostics.
- **The server is modularised**: `mcp/server.ts` splits into `mcp/tools/<domain>.ts` registered from
  one list, so a domain can be added without editing a 900-line file, and the registered set stays
  pinned by a count-and-name test.
- **One table, three outputs**: the write contract (`docs/mcp-write-contract.md`), the `initialize`
  block and the pinned surface test are generated or asserted from the same rows.

## Out of scope

- A generic `call_api` proxy. It would give literal coverage and no judgement: it bypasses the P15
  confirmation contract, exposes internal shapes, and lets a model call a destructive procedure that
  has no name. The ledger is the honest way to reach the same guarantee.
- Auth beyond the existing private-network default.
- Recipe import semantics, plan maths, or workout logging (owned by their own changes).

## Impact

- `apps/api/src/mcp/`: `coverage.ts`, `tools/*.ts`, `server.ts` reduced to registration; ~35 new tools;
  the pinned count test and `scripts/verify-mcp.sh` extended.
- `packages/shared/src/schemas/mcp-contract.ts`: any input shapes the new tools need.
- `docs/mcp-write-contract.md`, `docs/nutrition-surface-for-agents.md`, `initialize` block.
- Risk: tool-count growth strains client context. Mitigation: domain tools take a `view` parameter
  instead of one tool per route (e.g. `trackers_water` with `op`), and the ledger proves the mapping.

## Acceptance worked example

The owner sets his weight unit to pounds in the app and asks Coach to do the same. Coach calls
`settings_set_units`; the web reflects it. The parity test enumerates all 86 procedures, finds 71
wrapped and 15 unexposed-with-reason, and prints the list; adding a `progress.deletePhoto`-style route
without a ledger row fails CI with the procedure's name.

# HealthForge: from daily logging to the next approved plan

## Why

HealthForge records useful daily and weekly evidence, but the prescription, the workout performed, and the next Coach decision are separate stops. Make the next action obvious and keep the chain from evidence to approval inspectable across desktop, narrow web, and Light Phone III (LP3).

## What Changes

- Organize around Today → log or train → review → approve, retaining direct routes and a clear owner for each edit. Preserve Target Line and the LP3 nutrition label where they answer the day's nutrition question.
- Start with Workouts. Give Coach a read-only packet for goals, schedule, equipment, active plan and recent comparable actuals. Ask only for missing inputs that change the decision. Turn the resulting ordered prescription into a revisioned, reviewable draft with dated changes and reasons.
- Separate an owner-approved replacement from drafting, previewing and saving sets. Show the same revision on web and LP3, preserve archived plans, and return distinguishable saved, partial, skipped and missing evidence to Coach. No inferred actuals and no automatic activation.
- Reuse the separate body-weight preference and LP3 guided-card foundations; apply the same unit contract to training, including force estimates, and preserve food grams. No new preference or logging engine.
- Carry the same review language into nutrition; keep its engine, confirmation rules and adherence guardrails distinct from workout evidence. Photos, recipe authoring/mapping, restore and bulk equipment management stay on web; LP3 keeps fast field actions and short review summaries.
- **BREAKING (planned workout cutover only):** after a coordinated owner-approved migration, direct workout push writes through MCP or tRPC are rejected; P15 dry-run remains available. An owner-approved exact revision replaces the prose-only activation path. No change to nutrition push/tool semantics in this cutover.

## Capabilities

### New Capabilities

- `daily-health-workflows`: route ownership, daily capture, review handoffs and device parity boundaries.
- `coach-workout-review`: decision context, versioned proposals, conditional preview and owner-authorized activation.

### Modified Capabilities

- `workout-tracking`: connect the approved plan to logging and evidence on both clients; distinguish session outcomes without reinterpreting legacy history.
- `mcp-coach-surface`: preserve P15 preview and completion, add workout evidence/draft access and remove Coach's direct workout activation path.

## Impact

Future work touches navigation in `apps/web` and `apps/light-phone`, workout reads/activation/logging in `apps/api`, domain schemas in `packages/shared`, and the repository Coach skill and MCP write contract. No server, SDK, user profile, database, or production code changes in this milestone. Review [design](design.md), [inventory](../../../docs/design/full-product-workflows/inventory.md), and [interactive walkthrough](../../../docs/design/full-product-workflows/index.html) with [acceptance steps](../../../docs/design/full-product-workflows/walkthroughs.md) before authorizing implementation.

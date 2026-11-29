# Proposal: add-healthforge-foundation

## Why

HealthForge (name locked by the owner 2026-11-29, "yes lets do it! Factory it is.") needs a
runnable monorepo skeleton before any feature phase can start. The master spec
(`docs/healthforge-spec-2026-11-29.md`, rev 4) fixes the product and the stack; §9 defines P0 as
*"Clone the mealforge monorepo shape (api/web/shared/config/ui), Dockerfile + compose, verify
script, CI. Done when: docker compose up serves an empty dashboard and /mcp answers initialize."*
This change distills that P0 scope into repo-native requirements so every later phase (P1 diary,
P2 Coach tools + engine, P3 workouts, …) appends against a verified foundation.

## What Changes

- **Monorepo:** pnpm + nx workspace with `apps/{api,web}` and `packages/{shared,config,ui}`,
  package scope `@healthforge/*`, mirroring mealforge's layout, tooling pins, and conventions.
- **apps/api:** Hono on `@hono/node-server` serving tRPC v11, MCP (streamable HTTP at `/mcp` via
  `@hono/mcp` + `@modelcontextprotocol/sdk`), a health procedure, and one placeholder tRPC
  procedure proving client wiring; better-sqlite3 + drizzle initialized (WAL, `./data/`) with a
  baseline migration only — no domain tables.
- **apps/web:** React 19 + Vite + Tailwind 4 + TanStack Router/Query + tRPC client +
  `vite-plugin-pwa` + Recharts dependency; an empty dashboard shell with placeholder nav pages
  (Diary / Recipes / Plans / Progress).
- **Tooling:** `scripts/verify-mcp.sh` (mealforge pattern), multi-arch Dockerfile (amd64 + arm64),
  `docker-compose.yml`, `.env.example` (`APP_URL`, `USDA_API_KEY`, `OFF_COUNTRY`, `MEALFORGE_URL`),
  CI workflow (build + vitest + biome lint).
- **Repo hygiene:** AGPL-3.0 LICENSE (canonical gnu.org text, mealforge header pattern), README
  with architecture, quick start, and master-spec link; git-initialized with atomic conventional
  commits; no secrets (`.env.example` only).

## Impact

- **Specs:** adds the `foundation` capability (this change's delta) — the contract every later
  phase builds on.
- **Code:** the entire initial scaffold; no existing behavior changes (greenfield repo).
- **Explicitly out of scope (P0 non-goals):** food-API clients, FTS5 search, diary/entries, plan
  tables, the engine, photos, the mealforge bridge, the LP3 app, any GitHub repo creation or
  push, and any domain schema beyond the baseline migration.

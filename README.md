# healthforge

[![License: AGPL v3](https://img.shields.io/badge/license-AGPLv3-blue.svg)](LICENSE)

**Self-hosted, bot-native health tracking — the mealforge sibling.** Chef writes meals into
[mealforge](https://github.com/gavdevs/mealforge); Coach (the trainer bot) pushes nutrition and
workout plans into healthforge over MCP, reads the weekly summary on Sunday, adjusts, and pushes
again. The app records what you actually eat and do: a grams-first food diary over open food APIs
(USDA FoodData Central + Open Food Facts, every pick cached locally), the adaptive macro engine's
math, workout plans and session logs, the weight trend line, fasting and water. One SQLite file, one
container, your server — nothing leaves it.

The pairing is the identity: **Chef → mealforge, Coach → healthforge.** One agent mesh, two
purpose-built apps.

**P0 status:** this repo is the runnable scaffold — dashboard shell, tRPC + MCP endpoints, database
machinery, Docker, CI. Features land phase by phase (P1 diary + food search → P2 Coach tools +
engine → P3 workouts → P4 photos → P5 mealforge bridge → P6 small trackers) per the
[master spec](docs/healthforge-spec-2026-11-29.md), the source of truth for every decision;
[`openspec/`](openspec/) holds the repo-native distillation.

## How it works

```
┌──────────┐  MCP (streamable http)   ┌──────────────────────────────┐
│  Coach   │ ───────────────────────▶ │  HealthForge                 │
│  (bot)   │  push_nutrition_plan     │  • food diary + food search  │
│  Sunday  │  push_workout_plan       │  • weight trend + workouts   │
│  review: │  get_weekly_summary      │  • fasting / water           │
│  adjust, │ ◀─────────────────────── │  (tool surface lands in P2,  │
│  push    │                          │   master spec §6)            │
└──────────┘                          └──────────────────────────────┘
    ▲                        web UI (PWA)            LP3 app (later)
    │ mealforge = the recipe base, unchanged: import chef recipes, map
    │ ingredients to real foods + grams once, log weighed portions.
```

## Quick start (self-hosting)

```bash
git clone <this repo> && cd healthforge   # or copy the folder
docker compose up -d
```

The web app and MCP endpoint are now on port `8091` (mealforge's sibling — both can run side by
side):

- Web UI: `http://<host>:8091`
- MCP endpoint: `http://<host>:8091/mcp`

Data lives in a single SQLite file (WAL mode) under `./data/` — back that folder up and you've
backed up everything. Progress photos will live on disk next to it and are never exposed over MCP.

> **Security note:** like mealforge, there is no built-in authentication. This is designed for a
> household on a private network — put it on your Tailscale/VPN, or behind a reverse proxy that
> does auth. Progress photos make the private-network stance more important, not less.

### Configuration

Set `APP_URL` (in a `.env` next to `docker-compose.yml`) to the URL your household reaches, e.g.
`APP_URL=https://healthforge.your-tailnet.ts.net` — MCP tools return it so the model can link you
to the app. See [`.env.example`](.env.example) for the full list: `USDA_API_KEY` (free data.gov key,
enables USDA live search from P1), `OFF_COUNTRY` (default `us`), `MEALFORGE_URL` (enables the
recipe bridge from P5).

### Verify your install

```bash
bash scripts/verify-mcp.sh http://<host>:8091
```

This smoke-tests the MCP endpoint end-to-end: initialize, list tools, and a `tools/call` round trip.
In P0 the only tool is the `get_app_info` placeholder — the real Coach tool surface (`push_nutrition_plan`,
`push_workout_plan`, `get_weekly_summary`, `log_weight`, …) lands in P2.

## Connect your agent (from P2)

Any client that speaks MCP over streamable HTTP works — point it at `http://<host>:8091/mcp`.
For the Hermes household mesh, the coach profile's config mirrors the mealforge entry:

```yaml
mcp_servers:
  healthforge:
    transport: http
    url: http://<host>:8091/mcp
```

## Development

Requirements: Node 22 and pnpm (`corepack enable` gets you pnpm). It's an Nx monorepo: `apps/api`
(Hono + tRPC v11 + Drizzle + SQLite, serves the MCP endpoint and the built web app), `apps/web`
(React 19 + Vite + TanStack Router + Tailwind 4 + Recharts), `packages/{shared,config,ui}`.

```bash
pnpm install
pnpm dev                             # api on :3000, web on :5173 (proxies /trpc)
pnpm nx run-many -t test,build       # vitest + builds
pnpm lint                            # biome check
pnpm spec:validate                   # openspec tree consistency
```

Work is spec-driven: the master spec is the authority, `openspec/changes/` carries the per-phase
requirement deltas, and features are built test-first against those requirements.

## License

[AGPL-3.0](LICENSE) — Copyright (c) 2026 gavdevs.

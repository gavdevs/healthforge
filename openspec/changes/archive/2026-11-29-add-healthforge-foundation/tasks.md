# Tasks: add-healthforge-foundation

P0 scaffold — verified by execution for AC1–3, 5, 6; AC4 (docker compose) was not
verified on this card and is deferred to follow-up card `t_9f10edfd`. Each box
records the check that ran, or the explicit deferral.

## 1. Monorepo workspace

- [x] pnpm + nx workspace: `apps/{api,web}`, `packages/{shared,config,ui}`, scope `@healthforge/*`
- [x] Root tooling: biome (lint/format), vitest, tsconfig.base, nx.json — `pnpm lint` clean
- [x] tRPC client/server/react-query force-aligned at one version (workspace overrides)
- [x] `.env.example` (APP_URL, USDA_API_KEY, OFF_COUNTRY, MEALFORGE_URL) — no `.env` committed

## 2. apps/api

- [x] Hono on `@hono/node-server`: tRPC v11 mount + `/mcp` (streamable HTTP, stateless) + static
      web serving + health procedure
- [x] Placeholder tRPC procedure (`hello`) proving typed client wiring
- [x] Placeholder MCP tool (`get_app_info`) proving the tools/call path
- [x] better-sqlite3 + drizzle: WAL, `./data/`, boot-time migrations
- [x] Baseline migration only (`0000_baseline`, `PRAGMA user_version = 1`) — zero domain tables
- [x] vitest: migrations machinery (7 api tests passing)

## 3. apps/web

- [x] React 19 + Vite + Tailwind 4 + TanStack Router/Query + tRPC client + vite-plugin-pwa +
      Recharts dependency
- [x] Dashboard shell with placeholder nav pages: Diary / Recipes / Plans / Progress
- [x] `/` redirects to `/diary`; PWA service worker never answers `/mcp` or `/trpc`
- [x] vitest: nav contract (1 web test passing)

## 4. Tooling & deployment

- [x] `scripts/verify-mcp.sh` — initialize + tools/list + tools/call against a running instance
- [x] Multi-arch Dockerfile (node:22-bookworm-slim; buildx amd64 + arm64) + `docker-compose.yml`
      (port 8091, `./data` volume)
- [x] CI workflow: lint + test + build on push/PR

## 5. Repo hygiene

- [x] LICENSE: canonical AGPL-3.0 (gnu.org) + mealforge header pattern — 34,678
      bytes on disk, body byte-identical to mealforge's
- [x] README: what it is, architecture, quick start, master-spec link, license
- [x] Master spec snapshotted into `docs/healthforge-spec-2026-11-29.md`
- [x] Git initialized on `main` with atomic conventional commits
- [ ] AGENTS.md / opencode.json — blocked on interactive owner approval (platform guard on
      agent-instruction files); tracked for a follow-up session

## Verification evidence

- `pnpm lint` — biome check clean
- `pnpm test` — api 7 passed, web 1 passed
- `pnpm build` — api tsup + web tsc/vite builds succeed
- `bash scripts/verify-mcp.sh http://localhost:3000` — all checks passed (dev)
- Browser: dashboard renders Diary/Recipes/Plans/Progress nav + live tRPC hello message
- Docker compose — NOT verified on this card: `docker compose up -d --build` never
  ran (daemon inaccessible to the worker: `/var/run/docker.sock` is root:docker,
  group empty; no sudo/podman). AC4 is deferred to follow-up card `t_9f10edfd`
  (owner: `sudo usermod -aG docker gav` + fresh session); no :8091 host-curl
  evidence exists on this card.

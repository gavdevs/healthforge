# Design: add-healthforge-foundation

## Context

Greenfield scaffold. Every decision below mirrors the mealforge pattern repo
(`/home/gav/Projects/mealforge`, inspected 2026-11-29) unless the master spec says otherwise —
the point of P0 is that the deploy path, testing tooling, MCP wiring, and PWA approach are
already proven in production for the household.

## Goals / Non-Goals

- Goals: runnable skeleton, spec- and factory-native, all six P0 acceptance criteria verifiable
  by execution.
- Non-Goals: any feature. No domain tables, no food-API clients, no real MCP tools, no GitHub
  publishing (owner decision pending).

## Decisions

| Decision                                                                 | Rationale                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pnpm + nx, `apps/{api,web}`, `packages/{shared,config,ui}`               | mealforge's exact layout (master spec §4); muscle memory + shared tooling.                                                                                                                                                        |
| Hono single process: tRPC + MCP + static web from one port               | mealforge pattern; one container, one SQLite file (spec NFR-5).                                                                                                                                                                   |
| MCP: stateless streamable-HTTP, fresh `McpServer` per request            | mealforge pattern — concurrent client calls can't interleave.                                                                                                                                                                     |
| tRPC pins force-aligned at one version via workspace overrides           | tRPC packages pin each other as exact peers; mealforge's lockfile is aligned the same way.                                                                                                                                        |
| Baseline migration = `PRAGMA user_version = 1`, no tables                | "Baseline migration file only — no domain tables yet." A statement-empty SQL file is rejected by better-sqlite3; a pragma-only baseline proves the journal → migrator → `__drizzle_migrations` pipeline without inventing schema. |
| Placeholder tRPC procedure `hello` + placeholder MCP tool `get_app_info` | Prove the two client wirings end-to-end (dashboard renders the message; verify-mcp.sh does a tools/call round trip) without smuggling features into P0. Both are explicitly marked as P0 placeholders.                            |
| Port 8091 host-side                                                      | mealforge's sibling on the same host (mealforge holds 8090); container stays on 3000.                                                                                                                                             |
| Dockerfile: node:22-bookworm-slim, multi-stage, pruned prod node_modules | mealforge pattern (glibc prebuilt better-sqlite3; buildx produces amd64 + arm64).                                                                                                                                                 |
| PWA service worker denylists `/mcp` and `/trpc`                          | mealforge pattern — a cached diary is worse than a slow one.                                                                                                                                                                      |
| `@fission-ai/openspec` as a root devDependency                           | Repo-native `pnpm spec:validate` (acceptance #6) without a global install.                                                                                                                                                        |
| Biome resolved to 2.6.x with `$schema` updated                           | mealforge pins `^2.5.2`; the same range resolves to 2.6.9 today, which additionally lints SVG files — the app icon carries a `<title>` instead of suppressing the rule.                                                           |

## Risks / Trade-offs

- **Local node skew:** the repo targets Node 22 (README/Docker/CI, mirroring mealforge), but the
  dev machine's mise default is Node 26 — `better-sqlite3`'s prebuilt binary is ABI-bound, so
  switching node majors locally requires one `pnpm rebuild better-sqlite3`. Docker and CI are
  unaffected (pinned node 22).
- **No AGENTS.md yet:** the platform's agent-instruction-file guard requires interactive owner
  approval to write `AGENTS.md`/`opencode.json`-style files, unavailable in a headless run. The
  owner can add mealforge-style agent docs in an interactive session; conventions live in this
  tree and the README meanwhile.

## Migration Plan

None — greenfield. The `0000_baseline` migration establishes the journal so P1's first domain
migration appends as `0001`.

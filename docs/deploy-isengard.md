# Deploying HealthForge on Isengard (v1)

The reference deployment: one container, image built by CI, SQLite + photos on
a direct-NVMe appdata mount, tailnet-only. Deployed 2026-11-30.

**Where:** Isengard (Unraid, `192.168.68.60`), Dockge stack
`/mnt/user/appdata/dockge/stacks/healthforge/` (compose file is
`docker-compose.yml` — Dockge accepts either name).
**Image:** `ghcr.io/gavdevs/healthforge:latest` — built by the checks-gated
publish lane added in `6799e13`. First deploy `sha256:dc353645…`; the live
digest moves with each promoted release (P12, 2026-11-30:
`sha256:0ccf517609583bfb65dc6e1d30144338f9bedc184575f244744aa9ed5e0c8e70`).
**Reach:** `https://healthforge.chameleon-chimaera.ts.net` — the TSDProxy tsnet
node, publicly-trusted Let's Encrypt cert, reachable from any tailnet device
(Light Phone included). `http://isengard:8091` (MagicDNS + host port) keeps
serving the same container on the LAN. No public URL, no Cloudflare tunnel —
deliberate, unlike mealforge.
**Data:** `/mnt/cache/appdata/healthforge/data` → `/app/data` (DB + `photos/`).

## The stack file (`docker-compose.yml`)

```yaml
services:
  healthforge:
    image: ghcr.io/gavdevs/healthforge:latest
    container_name: healthforge
    restart: unless-stopped
    ports:
      - "8091:3000"
    labels:
      tsdproxy.enable: "true"
      tsdproxy.name: healthforge
      tsdproxy.port.1: 443/https:3000/http
    environment:
      - TZ=${TZ:-America/Denver}
      - APP_URL=${APP_URL}
      - USDA_API_KEY=${USDA_API_KEY:-}
      - FATSECRET_CLIENT_ID=${FATSECRET_CLIENT_ID:-}
      - FATSECRET_CLIENT_SECRET=${FATSECRET_CLIENT_SECRET:-}
      - OFF_COUNTRY=${OFF_COUNTRY:-us}
      - MEALFORGE_URL=${MEALFORGE_URL}
    volumes:
      - /mnt/cache/appdata/healthforge/data:/app/data
    networks:
      - dockernet

networks:
  dockernet:
    external: true
```

`.env` beside it:

```dotenv
APP_URL=http://isengard:8091
TZ=America/Denver
USDA_API_KEY=<free data.gov key>
FATSECRET_CLIENT_ID=<client id from platform.fatsecret.com>
FATSECRET_CLIENT_SECRET=<client secret — shown once>
OFF_COUNTRY=us
MEALFORGE_URL=http://mealforge:3000
```

The three food-data key slots are independent: `USDA_API_KEY` (generic foods,
lab data), `FATSECRET_CLIENT_ID`/`FATSECRET_CLIENT_SECRET` (the third source,
label data), and no key at all for Open Food Facts. Empty FatSecret keys remove
the source entirely — the app runs exactly as it did before P8. See
`docs/fatsecret.md` for the whitelist/Premier caveats.

## Offline food packs (P14)

The data mount carries `data/packs/` beside the DB and `photos/`:
`food-index.sqlite.gz`, `usda-gtins.sqlite.gz`, and `pack-manifest.json`. The
weekly `food-index` workflow publishes rebuilt artifacts as release assets; pull
them on the host at deploy (or any time) — _outside_ the container, then the
loader picks them up on the next restart:

```bash
# from a checkout on the host (Node 22)
pnpm install --frozen-lockfile
pnpm --dir apps/api exec tsx ../../scripts/update-packs.ts \
  --dir /mnt/cache/appdata/healthforge/data/packs
# then recreate so the boot-time verification re-runs
ssh isengard "docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && docker compose up -d --force-recreate'"
```

Every file is verified against the release manifest before a single rename; a
failed digest aborts and leaves the previous packs serving. A verified-but-old
pack keeps serving — check the Data page's _Offline food layer_ block for its
build date and USDA dataset versions.

## Exact commands

The Unraid host has **no `docker compose` CLI** — every compose command goes
through the Dockge container (it mounts the stacks dir at the same path):

```bash
# first deploy / update after the host pulls nothing (image lane: pull + recreate)
ssh isengard "docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && docker compose pull && docker compose up -d'"

# after an .env or compose change — Restart does NOT reload env, recreate does
ssh isengard "docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && docker compose up -d'"

# build straight from a checkout instead of the published image
ssh isengard "docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && docker compose up -d --build'"

# verify
curl -s -o /dev/null -w '%{http_code}\n' http://isengard:8091/trpc/health
bash scripts/verify-mcp.sh http://isengard:8091     # WRITES — see below
```

No source lives on the box: the image lane means an update is `git push` →
CI → `compose pull && up -d`.

## Quirks this deployment must keep

1. **`TZ` is load-bearing.** The image has no timezone, so a UTC container
   dates diary entries by UTC — an evening Denver log (after 17:00 MST) lands
   on _tomorrow's_ diary day. `TZ=America/Denver` in the stack env is the fix;
   verified live (`docker exec healthforge date` → MST, `log_food` → today's
   date). This artifact is visible in the dev-verification rows left behind on
   2026-12-01 (see _Current contents_ below).
2. **An empty `USDA_API_KEY` means "USDA disabled", not "use the default".**
   The app deliberately treats a blank key as off; live USDA search then
   returns nothing and looks broken. Ship a real key (free data.gov) or
   `DEMO_KEY`. Open Food Facts is a separate upstream and was 503ing on its
   own side during the deploy — the app degrades to cache-only search, by
   design, so a dead OFF is not a broken install.
   **Key tiers matter (P11):** `DEMO_KEY` allows 30 requests/hour and 50/day;
   a free data.gov key allows 1,000 requests/hour. Under DEMO_KEY a day of
   browsing exhausts the budget, FDC answers `HTTP 429 OVER_RATE_LIMIT`, and
   the UI says so instead of hiding the source. Cached USDA foods keep
   searching and selecting from the local cache; only uncached USDA picks
   fail, with the rate-limit message. Ship a real data.gov key for daily use.
3. **`MEALFORGE_URL` is container-to-container over `dockernet`** —
   `http://mealforge:3000`, not the public `https://meals.loosewire.dev`.
   Set → the MCP surface is 40 tools (both bridge tools); unset → 38, never a partial surface.
4. **USDA DNS on this box** (`api.nal.usda.gov` historically not resolving via
   the host resolver) is already handled in the client by its DNS-over-HTTPS
   fallback — no host DNS change is needed for the deployment, and none was
   made. `USDA_API_BASE` remains available for unusual setups only.
5. **Ports:** 8091 (mealforge is 8090). Both containers can run side by side;
   mealforge is on Cloudflare Tunnel, healthforge is not.
6. **Backups:** the data dir is under `/mnt/cache/appdata/`, so Unraid's
   `appdata.backup` plugin covers it, and the documented story stays "copy the
   data dir" (DB + `photos/` in one folder). A DB directly on `/mnt/user`
   (FUSE) would be a corruption risk — never move it there.
7. **FatSecret needs its IP whitelisted** — tokens are only issued to IPs on the
   application's list, and the first API call from anywhere else answers
   `error 21: Invalid IP address detected`. Whitelist Isengard's public egress
   IP in the FatSecret console; the app names the missing whitelist in the UI
   rather than failing silently. Barcode lookup is Premier-scoped: since Premier
   Free was granted (2026-12-01) the lane is FatSecret-first, and on a Basic key
   FatSecret reports "missing scope" as an unavailable source (not an error into
   the diary) while OFF answers.

## Front door: TSDProxy (live)

The stack carries the house TSDProxy labels, so a tsnet node named
`healthforge` answers `https://healthforge.chameleon-chimaera.ts.net` with a
real Let's Encrypt certificate (minted 2026-12-01, valid to 2027-03-01).
`APP_URL` points at that https URL, so `get_app_info` hands the coach the
secure link.

**A new `tsdproxy.name` needs a one-time interactive Tailscale login** — there
is no auth key in TSDProxy's env, so adding a _new_ hostname will stall until
the owner approves it, and the proxy only picks the approval up on its next
configuration cycle. That was the whole "https does not answer" episode: the
labels were correct, the node was `NeedsLogin`, and one owner click plus a
cycle fixed it. Order of operations for any future hostname:

```bash
# 1. the login URL (a new one appears on each attempt)
ssh isengard "docker logs TSDProxy 2>&1 | grep 'login.tailscale.com' | tail -1"
# 2. after the owner approves, confirm authentication + certificate in the log
ssh isengard "docker logs TSDProxy 2>&1 | grep -E 'NeedsLogin|TLS certificate generated' | tail -5"
# 3. point APP_URL at the https name and recreate (Restart does not reload env)
ssh isengard "docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && sed -i \"s|^APP_URL=.*|APP_URL=https://healthforge.chameleon-chimaera.ts.net|\" .env && docker compose up -d'"
```

## Verification performed (2026-11-30)

| Check                                                 | Result                                                                                                                                                                              |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker compose up -d` (image lane), container health | `Up (healthy)`                                                                                                                                                                      |
| Dashboard `/` and `/trpc/health`                      | 200 / 200                                                                                                                                                                           |
| `scripts/verify-mcp.sh http://isengard:8091`          | **full suite PASS** — 20-tool surface, bridge tools live, plan lifecycle, week gate                                                                                                 |
| 18-tool surface with `MEALFORGE_URL` unset            | proved on a scratch container of the same image (port 8099, tmpfs data, torn down): 18 tools, no bridge tools                                                                       |
| Live MCP write → diary                                | `log_food` "Deploy smoke test oats" (320 kcal) → `/trpc/diary.getDay` and the web Diary render it                                                                                   |
| Export round-trip                                     | `data.export` from production (v1 envelope, photo-metadata fence) imported into a scratch container: 2 diary entries + weight/plans/water/fasts restored, day view renders 820 kcal |
| Bridge reachability                                   | `mealforge:3000` from inside the container → 200                                                                                                                                    |

### Final pass after the https front door went live (2026-12-01)

| Check                                                               | Result                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `https://healthforge.chameleon-chimaera.ts.net/` and `/trpc/health` | **200 / 200**                                                                                                                                                                                                                                                                                                                  |
| TLS                                                                 | `CN=healthforge.chameleon-chimaera.ts.net`, issuer `Let's Encrypt YE1`, `Dec 1 01:35:22 2026 → Mar 1 03:35:21 2027`                                                                                                                                                                                                            |
| MCP over https: `initialize` / `tools/list`                         | 200; **40 tools**, both bridge tools; `get_app_info.appUrl = https://healthforge.chameleon-chimaera.ts.net`                                                                                                                                                                                                                    |
| Container (current digest)                                          | `ghcr.io/gavdevs/healthforge:latest` = `sha256:0ccf5176…` (P12), `Up (healthy)`, restart count 0, `TZ=America/Denver` (`docker exec healthforge date` → MST)                                                                                                                                                                   |
| Data mount                                                          | bind `/mnt/cache/appdata/healthforge/data → /app/data` (DB + WAL + `photos/`)                                                                                                                                                                                                                                                  |
| `verify-mcp.sh` on the deployed digest                              | **exit 0, 55 checks PASS** — run against a scratch container of the same image (`--network dockernet`, port 8092, `--tmpfs /app/data`, torn down) so production's diary stayed untouched                                                                                                                                       |
| Live MCP write over https                                           | `log_food` "Deploy verify — https front door" (120 kcal, snack) → `diary.getDay` returns it and the browser Diary renders **120 kcal / 1,500 ml** on 2026-11-30                                                                                                                                                                |
| Export round-trip, re-run on the deployed digest                    | `data.export` over https (28.8 KB, `format: healthforge-export`, `version: 1`, photo-metadata fence) → `data.import` into a scratch container of the same image: 15 foods, 1 diary entry, 1 weigh-in, 3 nutrition plans, 3 workout blocks, 1 fast, 4 water rows restored; that container's day view renders the 120 kcal entry |
| Data page over https                                                | `/data` renders export + import with the three-source attribution                                                                                                                                                                                                                                                              |
| `http://isengard:8091`                                              | still 200 — the port path remains a working LAN entry point                                                                                                                                                                                                                                                                    |

`verify-mcp.sh` **writes**, so it was run against production only after the DB
was confirmed empty, and every re-run since has gone to a scratch container of
the deployed image rather than to the live diary. Note: it is not safely
repeatable against a used DB — its water assertion expects a cold day (a
leftover glass makes it fail on totals, not on a bug).

## Current contents / resetting to empty

The production DB currently holds verification residue only, all dated
**2026-11-30** (the `TZ` fix is live, so nothing leaks onto tomorrow's diary
day): 1 diary entry ("Deploy verify — https front door", 120 kcal, snack,
id 5), 1 weigh-in (79.9 kg), 4 water rows (1,500 ml), 3 nutrition plans and 3
workout blocks in history, 1 fast, 15 cached foods, 1 recipe + 12 ingredient
mappings. Earlier `verify-mcp.sh` rows were cleared when the DB was last reset;
the entries above are what remain.

To start the owner's real diary from empty:

```bash
ssh isengard "docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && docker compose down' && rm -rf /mnt/cache/appdata/healthforge/data/* && docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && docker compose up -d'"
```

Migrations run on boot; the DB is recreated empty. An export taken first can be
restored from the Data page, or the owner can simply start logging.

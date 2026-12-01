# Deploying HealthForge on Isengard (v1)

The reference deployment: one container, image built by CI, SQLite + photos on
a direct-NVMe appdata mount, tailnet-only. Deployed 2026-11-30.

**Where:** Isengard (Unraid, `192.168.68.60`), Dockge stack
`/mnt/user/appdata/dockge/stacks/healthforge/` (compose file is
`docker-compose.yml` — Dockge accepts either name).
**Image:** `ghcr.io/gavdevs/healthforge:latest`
(`sha256:dc353645bcb8fbb0185ee66ada84a0abaee7e81ebeae6e90b9837416590c9d71`,
built by the checks-gated publish lane added in `6799e13`).
**Reach:** `http://isengard:8091` (tailnet MagicDNS + host port). No public URL,
no Cloudflare tunnel — deliberate, unlike mealforge.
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
   Set → the MCP surface is 20 tools (both bridge tools); unset → 18, never 19.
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
   rather than failing silently. Barcode lookup is Premier-scoped, so on Basic
   the barcode lane stays OFF-first and FatSecret reports "missing scope" as an
   unavailable source (not an error into the diary).

## Front door: TSDProxy (owner action outstanding)

The stack carries the house TSDProxy labels, so a tsnet node named
`healthforge` exists and wants `https://healthforge.chameleon-chimaera.ts.net`.
**A new `tsdproxy.name` needs a one-time interactive Tailscale login** — there
is no auth key in TSDProxy's env. Until the owner approves it, that hostname
does not answer; `http://isengard:8091` serves the app fully in the meantime.

```bash
# the login URL (a new one appears on each attempt)
ssh isengard "docker logs TSDProxy 2>&1 | grep 'login.tailscale.com' | tail -1"
# after approval: confirm the node is up, then point APP_URL at https
ssh isengard "docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && sed -i \"s|^APP_URL=.*|APP_URL=https://healthforge.chameleon-chimaera.ts.net|\" .env && docker compose up -d'"
```

`APP_URL` is `http://isengard:8091` today **on purpose** — it is what MCP's
`get_app_info` hands to the coach so the chat can link the owner to a working
page. Flip it to the https tailnet URL in the same step the node goes live.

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

`verify-mcp.sh` **writes**, so it was run against production only after the DB
was confirmed empty. Note: it is not safely repeatable against a used DB — its
water assertion expects a cold day (a leftover glass makes it fail on totals,
not on a bug).

## Current contents / resetting to empty

The production DB currently holds verification rows only, all dated **2026-11-30**
(the `TZ` fix is live, so nothing leaks onto tomorrow's diary day): the
`verify-mcp.sh` cold run (quick entry "verify ramen" 500 kcal, a weigh-in, two
nutrition plans + history, two workout blocks, one fast, 2 × 500 ml water) plus
one `log_food` smoke entry ("Deploy smoke test oats", 320 kcal) and one 250 ml
`log_water` — 820 kcal and 1,250 ml on today's diary.

To start the owner's real diary from empty:

```bash
ssh isengard "docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && docker compose down' && rm -rf /mnt/cache/appdata/healthforge/data/* && docker exec dockge sh -c 'cd /mnt/user/appdata/dockge/stacks/healthforge && docker compose up -d'"
```

Migrations run on boot; the DB is recreated empty. An export taken first can be
restored from the Data page, or the owner can simply start logging.

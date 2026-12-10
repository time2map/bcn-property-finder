# Deployment on the VPS

The whole system runs on one VPS: the static frontend, the edge API and OTP2 (isochrones, feature 059).
This replaces the old GitHub Pages hosting. One-time setup below; after that, every push to `main`
deploys automatically (`.github/workflows/deploy.yml`).

## Architecture on the server

```
                    ┌─────────────────────────── VPS (Ubuntu 26.04, 2 vCPU / 4 GB) ──┐
 https://livability ──►  Caddy :443 ──► /opt/livability/www (static frontend, rsync) │
 https://otp.time2map ─►  Caddy :443 ──► edge API :8787 ──► OTP2 :8080 (graph.obj)   │
                    │        (only /otp/traveltime/isochrone is proxied; the rest 404)│
                    └──────────────────────────────────────────────────────────────────┘
```

- **Caddy** terminates TLS (Let's Encrypt, automatic) and serves the frontend.
- The **edge API** (`backend/api/`) caches isochrones on disk, rounds origins to ~50 m, rate-limits
  per IP (10/min) and caps concurrent OTP calls. OTP2 has no public port at all.
- The **OTP graph** is rebuilt weekly from fresh GTFS (TMB, FGC, Rodalies) and OSM by
  `deploy/update-graph.sh` (cron, Monday 03:23), which also wipes the isochrone cache.

## One-time setup

### 1. Buy the server

What we run on (bought 2026-12): IONOS VPS, **2 vCores / 4 GB RAM / 120 GB NVMe, Ubuntu 26.04 +
Docker** (the image ships Docker CE, `bootstrap.sh` skips the install), EU datacenter, ~10 €/mo.
This is the minimum tier: OTP runs with `-Xmx2g` and the graph build stops OTP first
(`update-graph.sh`), so build and serving never compete for RAM. If traffic grows, resize to
4 vCPU / 8 GB and raise the heap to `-Xmx4g` in `deploy/docker-compose.yml` (the official OTP
image is amd64-only, which IONOS is).

### 2. DNS

In the time2map.com DNS zone, point both names at the server IP (A records; AAAA if you get IPv6):

```
livability.time2map.com   A   <server IP>
otp.time2map.com          A   <server IP>
```

Remove the old GitHub Pages records for `livability` (CNAME to `<owner>.github.io`) at the same time,
and disable GitHub Pages in the repo settings (Settings → Pages) after the first successful VPS deploy.

### 3. GitHub secrets

Repo Settings → Secrets and variables → Actions:

| Secret | Value |
|---|---|
| `VPS_HOST` | server IP or hostname |
| `VPS_USER` | SSH user (e.g. `root` or a sudo user) |
| `VPS_SSH_KEY` | private key (ed25519) whose public half is in the user's `authorized_keys` |
| `VITE_TMB_APP_ID` / `VITE_TMB_APP_KEY` | already there (metro layer) |
| `VITE_GEOAPIFY_API_KEY` | already there (address search) |

### 4. Bootstrap the server

```bash
# as root on the server
mkdir -p /opt/livability
# copy deploy/bootstrap.sh over (scp) and run it
bash bootstrap.sh
# it asks for /opt/livability/.env — create it with the TMB GTFS credentials:
printf 'TMB_APP_ID=...\nTMB_APP_KEY=...\n' > /opt/livability/.env
chmod 600 /opt/livability/.env
bash bootstrap.sh   # again: installs Docker, ufw, dirs, the weekly cron
```

### 5. First deploy

Push to `main` (or run the workflow manually). It builds the frontend, rsyncs `www/`, `api/`,
`docker-compose.yml`, `Caddyfile`, `update-graph.sh` and the OTP configs, then starts the stack.

OTP has no graph yet and will restart-loop — that's expected. Build it once:

```bash
ssh <user>@<server>
/opt/livability/update-graph.sh        # downloads GTFS + OSM, builds the graph, restarts everything
```

### 6. Verify

```bash
curl -s https://livability.time2map.com/ | head -3                 # the HTML shell
curl -s "https://otp.time2map.com/otp/traveltime/isochrone?location=41.387,2.170&cutoff=PT30M&modes=WALK,TRANSIT&time=2026-12-14T09:00:00%2B01:00" | head -c 200
# second identical call should come from the cache (faster; x-cache: hit in the headers)
curl -sI "https://otp.time2map.com/otp/traveltime/isochrone?location=41.387,2.170&cutoff=PT30M&modes=WALK,TRANSIT" | grep -i x-cache
```

Then open the site, draw a daily-trip isochrone and check it renders.

## Operations

| Task | How |
|---|---|
| Logs | `docker compose logs -f caddy api otp` in `/opt/livability` |
| Graph rebuild now | `/opt/livability/update-graph.sh` (a few minutes of OTP downtime) |
| Graph rebuild log | `/var/log/livability-graph.log` (weekly cron) |
| Clear the isochrone cache | `rm -rf /opt/livability/cache/* && docker compose restart api` |
| Tune the API | env vars in `deploy/docker-compose.yml` (`RATE_LIMIT_PER_MINUTE`, `MAX_CONCURRENT_UPSTREAM`, …; see `backend/api/lib/config.mjs`) |
| Roll back the frontend | re-run an older workflow run (Actions → Deploy to the VPS → Re-run) |

## Notes

- **Legal:** the isochrone is computed from TMB / FGC / Rodalies GTFS. TMB terms are accepted (the
  licence is tied to the app named in the TMB application — update it if the product changes); the
  Renfe/Rodalies terms are still to verify (`docs/DATA_LICENSES.md`, 3.4).
- **Forks** build and test in CI but don't deploy (the deploy job is gated on the upstream repo).
- The old Pages workflow is gone; `frontend/public/CNAME` is kept only so a fork can still publish
  to Pages by hand if it wants to.

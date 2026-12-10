# 059 — Edge API for the personal mode: isochrone cache in front of OTP2

**Status:** the isochrone half is implemented and deployed (2026-12-08). The vision proxy
(`POST /parse-listing`) is **not built** — the screenshot flag stays off and the Anthropic key never
leaves the developer's machine.

## Problem

The isochrone needs OpenTripPlanner 2, which cannot be public as is: an isochrone costs ~0.5–2 s of
CPU per request, OTP has no cache, no rate limit and no auth. This file used to be a design-only
note; it is now the deployed design.

## What was built

- **`backend/api/`** — a zero-dependency Node 22 service ("edge API") that speaks the OTP isochrone
  shape, so `services/otp.ts` did not change: `VITE_OTP_URL` simply points at it
  (`https://otp.time2map.com` in production).
  - `GET /otp/traveltime/isochrone` only; everything else is 404 (Caddy enforces the same).
  - The origin is rounded to a ~50 m grid (`ROUND_GRID_DEG=0.0005`) and the cutoff to 5 minutes
    (clamped 5–120), so clicks near each other share a cache entry.
  - Two-level cache (memory + disk, `CACHE_DIR`): TTL 7 days as a backstop, 200 MB cap with
    oldest-first eviction. The weekly graph rebuild wipes it (`deploy/update-graph.sh`).
  - Rate limit 10 req/min per IP (429), at most 2 concurrent OTP calls with a bounded queue
    (503 when full), 60 s upstream timeout (504), upstream errors map to 502.
  - The polygon is simplified (Ramer–Douglas–Peucker) until the response fits 50 KB.
  - CORS allows only `https://livability.time2map.com`.
  - Tests: `node --test` in `backend/api/test/` (cache key rounding, rate limit, upstream error
    mapping, concurrency — the cases this file asked for). They run in the deploy workflow.
- **On the VPS** (`deploy/docker-compose.yml`): OTP2 has no public port; only Caddy is exposed, and
  it proxies just the isochrone path to the API. Setup and operations: `docs/DEPLOYMENT.md`.

## Still not built (from the original design)

- `POST /parse-listing` — the server-side Anthropic proxy with a captcha and size limits. Until it
  exists, `VITE_FEATURE_SCREENSHOT` stays off everywhere public.
- The r5py precomputed travel-time grid alternative — reconsider only if measured demand outgrows
  the cache hit rate.
- Pins stay in localStorage; nothing user-specific is stored server-side (unchanged).

## Legal note

The public isochrone is computed from TMB / FGC / Rodalies GTFS — see `docs/DATA_LICENSES.md` 3.4
(TMB accepted; Renfe/Rodalies terms still to verify).

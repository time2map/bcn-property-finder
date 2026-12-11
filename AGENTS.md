# AGENTS.md — Barcelona Livability Map (bcn-property-finder)

Guidance for AI coding agents working in this repository. Assume no prior knowledge of the project.

## Project overview

An interactive map of Barcelona and its metropolitan area (AMB) that colours every residential
building (~174k, from Catastro) by how well it meets the user's own conditions: walkability, noise,
city-core access, price, building age, residents' opinion, with penalties for flood and wildfire
risk. Clicking a building opens a card with details; "best zones" can be drawn and exported as
Idealista searches. Public beta: https://livability.time2map.com

One codebase, two modes, separated by build-time feature flags:

- **Public map** (deployed, static + edge API): everything is precomputed offline and served as static files;
  scores are computed in the browser, so changing a setting recolours all buildings with no server. The
  commute isochrone is public too: OTP2 on the VPS behind the edge API (`backend/api/`, feature 059).
- **Personal comparison mode** (local only): candidate-apartment pins, screenshot/HTML import of listings.
  Needs a backend and API keys.

Authoritative docs live in `docs/`:

- `docs/PROJECT_BRIEF.md` — product goals, user flows, the scoring model in plain terms
- `docs/ARCHITECTURE.md` — repository layout, every module, data pipeline, scoring, ENV, external services (kept in sync with the code; if code and doc disagree, the code wins — fix the doc)
- `docs/DESIGN.md` — design tokens, layout, map colours
- `docs/FEATURE_FLAGS.md` — what is gated, what is public
- `docs/DATA_LICENSES.md` — every data source, its licence, and open legal risks (check **before** adding a data source)
- `docs/TRANSLATING.md` — i18n rules
- `docs/ROADMAP.md`, `docs/features/` — one file per feature (see naming convention below)

## Tech stack

- **Frontend:** React 19 + Vite 8 + TypeScript 5.6, MapLibre GL 6, Mantine 9, Zustand 5, i18next,
  `pmtiles`, `h3-js`, Turf, `terra-draw`. Tests: Vitest + Testing Library + jsdom.
- **Backend:** OpenTripPlanner 2.5.0 via Docker Compose (isochrone/routing, port 8080) + the edge API (`backend/api/`, Node 22, zero deps). Deployed on the VPS; locally backs the personal mode.
- **Offline data pipeline:** Python scripts in `scripts/` (geopandas/pandas/pandana stack) plus shell and Node helpers.
- **Basemap:** own copy of the ICGC context map style (`frontend/public/basemap/icgc-standard.json`), OpenFreeMap fallback.
- **Deploy:** own VPS via GitHub Actions (rsync over SSH); see `docs/DEPLOYMENT.md`.

## Repository layout

```
frontend/                 React SPA — all runtime code (src/components, hooks, services, store, workers, i18n, locales)
  public/data/            precomputed data files (committed, ~88 MB: PMTiles, score blobs, JSON)
  scripts/                build-time Node scripts (area ranks, share images, bundle check, score audit)
backend/                  OTP2 via docker-compose.yml (local); api/ = edge API (Node, zero deps, node --test);
                          otp/ holds configs (committed) and data (gitignored)
deploy/                   production stack for the VPS: docker-compose (caddy+api+otp), Caddyfile, bootstrap.sh,
                          update-graph.sh (weekly GTFS/OSM + OTP graph rebuild)
scripts/                  offline data pipeline (Python); tests: scripts/test_*.py (unittest)
data/                     raw and intermediate datasets (gitignored entirely)
docs/                     product and technical docs (see above); features/ = per-feature files
seo/                      keyword research
.github/workflows/deploy.yml   build + rsync to the VPS on every push to main
CLAUDE.md                 companion agent-instructions file (workflow rules; keep consistent with this file)
```

## Commands

### Frontend (run from `frontend/`)

```bash
npm install
npm run dev             # dev server on http://localhost:5173
npm test                # vitest run --coverage
npm run lint            # eslint
npm run typecheck       # tsc -b --noEmit
npm run build           # tsc + vite build + build-area-start.mjs + build-share-images.mjs
npm run check:bundle    # enforces initialJsGzipKB budget from package.json (551 KB gzip)
npm run audit:score     # score audit over the data files; run after every data rebuild or default change
npm run update:basemap  # refresh the copied ICGC style
```

Copy `frontend/.env.local.example` to `frontend/.env.local` for local dev.

### Edge API (`backend/api/`)

```bash
cd backend/api && npm test    # node --test; no dependencies to install
```

### Backend (OTP2, only needed for the personal mode)

```bash
cd backend && docker compose up -d    # OTP2 on http://localhost:8080 (needs backend/.env with TMB keys)
cd backend && docker compose down
```

### Offline data pipeline (`scripts/`)

Python scripts run in a local venv with x86_64 wheels: `arch -x86_64 .venv-livability/bin/python scripts/<name>.py`
(some run with `uv run --with …` — see each script's docstring). Inputs/outputs under `data/` (gitignored);
outputs to `frontend/public/` are committed. Pipeline tests are unittest:

```bash
arch -x86_64 .venv-livability/bin/python -m unittest scripts/test_<name>.py
```

The building-index pipeline has a fixed order (prepare_buildings → fetch_* → building_exposure →
building_access → prices → build_neighbourhood_vibe → build_building_tiles); see `docs/ARCHITECTURE.md`.

## Architecture essentials

- **Static-first:** all public functionality is served as static files (`frontend/public/data/*`).
  The browser loads `buildings-meta.json` + `buildings-scores.bin.gz` (+ positions on demand) and
  scores all buildings locally; scoring runs in a Web Worker (`src/workers/score.worker.ts`).
- **Match score:** each condition scores 100 when met, falling linearly to 0 past a fall-off; the
  final score is the mean over the enabled conditions, then climate-risk penalties multiply it.
  Details and defaults: `docs/ARCHITECTURE.md`, "Match score on buildings".
- **Feature flags** are read in `frontend/src/features.ts` from `VITE_FEATURE_*` env vars
  (`=== 'true'`); they are build-time values. `.env.test` turns every flag on so tests cover gated code.
- **Versioned data URLs:** data files are fetched as `data/<name>?v=<hash>` (hash of contents, set as
  `VITE_DATA_VERSION` by `vite.config.ts`). Never fetch them without the version.
- **Layer order:** map layers are stacked by `frontend/src/components/Map/layerOrder.ts`; always add
  layers through `addLayerOrdered`.
- **Bundle budget:** initial JS must stay under `bundleBudget.initialJsGzipKB` in
  `frontend/package.json`; `npm run check:bundle` runs in the deploy workflow. Keep heavy code
  (h3-js, turf union/difference/buffer, best zones, isochrone, pins) out of start-up modules; load
  on demand. Nothing outside the `Map` tree may import `maplibre-gl` at runtime (types only).
- **Performance patterns:** heavy start-up work waits for the first paint (`afterFirstPaint` in
  `services/firstPaint.ts`); layers that are off at start set up when first shown; labels use one
  font (`MAP_TEXT_FONT`).
- **State:** Zustand (`store/index.ts` plus `pinsStore`, `exclusionsStore`, …). Settings persist in
  localStorage (`bcn_*` keys) and in the shareable URL parameter `c` (`services/urlConfig.ts`).
- **Data attribution:** `services/dataSources.ts` is the single registry of data sources;
  `dataSources.test.ts` fails when a layer with an `attribution` has no entry. Adding a data source
  means updating it, `docs/DATA_LICENSES.md`, and the `legal.json` locale texts.

## Development workflow and conventions

- **Feature files:** each feature has a file in `docs/features/`. Not implemented → `TODO-NNN-name.md`;
  implemented → drop the prefix; dropped → `DEPRECATED-` prefix with a status line (date + reason).
  When changing a feature's implementation, update its feature file.
- **Test-first:** write tests before code; run `npm test` after every change.
- **UI language:** all UI text is English (source language; `es`/`ca` translations exist). Code never
  contains a sentence — only i18n keys (`t('…')`); texts live in `frontend/src/locales/<lang>/<ns>.json`.
  Follow `docs/TRANSLATING.md` (never change keys, keep `{{placeholders}}`, plurals per CLDR).
- **ENV defaults:** any new default that affects calculation results goes into env variables and the
  corresponding `.env` file (`.env.local.example`, `.env.production`, `.env.test`).
- **Plan/chat mode:** explain plans in Russian (project owner's convention, from `CLAUDE.md`).
- **Git:** never commit or push unless explicitly asked. Always `git add` new files (unless gitignored).
- **Secrets:** API keys live in env files / CI secrets, never in code. The Anthropic SDK is stubbed
  out of the bundle unless `VITE_FEATURE_SCREENSHOT` is on (`vite.config.ts`); the key must never
  reach the public bundle.

## Definition of Done

A feature is not complete until all of the following pass:

1. Unit tests cover all new business logic (≥ 80% coverage target).
2. At least one integration test covers the happy path.
3. `npm test` — all tests green, including existing ones.
4. `npm run lint` — no errors.
5. `npm run typecheck` — no errors.
6. Manually verified via `npm run dev` (for UI features).

If any step fails, do not report "done" — show the failure output and propose a fix plan.

## Testing strategy

- **Frontend:** Vitest + Testing Library + jsdom (`src/test/setup.ts`, `src/test/fakeVectorMap.ts`);
  tests are colocated (`*.test.ts(x)`). `.env.test` enables all flags.
- **Pipeline:** `scripts/test_*.py` (Python unittest).
- **Build-time scripts:** Node tests too (e.g. `frontend/scripts/bundleSize.test.mjs`).
- **Score audit:** `npm run audit:score` after every data rebuild or default change; it exits 1 when
  a condition is met by < 5% of homes or nothing meets all conditions.
- **Playwright (via MCP, `.mcp.json`):** run only when a new feature is fully implemented or an
  existing one changed substantially, and only for the affected component(s) — never a full
  system-wide pass for small changes.

## Deployment

- Production is our own VPS at https://livability.time2map.com (Caddy + edge API + OTP2 from `deploy/`;
  one-time setup and operations: `docs/DEPLOYMENT.md`). Every push to `main` runs
  `.github/workflows/deploy.yml`: `npm ci && npm run build` in `frontend/`, `npm run check:bundle`,
  the edge API tests, then rsync to the VPS over SSH and `docker compose up -d`. Node 22. No staging.
- Committed public config: `frontend/.env.production` (includes `VITE_OTP_URL=https://otp.time2map.com`).
  Secrets injected in CI: `VITE_TMB_APP_ID`, `VITE_TMB_APP_KEY`, `VITE_GEOAPIFY_API_KEY`; deploy secrets:
  `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`. Forks build and test but don't deploy (the deploy job is gated
  on the upstream repo).
- The public isochrone goes through the edge API (`backend/api/`, feature 059): OTP2 has no public port;
  the graph is rebuilt weekly on the server (`deploy/update-graph.sh`, cron), which wipes the isochrone cache.
- Not deployed: pin travel times and screenshot parsing (flags off; the vision-proxy half of 059 is not
  built) and the Idealista price-dot file (gitignored, private scrape).

## Security and legal considerations

- Never commit secrets; `backend/.env` (TMB keys) and `frontend/.env.local` are gitignored.
- The Anthropic API key must never ship in the public bundle — the SDK is dead-code-eliminated /
  stubbed when the screenshot flag is off.
- Before adding any data source, check `docs/DATA_LICENSES.md`: several sources have open licence
  risks (e.g. street flooding has no licence; `VITE_COMMERCIAL_USE=true` disables it and FGC).
  OSM-derived files are published under ODbL (`frontend/public/data/DATA_LICENSE.txt`,
  `THIRD_PARTY_NOTICES.md`).
- User data (pins, settings) stays in the browser (localStorage); there are no accounts.

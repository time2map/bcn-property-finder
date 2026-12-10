#!/usr/bin/env bash
# Rebuild the OTP graph from fresh GTFS + OSM data, wipe the isochrone cache and restart
# the stack. Runs weekly from cron (bootstrap.sh); run it by hand after the first deploy.
# Lives in /opt/livability on the server (rsynced from deploy/ by the CI).
set -euo pipefail
cd /opt/livability

set -a
# shellcheck disable=SC1091
source .env
set +a
: "${TMB_APP_ID:?TMB_APP_ID is not set in /opt/livability/.env}"
: "${TMB_APP_KEY:?TMB_APP_KEY is not set in /opt/livability/.env}"

DATA=otp/data
mkdir -p "$DATA"

echo "==> GTFS feeds"
curl -fL -o "$DATA/tmb-gtfs.zip" \
  "https://api.tmb.cat/v1/static/datasets/gtfs.zip?app_id=${TMB_APP_ID}&app_key=${TMB_APP_KEY}"
curl -fL -o "$DATA/fgc-gtfs.zip" \
  "https://www.fgc.cat/google/google_transit.zip"
# Rodalies (Renfe) via the Mobility Database mirror: try the rolling "latest", fall back to the
# pinned snapshot the local setup uses (backend/otp/download-gtfs.sh).
curl -fL -o "$DATA/rodalies-gtfs.zip" \
  "https://files.mobilitydatabase.org/mdb-1065/mdb-1065-latest.zip" \
  || curl -fL -o "$DATA/rodalies-gtfs.zip" \
  "https://files.mobilitydatabase.org/mdb-1065/mdb-1065-202406240019/mdb-1065-202406240019.zip"

echo "==> OSM extract (Catalonia → Barcelona bbox, same cut as feature 004a)"
curl -fL -o /tmp/catalonia.osm.pbf \
  "https://download.geofabrik.de/europe/spain/catalonia/catalonia-latest.osm.pbf"
osmium extract --bbox 1.90,41.25,2.35,41.65 --set-bounds \
  -o "$DATA/barcelona.osm.pbf.new" /tmp/catalonia.osm.pbf
mv "$DATA/barcelona.osm.pbf.new" "$DATA/barcelona.osm.pbf"
rm -f /tmp/catalonia.osm.pbf

echo "==> Building the graph (OTP is stopped: build + serve don't fit in RAM together)"
docker compose stop otp api
docker compose run --rm otp --build --save

echo "==> Restarting with the new graph, wiping the isochrone cache"
rm -rf cache
mkdir -p cache
docker compose up -d
echo "==> Done: $(date -Is)"

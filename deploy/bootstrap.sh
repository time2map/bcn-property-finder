#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu VPS (IONOS "Ubuntu + Docker" image) for the Livability map.
# Run as root AFTER the DNS A records for livability.time2map.com and otp.time2map.com
# point at this server. See docs/DEPLOYMENT.md for the full sequence.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run as root." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
# The IONOS "Ubuntu + Docker" image ships Docker CE; install it only when missing.
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  echo "Docker already installed: $(docker version --format '{{.Server.Version}}' 2>/dev/null || echo '?')"
else
  apt-get install -y docker.io docker-compose-v2
fi
apt-get install -y osmium-tool curl ufw rsync
systemctl enable --now docker

# Firewall: SSH + HTTP/HTTPS only. OTP2 and the edge API are not exposed.
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

mkdir -p /opt/livability/www /opt/livability/cache /opt/livability/otp/data

if [ ! -f /opt/livability/.env ]; then
  cat >&2 <<'EOF'
Create /opt/livability/.env with the GTFS download credentials:

  TMB_APP_ID=...
  TMB_APP_KEY=...

(chmod 600 /opt/livability/.env), then re-run this script.
EOF
  exit 1
fi

# Weekly transit/OSM refresh + graph rebuild, Monday night (Madrid is UTC+1/+2).
if ! crontab -l 2>/dev/null | grep -q update-graph.sh; then
  (crontab -l 2>/dev/null; echo '23 3 * * 1 /opt/livability/update-graph.sh >> /var/log/livability-graph.log 2>&1') | crontab -
fi

echo "Bootstrap done. Next: push to main (or run the deploy workflow), then run"
echo "  /opt/livability/update-graph.sh   # builds the OTP graph (~5-10 min the first time)"
echo "  cd /opt/livability && docker compose up -d"

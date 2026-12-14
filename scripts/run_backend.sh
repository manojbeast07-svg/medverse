#!/usr/bin/env bash
# Start the MedVerse XR API. By default it listens on this machine only: reach it from elsewhere
# through an SSH tunnel or VS Code port forwarding rather than opening the port publicly.
#
# MEDVERSE_HOST      address to listen on (default 127.0.0.1). The API has no sign-in, so it
#                    refuses to start on any address but this machine's.
# PORT               default 8000
# MEDVERSE_FORWARDED_ALLOW_IPS  proxies trusted for X-Forwarded-For/-Proto (default 127.0.0.1:
#                    a TLS reverse proxy on this machine)
# Further MEDVERSE_* settings: backend/settings.py and README (Production).
set -euo pipefail
cd "$(dirname "$0")/.."
export MEDVERSE_HOST="${MEDVERSE_HOST:-127.0.0.1}"
exec .venv/bin/uvicorn backend.main:app \
  --host "$MEDVERSE_HOST" --port "${PORT:-8000}" \
  --proxy-headers --forwarded-allow-ips "${MEDVERSE_FORWARDED_ALLOW_IPS:-127.0.0.1}" \
  --timeout-graceful-shutdown 10 --no-server-header "$@"

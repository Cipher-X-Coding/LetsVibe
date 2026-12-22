#!/bin/sh
# First install and later updates: sh deploy/setup.sh <public IP of this server>
set -eu
cd "$(dirname "$0")"
if [ ! -f .env ]; then
  ip="${1:?usage: sh deploy/setup.sh <public IP of this server>}"
  umask 077
  secret() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
  printf 'SERVER_IP=%s\nPOSTGRES_PASSWORD=%s\nAPP_SECRET=%s\n' "$ip" "$(secret)" "$(secret)" > .env
  if [ -n "${NPM_REGISTRY:-}" ]; then printf 'NPM_REGISTRY=%s\n' "$NPM_REGISTRY" >> .env; fi
  echo "Settings written to deploy/.env. Keep a copy of this file somewhere safe."
fi
# An update never starts without a fresh backup of the running database.
if docker ps --format '{{.Names}}' | grep -qx ravand-db-1; then
  docker compose run --rm -T backup now < /dev/null
fi
docker compose up -d --build
docker compose ps

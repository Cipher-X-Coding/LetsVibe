#!/bin/sh
# Replaces the whole database with a backup: sudo sh deploy/restore.sh <file.dump>
set -eu
file=$(realpath "${1:?usage: sh deploy/restore.sh <file.dump>}")
[ -s "$file" ] || { echo "no such backup: $file" >&2; exit 1; }
cd "$(dirname "$0")"
docker cp "$file" ravand-db-1:/tmp/restore.dump
# Refuse a damaged file before anything is removed.
docker exec ravand-db-1 pg_restore -l /tmp/restore.dump > /dev/null
docker compose stop api backup
docker exec ravand-db-1 dropdb -U ravand --force ravand
docker exec ravand-db-1 createdb -U ravand ravand
docker exec ravand-db-1 pg_restore -U ravand -d ravand --exit-on-error /tmp/restore.dump
docker compose start api backup
echo "Restored from $file"

#!/bin/sh
# Runs in the "backup" container: one backup a day, the newest 14 are kept.
# `backup.sh now` takes one backup and exits.
set -u
export PGPASSWORD="${PGPASSWORD:?}"
# The api container reads these files as another user.
umask 022

take() {
  file="/backups/ravand-$(date -u +%Y-%m-%d-%H%M%S).dump"
  if pg_dump -h db -U ravand --lock-wait-timeout=60s -Fc -f "$file.tmp" ravand && [ -s "$file.tmp" ]; then
    mv "$file.tmp" "$file"
    ls -1 /backups/ravand-*.dump | sort -r | tail -n +15 | xargs -r rm -f
    echo "backup written: $file"
  else
    rm -f "$file.tmp"
    echo 'backup failed' >&2
    return 1
  fi
}

if [ "${1:-}" = now ]; then
  take
  exit
fi
while :; do
  [ -n "$(find /backups -name 'ravand-*.dump' -mmin -1440)" ] || take
  sleep 600
done

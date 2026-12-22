#!/bin/sh
# sudo sh deploy/admin.sh users          — list the accounts
# sudo sh deploy/admin.sh reset <email>  — make a password reset link
# sudo sh deploy/admin.sh sms-test <mobile> — send a test code (after deploy/sms.sh)
set -eu
cd "$(dirname "$0")"
host=$(sed -n 's/^DOMAIN=//p' .env)
[ -n "$host" ] || host=$(sed -n 's/^SERVER_IP=//p' .env)
# The reset link is printed with this address.
docker exec -e SERVER_IP="$host" ravand-api-1 node apps/api/dist/src/cli.js "$@" < /dev/null

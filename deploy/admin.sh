#!/bin/sh
# sudo sh deploy/admin.sh users          — list the accounts
# sudo sh deploy/admin.sh reset <email>  — make a password reset link
set -eu
cd "$(dirname "$0")"
ip=$(sed -n 's/^SERVER_IP=//p' .env)
docker exec -e SERVER_IP="$ip" ravand-api-1 node apps/api/dist/src/cli.js "$@" < /dev/null

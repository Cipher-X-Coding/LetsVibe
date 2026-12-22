#!/bin/sh
# sudo sh deploy/domain.sh example.ir — also serve Ravand on a domain whose A record points at this server
# sudo sh deploy/domain.sh off        — back to the IP address only
# The IP address keeps working either way, so connected stores are not affected.
set -eu
cd "$(dirname "$0")"
[ -f .env ] || { echo "Install first: sh deploy/setup.sh <public IP>"; exit 1; }

domain=$(printf '%s' "${1:?usage: sh deploy/domain.sh <domain> | off}" | tr 'A-Z' 'a-z')
if [ "$domain" != off ]; then
  case $domain in *[!a-z0-9.-]*|.*|*.|-*) echo "Give only the name, such as example.ir"; exit 1 ;; *.*) ;; *) echo "Give only the name, such as example.ir"; exit 1 ;; esac
  ip=$(sed -n 's/^SERVER_IP=//p' .env)
  found=$(getent ahostsv4 "$domain" | awk '{print $1}' | sort -u | tr '\n' ' ')
  # A certificate can only be issued once the name leads here, and failed tries are rate limited.
  if [ "$found" != "$ip " ]; then
    echo "$domain does not point to this server yet."
    echo "It should resolve to $ip; it resolves to: ${found:-nothing}"
    echo "Set an A record in your DNS panel (without a CDN or proxy), wait, and run this again."
    exit 1
  fi
fi

umask 077
{
  grep -v '^DOMAIN' .env
  if [ "$domain" != off ]; then printf 'DOMAIN=%s\nDOMAIN_MODE=on\n' "$domain"; fi
} > .env.new
mv .env.new .env
docker compose up -d --build web
if [ "$domain" != off ]; then
  echo "Done. Open https://$domain (the certificate can take a minute)."
else
  echo "The domain is off."
fi

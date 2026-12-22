#!/bin/sh
# sudo sh deploy/sms.sh      — turn on sign-in with a mobile code (SMS.ir)
# sudo sh deploy/sms.sh off  — turn it off
set -eu
cd "$(dirname "$0")"
[ -f .env ] || { echo "Install first: sh deploy/setup.sh <public IP>"; exit 1; }

key='' template='' parameter=''
if [ "${1:-}" != off ]; then
  # Typed here, not passed as arguments, so the key stays out of the shell history.
  printf 'SMS.ir API key (not shown while you type): '
  if [ -t 0 ]; then stty -echo; fi
  read -r key
  if [ -t 0 ]; then stty echo; echo; fi
  printf 'Template ID: '
  read -r template
  printf 'Variable name in the template, without # [CODE]: '
  read -r parameter
  parameter=${parameter:-CODE}
  case $key in ''|*[!A-Za-z0-9_=-]*) echo "That does not look like an API key."; exit 1 ;; esac
  case $template in ''|*[!0-9]*) echo "The template ID is a number."; exit 1 ;; esac
  case $parameter in *[!A-Za-z0-9_]*) echo "The variable name may only have letters, digits and _."; exit 1 ;; esac
fi

umask 077
{
  grep -v '^SMSIR_' .env
  if [ -n "$key" ]; then printf 'SMSIR_API_KEY=%s\nSMSIR_TEMPLATE_ID=%s\nSMSIR_PARAMETER=%s\n' "$key" "$template" "$parameter"; fi
} > .env.new
mv .env.new .env
docker compose up -d api
if [ -n "$key" ]; then
  echo "Done. Send yourself a test code: sudo sh deploy/admin.sh sms-test 09xxxxxxxxx"
else
  echo "Sign-in with a mobile code is off."
fi

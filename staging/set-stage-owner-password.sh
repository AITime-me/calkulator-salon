#!/usr/bin/env sh
set -eu

umask 077
base_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$base_dir"

printf 'Новый пароль владельца staging (не будет показан): ' >&2
stty -echo
trap 'stty echo' EXIT HUP INT TERM
IFS= read -r password
printf '\nПовторите пароль: ' >&2
IFS= read -r repeated
stty echo
trap - EXIT HUP INT TERM
printf '\n' >&2

[ -n "$password" ] || { echo 'Пароль не задан.' >&2; exit 1; }
[ "$password" = "$repeated" ] || { echo 'Пароли не совпали.' >&2; exit 1; }

salt=$(openssl rand -hex 16)
hash=$(docker run --rm -e P="$password" -e S="$salt" node:22-alpine node -e \
  'const c=require("crypto"); console.log(process.env.S+":"+c.scryptSync(process.env.P,process.env.S,64).toString("hex"))')

sed -i "s|^CALCULATOR_OWNER_PASSWORD_HASH=.*|CALCULATOR_OWNER_PASSWORD_HASH=$hash|" .env
docker compose -f docker-compose.stage.yml --env-file .env up -d --force-recreate api >/dev/null
echo 'Пароль staging-владельца обновлён. Секрет не выводился.'

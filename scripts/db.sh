#!/bin/sh
# Postgres has a separate lifecycle so restarting the demo keeps the volume.
set -eu
cd "$(dirname "$0")/.."
umask 077
unset POSTGRES_PASSWORD
credentials=.local/db.env

case "${1:-up}" in
  up|stop|status) ;;
  *) echo 'Usage: sh scripts/db.sh [up|stop|status]' >&2; exit 2 ;;
esac
if ! docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
  echo 'Docker is unavailable. Start Docker Desktop and retry.' >&2
  exit 1
fi

if [ ! -f "$credentials" ]; then
  if [ "${1:-up}" != up ] || docker volume inspect archive-rescue_rescue-data >/dev/null 2>&1; then
    echo 'Restore .local/db.env before managing the existing PostgreSQL volume.' >&2
    exit 1
  fi
  mkdir -p .local
  tmp=$(mktemp .local/db.env.XXXXXXXX)
  trap 'rm -f "$tmp"' EXIT
  password=$(openssl rand -hex 32)
  printf 'POSTGRES_PASSWORD=%s\n' "$password" > "$tmp"
  # Publish a complete file without replacing a concurrent launcher's credentials.
  ln "$tmp" "$credentials" 2>/dev/null || test -s "$credentials"
fi

compose() {
  docker compose -p archive-rescue -f compose.yaml --env-file "$credentials" "$@"
}
case "${1:-up}" in
  up) compose up -d --wait --wait-timeout 90 db ;;
  stop) compose stop db ;;
  status) compose ps db ;;
esac

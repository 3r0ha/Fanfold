#!/bin/sh
set -eu
umask 077
# No automatic key creation on a missing or mis-mounted profile.
[ -s /state/ckb/key ] && [ -s /run/secrets/passphrase ] || {
    echo 'Prepare an isolated Pudge node profile before starting.' >&2
    exit 1
}
FIBER_SECRET_KEY_PASSWORD=$(cat /run/secrets/passphrase)
[ "${#FIBER_SECRET_KEY_PASSWORD}" -ge 32 ] || exit 1
export FIBER_SECRET_KEY_PASSWORD
exec fnn -c /app/config.yml -d /state

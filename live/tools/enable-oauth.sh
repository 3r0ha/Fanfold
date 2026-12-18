#!/bin/sh
# Run from the checkout that serves the public Fanfold installation.
set -eu
umask 077
directory="$HOME/.config/fanfold"
file="$directory/oauth.env"
case "${1:-}" in
  --init)
    mkdir -p "$directory"
    if [ -e "$file" ]; then
      echo "Keeping existing settings at $file"
    else
      (set -C; cat > "$file" <<'SETTINGS'
# Enter only the providers you use. Leave unused pairs empty.
FANFOLD_CONTACT_EMAIL=
FANFOLD_GOOGLE_CLIENT_ID=
FANFOLD_GOOGLE_CLIENT_SECRET=
FANFOLD_TWITCH_CLIENT_ID=
FANFOLD_TWITCH_CLIENT_SECRET=
FANFOLD_KICK_CLIENT_ID=
FANFOLD_KICK_CLIENT_SECRET=
SETTINGS
      )
      echo "Created $file"
    fi
    exit 0;;
  --check|"") ;;
  *) echo "Usage: sh live/tools/enable-oauth.sh [--init|--check]" >&2; exit 2;;
esac
[ -f "$file" ] || { echo "Run with --init first." >&2; exit 1; }
[ -z "$(find "$file" -prune \( -perm -004 -o -perm -040 \) -print)" ] || {
  echo 'Only the deployment user should read oauth.env. Set its mode to 600.' >&2; exit 1;
}
# Parse only the seven expected settings. Never source a file as shell code.
awk '
  /^[[:space:]]*(#|$)/ { next }
  !/^FANFOLD_(CONTACT_EMAIL|(GOOGLE|TWITCH|KICK)_CLIENT_(ID|SECRET))=/ {
    print "Unexpected entry at line " NR; error=1; next
  }
  {
    separator=index($0,"=")
    key=substr($0,1,separator-1)
    value=substr($0,separator+1)
    if (seen[key]++ || value ~ /[[:space:]#\042\047$\\]/) {
      print "Duplicate key or unsupported character at line " NR; error=1
    }
    present[key]=length(value)>0
    if(key=="FANFOLD_CONTACT_EMAIL" && value !~ /^[^@]+@[^@]+\.[^@]+$/) {
      print "Provide a public contact email"; error=1
    }
  }
  END {
    if(!seen["FANFOLD_CONTACT_EMAIL"]) {print "Missing public contact email"; error=1}
    split("GOOGLE TWITCH KICK", providers, " ")
    for(i=1;i<=3;i++) {
      name=providers[i]; prefix="FANFOLD_" name "_CLIENT_"
      if(present[prefix "ID"]!=present[prefix "SECRET"]){
        print name " needs both ID and secret"; error=1
      } else if(present[prefix "ID"]) { print name " settings present"; enabled++ }
      else print name " disabled"
    }
    if(!enabled){print "No complete provider pair";error=1}
    exit error
  }
' "$file" || exit 1
[ "${1:-}" = "--check" ] && exit 0
[ -f live/compose.https.yml ] || { echo "Run from the project root." >&2; exit 1; }
origin=https://fanfold.antihype.best
# A separate, non-secret opt-in preserves the supervised pilot on redeploy.
pilot="$directory/pilot-handles"
handles=
if [ -f "$pilot" ]; then
  handles=$(cat "$pilot")
  printf '%s\n' "$handles" | awk -F, '
    NR != 1 || NF != 2 || $1 == $2 { exit 1 }
    { for(i=1;i<=2;i++) if (length($i)<3 || length($i)>24 ||
        $i == "demo" || $i !~ /^[a-z][a-z0-9_-]*$/) exit 1 }
  ' || { echo "Expected two registered pilot handles." >&2; exit 1; }
fi
# A clean environment prevents old exported credentials overriding the file.
set -- env -i "PATH=$PATH" "FANFOLD_PUBLIC_ORIGIN=$origin" "FANFOLD_SANDBOX_ACCOUNTS=$handles" docker compose \
  --env-file "$file" -p fanfold-demo -f live/compose.yml -f live/compose.https.yml
if [ -n "$handles" ]; then
  set -- "$@" -f live/tools/fiber-sandbox/web.yml
fi
if [ "$(id -u)" != 0 ] && ! docker info >/dev/null 2>&1; then
  set -- sudo -n "$@"
fi
"$@" config --quiet
"$@" up -d --wait --wait-timeout 105 --no-build --no-deps web
curl -fsS -H 'Host: fanfold.antihype.best' http://127.0.0.1:4330/api/oauth
printf '\n'

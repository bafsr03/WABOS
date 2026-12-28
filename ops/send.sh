#!/bin/bash
# Sends to the wabos-monitor Worker (ops/monitor), signed with a key only this server has.
#   send.sh backup <file>     adds a file to the private backups bucket
#   send.sh alert "<text>"    emails the owner
set -euo pipefail
URL=https://wabos-monitor.bafsr03.workers.dev; KEY=/root/keys/backup-signing.pem
NOTE=$(mktemp); TOSIGN=$(mktemp); trap 'unlink "$NOTE"; unlink "$TOSIGN"' EXIT
case "${1:-}" in
  backup) FILE=$2; NAME=$(basename "$FILE") ;;
  alert) NAME=alert; FILE=$NOTE; printf '%s' "$2" > "$NOTE" ;;
  *) echo "usage: send.sh backup <file> | alert <text>" >&2; exit 2 ;;
esac
SHA=$(sha256sum "$FILE" | cut -d' ' -f1); TIME=$(date +%s)
printf '/%s\n%s\n%s\n%s' "$1" "$NAME" "$TIME" "$SHA" > "$TOSIGN"
SIG=$(openssl pkeyutl -sign -rawin -inkey "$KEY" -in "$TOSIGN" | base64 -w0)
curl -fsS -m 300 --retry 2 -X POST --data-binary @"$FILE" -H 'content-type: application/octet-stream' \
  -H "x-name: $NAME" -H "x-time: $TIME" -H "x-sha256: $SHA" -H "x-signature: $SIG" "$URL/$1"
echo " $NAME"

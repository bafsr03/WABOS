#!/bin/bash
# Every minute, from /etc/cron.d/wabos. Docker restarts a container that exits but
# not one that is stuck, and nothing else clears old build files.
set -uo pipefail
cd "$(dirname "$0")/.."
say(){ echo "$(date -u +%FT%TZ) $*"; }

ENGINE=$(docker compose ps -q engine 2>/dev/null)
if [ -n "$ENGINE" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$ENGINE" 2>/dev/null)" = unhealthy ]; then
  say "engine unhealthy: restarting"
  docker compose logs --tail 30 engine </dev/null 2>&1
  docker compose restart engine </dev/null 2>&1
  ops/send.sh alert "WABOS se quedó congelado y se reinició solo. Si pasa seguido, revisar /var/log/wabos-watchdog.log."
fi

if [ "$(df --output=pcent / | tail -1 | tr -dc 0-9)" -ge 80 ]; then
  say "disk above 80%: removing old build files"
  docker builder prune -f --keep-storage 3GB 2>&1 | tail -1
  # Still full afterwards: a person has to look. One email a day.
  if [ "$(df --output=pcent / | tail -1 | tr -dc 0-9)" -ge 80 ] && [ -z "$(find /run/wabos-disk-told -mmin -1440 2>/dev/null)" ]; then
    ops/send.sh alert "El disco del servidor está casi lleno ($(df --output=pcent / | tail -1 | tr -d ' ')). Si se llena, WABOS se detiene." && touch /run/wabos-disk-told
  fi
fi

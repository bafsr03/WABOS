#!/bin/bash
# Nightly backup, from /etc/cron.d/wabos: the database plus WhatsApp sessions and
# media, checked, kept here for 14 days and copied to the private Cloudflare R2
# bucket wabos-backups (90 days) through ops/send.sh.
# Restore the database into an empty one: pg_restore --no-owner -d <db> db-<stamp>.dump
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p /root/backups/nightly
TS=$(date -u +%Y%m%d-%H%M)
trap 'echo "$(date -u +%FT%TZ) BACKUP FAILED"; ops/send.sh alert "La copia de seguridad de WABOS falló. Revisar /var/log/wabos-backup.log en el servidor." || true' ERR

# A failed run leaves only its .part file, which the next run overwrites.
docker compose exec -T postgres pg_dump -U wabos -Fc wabos </dev/null > /root/backups/nightly/db.part
# Reads the whole file back: a cut-off dump fails here.
docker compose exec -T postgres pg_restore -f /dev/null < /root/backups/nightly/db.part
mv /root/backups/nightly/db.part "/root/backups/nightly/db-$TS.dump"

docker run --rm --volumes-from "$(docker compose ps -q engine)":ro --entrypoint tar wabos \
  czf - -C /app/apps/engine auth data </dev/null > /root/backups/nightly/files.part
tar tzf /root/backups/nightly/files.part >/dev/null
mv /root/backups/nightly/files.part "/root/backups/nightly/files-$TS.tar.gz"

ops/send.sh backup "/root/backups/nightly/db-$TS.dump"
ops/send.sh backup "/root/backups/nightly/files-$TS.tar.gz"

# Only after a good one: a week of failures must not remove the last good copy.
find /root/backups/nightly -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'files-*.tar.gz' \) -mtime +14 -delete
echo "$(date -u +%FT%TZ) backup ok: $(du -h "/root/backups/nightly/db-$TS.dump" | cut -f1) database, $(du -h "/root/backups/nightly/files-$TS.tar.gz" | cut -f1) files"

#!/bin/bash
# Switches the engine's email to Resend. Asks for the API key without showing it,
# checks it with Resend before touching anything, then restarts the engine.
#   sudo bash /root/wabos/ops/set-email-key.sh [sender address]
# The sender's domain must be verified in that Resend account. Until wabos.co is,
# it sends as WABOS from bouldhq.com, and replies go to support@wabos.co.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
FROM=${1:-wabos@bouldhq.com}
[[ $FROM =~ ^[a-z0-9.-]+@[a-z0-9.-]+$ ]] || { echo "Remitente inválido. No se cambió nada."; exit 1; }
read -rsp "Pega la clave de Resend (no se verá) y presiona Enter: " KEY; echo
KEY=$(printf '%s' "$KEY" | tr -d '[:space:]')
[[ $KEY =~ ^re_[A-Za-z0-9_]{10,}$ ]] || { echo "Eso no parece una clave de Resend (empieza con re_). No se cambió nada."; exit 1; }
CHECK="const t=require('nodemailer').createTransport({host:'smtp.resend.com',port:465,secure:true,auth:{user:'resend',pass:require('fs').readFileSync(0,'utf8')}});t.verify().then(()=>process.exit(0),()=>process.exit(1))"
printf '%s' "$KEY" | docker compose exec -T -w /app/apps/engine engine node -e "$CHECK" \
  || { echo "Resend no aceptó la clave. No se cambió nada."; exit 1; }
cp -p .env "/root/backups/env.before-email-$(date +%Y%m%d-%H%M%S)"
NEW=$(mktemp ./.env.new.XXXXXX)
grep -v '^SMTP_' .env > "$NEW"
[ -z "$(tail -c1 "$NEW")" ] || echo >> "$NEW"
printf 'SMTP_HOST=smtp.resend.com\nSMTP_PORT=465\nSMTP_USER=resend\nSMTP_PASS=%s\nSMTP_FROM=WABOS <%s>\n' "$KEY" "$FROM" >> "$NEW"
mv "$NEW" .env
docker compose up -d --no-build --no-deps engine
echo "Listo. Avísale a Claude para que haga la prueba final."

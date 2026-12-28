#!/bin/bash
# Turns on Flow (flow.cl) as the way to pay WABOS plans. Asks for the two keys
# without showing them, checks them with Flow before touching anything, then
# restarts the engine.   sudo bash /root/wabos/ops/set-flow-key.sh
# Keys: dashboard.flow.cl > Configuración > Datos de integración.
# Back to Lemon Squeezy: BILLING_PROVIDER=lemonsqueezy in .env, then restart.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
read -rsp "Pega el API Key de Flow (no se verá) y presiona Enter: " KEY; echo
read -rsp "Pega el Secret Key de Flow (no se verá) y presiona Enter: " SECRET; echo
KEY=$(printf '%s' "$KEY" | tr -d '[:space:]'); SECRET=$(printf '%s' "$SECRET" | tr -d '[:space:]')
[[ $KEY =~ ^[A-Za-z0-9-]{20,80}$ && $SECRET =~ ^[A-Za-z0-9-]{20,80}$ && $KEY != "$SECRET" ]] \
  || { echo "Eso no parecen las dos claves de Flow. No se cambió nada."; exit 1; }
# Read-only question to Flow: today's payments.
CHECK="const [k,s]=require('fs').readFileSync(0,'utf8').split('\n');const p={apiKey:k,date:new Date().toISOString().slice(0,10)};
const sig=require('crypto').createHmac('sha256',s).update(Object.keys(p).sort().map(x=>x+p[x]).join('')).digest('hex');
fetch('https://www.flow.cl/api/payment/getPayments?'+new URLSearchParams({...p,s:sig}),{signal:AbortSignal.timeout(15000)}).then(async r=>{if(r.ok)process.exit(0);console.error('Flow respondió:',r.status,(await r.text()).slice(0,200));process.exit(1)},()=>{console.error('No se pudo conectar con Flow.');process.exit(1)})"
printf '%s\n%s' "$KEY" "$SECRET" | docker compose exec -T -w /app/apps/engine engine node -e "$CHECK" \
  || { echo "Flow no aceptó las claves. No se cambió nada."; exit 1; }
cp -p .env "/root/backups/env.before-flow-$(date +%Y%m%d-%H%M%S)"
NEW=$(mktemp ./.env.new.XXXXXX)
grep -vE '^(FLOW_API_KEY|FLOW_SECRET_KEY|BILLING_PROVIDER)=' .env > "$NEW"
[ -z "$(tail -c1 "$NEW")" ] || echo >> "$NEW"
printf 'BILLING_PROVIDER=flow\nFLOW_API_KEY=%s\nFLOW_SECRET_KEY=%s\n' "$KEY" "$SECRET" >> "$NEW"
mv "$NEW" .env
docker compose up -d --no-build --no-deps engine
echo "Listo. Avísale a Claude para que haga la prueba final."

import { EmailMessage } from 'cloudflare:email';

// Backups go into the private bucket through here, so the server holds no key
// that could read or delete them: it signs each upload, and this only adds files.
// Every 5 minutes it also checks the site and emails when something changes.

const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const STATE = 'monitor/state.json';
const BACKUP_NAME = /^(db-\d{8}-\d{4}\.dump|files-\d{8}-\d{4}\.tar\.gz)$/;

async function signedByServer(req, env, path) {
  const time = req.headers.get('x-time') ?? '', name = req.headers.get('x-name') ?? '', sha = req.headers.get('x-sha256') ?? '';
  if (!/^[0-9a-f]{64}$/.test(sha) || !(Math.abs(Date.now() / 1000 - Number(time)) < 600)) return null;
  try {
    const key = await crypto.subtle.importKey('spki', bytes(env.SERVER_PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify('Ed25519', key, bytes(req.headers.get('x-signature') ?? ''), enc.encode(`${path}\n${name}\n${time}\n${sha}`));
    return ok ? { name, sha } : null;
  } catch { return null; }
}

async function mail(env, subject, text) {
  const b64 = (s) => btoa(String.fromCharCode(...enc.encode(s)));
  const raw = [
    `From: WABOS <${env.MAIL_FROM}>`, `To: <${env.MAIL_TO}>`, `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Message-ID: <${crypto.randomUUID()}@wabos.co>`, `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text).replace(/.{76}/g, '$&\r\n'),
  ].join('\r\n');
  await env.MAIL.send(new EmailMessage(env.MAIL_FROM, env.MAIL_TO, raw));
}

async function problem(url) {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'wabos-monitor' }, cf: { cacheTtl: 0 } });
    await res.body?.cancel();
    return res.status === 200 ? null : `respondió ${res.status}`;
  } catch { return 'no responde'; }
}

async function check(env) {
  const old = await env.BUCKET.get(STATE).then((o) => o?.json()).catch(() => null) ?? {};
  const now = {}, news = [];
  const found = {
    'La app (app.wabos.co)': await problem('https://app.wabos.co/api/up'),
    'La web y las cartas (wabos.co)': await problem('https://wabos.co/'),
  };
  const recent = async (prefix) => {
    for (const ago of [0, 1]) {
      const day = new Date(Date.now() - ago * 864e5).toISOString().slice(0, 10).replaceAll('-', '');
      if ((await env.BUCKET.list({ prefix: `backups/${prefix}-${day}`, limit: 1 })).objects.length) return true;
    }
    return false;
  };
  const both = (await recent('db')) && (await recent('files'));
  found['La copia de seguridad diaria'] = both ? null : 'no llegó a Cloudflare desde ayer';
  for (const [what, why] of Object.entries(found)) {
    const was = old[what] ?? { fails: 0, told: false };
    // Two failures in a row: a deploy's few seconds offline are not news.
    const fails = why ? was.fails + 1 : 0;
    let told = was.told;
    if (fails >= 2 && !told) { news.push(`❌ ${what}: ${why}`); told = true; }
    if (!why && told) { news.push(`✅ ${what}: ya funciona`); told = false; }
    now[what] = { fails, told };
  }
  if (news.length) await mail(env, news.length === 1 ? news[0] : `WABOS: ${news.length} avisos`, `${news.join('\n')}\n\n${new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' })} (hora de Lima)`);
  // Saved after the mail: if it could not be sent, the next check tries again.
  if (JSON.stringify(now) !== JSON.stringify(old)) await env.BUCKET.put(STATE, JSON.stringify(now));
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (req.method !== 'POST' || !['/backup', '/alert'].includes(path)) return new Response(null, { status: 404 });
    const signed = await signedByServer(req, env, path);
    if (!signed) return new Response(null, { status: 403 });
    if (path === '/alert') {
      const body = await req.arrayBuffer();
      if (body.byteLength > 8000 || hex(await crypto.subtle.digest('SHA-256', body)) !== signed.sha) return new Response(null, { status: 400 });
      await mail(env, 'WABOS: aviso del servidor', new TextDecoder().decode(body));
      return new Response('sent');
    }
    if (!BACKUP_NAME.test(signed.name) || !req.body) return new Response(null, { status: 400 });
    // R2 checks the hash itself, and never replaces a file that is already there.
    const saved = await env.BUCKET.put(`backups/${signed.name}`, req.body, { sha256: signed.sha, onlyIf: { etagDoesNotMatch: '*' } });
    return saved ? new Response('saved') : new Response('already there', { status: 409 });
  },
  async scheduled(_event, env) { await check(env); },
};

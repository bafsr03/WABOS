// Sends the engine's own emails (password resets) from no-reply@wabos.co.
// The engine signs each request with a key only it has; the sender is fixed here.
const enc = new TextEncoder();
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function signed(req, env, body) {
  const time = req.headers.get('x-time') ?? '';
  if (!(Math.abs(Date.now() / 1000 - Number(time)) < 300)) return false;
  try {
    const key = await crypto.subtle.importKey('spki', bytes(env.ENGINE_PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, bytes(req.headers.get('x-signature') ?? ''), enc.encode(`${time}\n${body}`));
  } catch { return false; }
}

export default {
  async fetch(req, env) {
    if (req.method !== 'POST' || Number(req.headers.get('content-length') ?? Infinity) > 100_000) return new Response(null, { status: 404 });
    const body = await req.text();
    if (!(await signed(req, env, body))) return new Response(null, { status: 403 });
    const { to, subject, text, html, replyTo } = JSON.parse(body);
    if (typeof to !== 'string' || !subject || !text) return new Response(null, { status: 400 });
    try {
      await env.EMAIL.send({ from: { email: 'no-reply@wabos.co', name: 'WABOS' }, to, subject, text, ...(html && { html }), ...(replyTo && { replyTo }) });
      return new Response('sent');
    } catch (err) {
      return new Response(String(err?.code ?? err?.message ?? 'failed').slice(0, 200), { status: 502 });
    }
  },
};

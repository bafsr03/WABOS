import { it, expect, vi, afterEach } from 'vitest';
import { generateKeyPairSync, type webcrypto } from 'node:crypto';
// @ts-expect-error plain JS, deployed to Cloudflare by hand
import worker from '../../../../ops/mail/worker.js';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('a reset email reaches the Worker, which refuses anything not signed by the engine', async () => {
  const pair = generateKeyPairSync('ed25519');
  const send = vi.fn(async (_mail: any) => ({}));
  const env = { ENGINE_PUBLIC_KEY: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), EMAIL: { send } };
  vi.stubEnv('MAIL_WORKER_URL', 'https://mail.test/');
  vi.stubEnv('MAIL_SIGNING_KEY', pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'));
  vi.stubEnv('SMTP_HOST', '');
  let last: any;
  const deliver = (init: any) => worker.fetch(new Request('https://mail.test/', { ...init, headers: { ...init.headers, 'content-length': String(Buffer.byteLength(init.body)) } }), env);
  vi.stubGlobal('fetch', async (_url: string, init: any) => { last = init; return deliver(init); });
  vi.resetModules();
  const mailer = await import('./mailer.js');

  await mailer.sendPasswordReset('ana@x.pe', 'https://app.wabos.co/reset?token=abc');
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toMatchObject({ to: 'ana@x.pe', from: { email: 'no-reply@wabos.co' }, replyTo: 'support@wabos.co' });
  expect(send.mock.calls[0][0].text).toContain('token=abc');

  expect((await deliver({ ...last, body: last.body.replace('ana@', 'eva@') })).status).toBe(403);
  expect((await deliver({ ...last, headers: { ...last.headers, 'x-time': '1' } })).status).toBe(403);
  expect(send).toHaveBeenCalledTimes(1);

  send.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'E_DAILY_LIMIT_EXCEEDED' }));
  await expect(mailer.sendPasswordReset('ana@x.pe', 'l')).rejects.toThrow('E_DAILY_LIMIT_EXCEEDED');
});
